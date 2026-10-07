import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BacklogItem, findOpportunity, parseAdd, pickItem } from "../src/modules/backlog/core.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";
import { defaultGit, WorktreeRegistry, Worktrees } from "../src/modules/worktrees/core.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tempDir = (): string => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-qp-"));
	dirs.push(dir);
	return dir;
};
const HOUR = 3_600_000;

describe("quota-aware backlog", () => {
	const now = 100 * HOUR;
	const weekly = (provider: string, used: number, resetsIn: number): AccountUsage =>
		({
			provider,
			account: "login-3",
			label: "login-3",
			source: "subscription",
			tier: "included",
			windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent: used, resetsAt: now + resetsIn }],
			subLimits: [],
			models: [],
			fetchedAt: now,
		}) as AccountUsage;
	const rows = (provider: string, from: number, to: number) => [
		{ t: now - 2 * HOUR, p: provider, a: "login-3", w: [["weekly", "Weekly", from]] as Array<[string, string, number]> },
		{ t: now, p: provider, a: "login-3", w: [["weekly", "Weekly", to]] as Array<[string, string, number]> },
	];

	test("a weekly window forecast to reset with enough unused quota is an opportunity; a busy one is not", () => {
		const idle = weekly("chatgpt-subscription", 40, 10 * HOUR);
		expect(findOpportunity([idle], rows("chatgpt-subscription", 38, 40), now, 30)).toMatchObject({ provider: "chatgpt-subscription", label: "login-3", unusedPercent: 50 });
		expect(findOpportunity([idle], rows("chatgpt-subscription", 38, 40), now, 60)).toBeUndefined();
		const busy = weekly("chatgpt-subscription", 80, 10 * HOUR);
		expect(findOpportunity([busy], rows("chatgpt-subscription", 60, 80), now, 30)).toBeUndefined();
	});

	test("the oldest task for the expiring provider runs first, then the oldest task without a model", () => {
		const item = (id: string, addedAt: number, model?: string): BacklogItem => ({ id, prompt: id, cwd: "/r", addedAt, state: "queued", ...(model ? { model } : {}) });
		const items = [item("claude-task", 1, "anthropic-subscription/claude-opus-5-5"), item("any", 2), item("codex", 3, "chatgpt-subscription/gpt-6-astra")];
		const opportunity = { provider: "chatgpt-subscription", label: "login-3", windowLabel: "Weekly", unusedPercent: 50 };
		expect(pickItem(items, opportunity)?.id).toBe("codex");
		expect(pickItem(items.slice(0, 2), opportunity)?.id).toBe("any");
		expect(pickItem([items[0] as BacklogItem], opportunity)).toBeUndefined();
	});

	test("add takes an optional --model provider/model before the task", () => {
		expect(parseAdd(["--model", "chatgpt-subscription/gpt-6-astra", "write", "tests"])).toEqual({ model: "chatgpt-subscription/gpt-6-astra", prompt: "write tests" });
		expect(parseAdd(["refactor", "it"])).toEqual({ prompt: "refactor it" });
		expect(() => parseAdd(["--model", "nope", "x"])).toThrow("usage");
		expect(() => parseAdd([])).toThrow("usage");
	});
});

describe(".worktreeinclude", () => {
	test("files matching .worktreeinclude that git does not track are copied into the new checkout", async () => {
		const root = tempDir();
		const repo = join(root, "repo");
		const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
		git(root, "init", "-q", "-b", "main", repo);
		git(repo, "config", "user.email", "t@x.invalid");
		git(repo, "config", "user.name", "t");
		writeFileSync(join(repo, ".gitignore"), ".env\nlocal/\nbig.log\n");
		writeFileSync(join(repo, ".worktreeinclude"), ".env\nlocal/\n");
		git(repo, "add", ".");
		git(repo, "commit", "-qm", "init");
		writeFileSync(join(repo, ".env"), "KEY=1\n");
		mkdirSync(join(repo, "local"));
		writeFileSync(join(repo, "local", "cert.pem"), "pem\n");
		writeFileSync(join(repo, "big.log"), "noise\n");
		const checkout = join(root, "wt");
		git(repo, "worktree", "add", "-q", checkout);
		const copied = await new Worktrees(new WorktreeRegistry(join(root, "data")), defaultGit, async () => "{}").copyIncluded(repo, checkout);
		expect(copied.sort()).toEqual([".env", "local/cert.pem"]);
		expect(readFileSync(join(checkout, "local", "cert.pem"), "utf8")).toBe("pem\n");
		expect(existsSync(join(checkout, "big.log"))).toBe(false);
	});
});
