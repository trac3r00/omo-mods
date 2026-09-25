import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultGit, parseShortstat, slugify, WorktreeRegistry, Worktrees, type HerdrCall } from "../src/modules/worktrees/core.ts";
import { statusLine } from "../src/modules/worktrees/index.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function setup(): { repo: string; data: string; calls: string[][]; w: Worktrees } {
	const root = mkdtempSync(join(tmpdir(), "omo-wt-"));
	dirs.push(root);
	const repo = join(root, "repo");
	git(root, "init", "-q", "-b", "main", repo);
	git(repo, "config", "user.email", "t@example.invalid");
	git(repo, "config", "user.name", "t");
	writeFileSync(join(repo, "a.txt"), "one\n");
	git(repo, "add", ".");
	git(repo, "commit", "-qm", "init");
	const calls: string[][] = [];
	const herdr: HerdrCall = async (args) => {
		calls.push(args);
		if (args[0] === "worktree" && args[1] === "create") {
			if (args[args.indexOf("--workspace") + 1] === "outside") return JSON.stringify({ error: { code: "not_git_worktree", message: "Herdr worktree actions require a workspace inside a Git work tree" } });
			const branch = args[args.indexOf("--branch") + 1]!;
			const base = args[args.indexOf("--base") + 1]!;
			const path = join(root, branch.replace(/\//g, "_"));
			git(repo, "worktree", "add", "-q", "-b", branch, path, base);
			return JSON.stringify({ result: { workspace: { workspace_id: "w9", worktree: { checkout_path: path } }, root_pane: { pane_id: "w9-1" } } });
		}
		if (args[0] === "agent") return JSON.stringify({ result: { agent: { agent_status: "working" } } });
		if (args[0] === "worktree" && args[1] === "remove") throw new Error("herdr unavailable");
		return "{}";
	};
	return { repo, data: join(root, "data"), calls, w: new Worktrees(new WorktreeRegistry(join(root, "data")), defaultGit, herdr) };
}

describe("worktree helpers", () => {
	test("slugify and shortstat", () => {
		expect(slugify("Fix the Login bug!!")).toBe("fix-the-login-bug");
		expect(slugify("???")).toBe("task");
		expect(parseShortstat(" 2 files changed, 5 insertions(+), 1 deletion(-)")).toEqual({ files: 2, insertions: 5, deletions: 1 });
		expect(parseShortstat("")).toEqual({ files: 0, insertions: 0, deletions: 0 });
	});
});

describe("Worktrees", () => {
	test("create, status, merge, discard against a real repo", async () => {
		const { repo, calls, w } = setup();
		const agent = await w.create({ task: "add b file", cwd: repo, workspaceId: "w1", command: ["omo", "add b file"], id: "x1" });
		expect(agent.branch).toBe("omo/add-b-file-x1");
		expect(calls[0]).toContain("--workspace");
		expect(calls[1]).toEqual(["pane", "run", "w9-1", "omo 'add b file'"]);
		expect(w.registry.resolve("1")?.id).toBe("x1");
		expect(w.registry.resolve(agent.branch)?.id).toBe("x1");

		await expect(w.merge(agent)).rejects.toThrow("no commits");
		writeFileSync(join(agent.path, "b.txt"), "two\n");
		await expect(w.merge(agent)).rejects.toThrow("uncommitted");
		const dirty = await w.status(agent);
		expect(dirty.uncommitted).toBe(1);
		git(agent.path, "add", ".");
		git(agent.path, "commit", "-qm", "b");

		const status = await w.status(agent);
		expect(status).toMatchObject({ commits: 1, files: 1, insertions: 1, uncommitted: 0, agentState: "working", missing: false });
		expect(statusLine(1, status)).toContain("1 commit · 1 file +1 -0");

		expect(await w.merge(agent)).toBe("merged 1 commit from omo/add-b-file-x1");
		expect(git(repo, "log", "--oneline", "-3")).toContain("b");

		await w.discard(agent);
		expect(w.registry.list()).toEqual([]);
		expect(git(repo, "branch", "--list", agent.branch).trim()).toBe("");
		expect((await w.status(agent)).missing).toBe(true);
	});

	test("a session whose Herdr workspace is outside the repo creates the worktree from the repo instead", async () => {
		const { repo, calls, w } = setup();
		const agent = await w.create({ task: "t", cwd: repo, workspaceId: "outside", command: ["omo", "t"], id: "o1" });
		expect(calls.slice(0, 2).map((c) => c.slice(2, 4))).toEqual([["--workspace", "outside"], ["--cwd", realpathSync(repo)]]);
		expect(agent.workspaceId).toBe("w9");
	});

	test("merge conflict is aborted and main stays clean", async () => {
		const { repo, w } = setup();
		const agent = await w.create({ task: "edit a", cwd: repo, command: ["omo", "edit a"], id: "c1" });
		writeFileSync(join(agent.path, "a.txt"), "agent\n");
		git(agent.path, "commit", "-qam", "agent");
		writeFileSync(join(repo, "a.txt"), "main\n");
		git(repo, "commit", "-qam", "main");
		await expect(w.merge(agent)).rejects.toThrow("conflicts and was aborted");
		expect(git(repo, "status", "--porcelain").trim()).toBe("");
	});
});
