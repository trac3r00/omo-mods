import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../src/hub/hub.ts";
import harnessModule, { publishedRefs, publishFolder, type CheckResult } from "../src/modules/harness/index.ts";
import { harnessScript, loadHarnessCore } from "../src/shared/harness.ts";

type Handler = (event: Record<string, unknown>, ctx: Record<string, unknown>) => unknown;
const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const CONFIG = JSON.stringify({ goals: ["keep SQL visible"], rules: [
	{ id: "no-orm", level: "block", paths: ["src/**"], pattern: "\\bprisma\\b", why: "SQL stays visible.", instead: "write the query" },
	{ id: "no-class", level: "warn", paths: ["src/**"], pattern: "^class ", why: "Functions are enough.", instead: "export a function" },
] });

function run(args: readonly string[], cwd: string): Promise<CheckResult> {
	const r = spawnSync(process.execPath, [harnessScript(), ...args], { cwd, encoding: "utf8" });
	return Promise.resolve({ code: r.status ?? 2, stdout: r.stdout, stderr: r.stderr });
}

async function session(files: Record<string, string>, dirty: Record<string, string> = {}) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "harness-module-")));
	roots.push(root);
	const put = (path: string, text: string) => {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
	};
	const git = (...args: string[]) => expect(spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root }).status).toBe(0);
	git("init", "-q", "-b", "main");
	for (const [path, text] of Object.entries(files)) put(path, text);
	git("add", "-A");
	git("commit", "-q", "--allow-empty", "-m", "base");
	git("switch", "-q", "-c", "work");
	for (const [path, text] of Object.entries(dirty)) put(path, text);
	const handlers = new Map<string, Handler>();
	const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
	const sent: { content: string; options: unknown }[] = [], asked: string[] = [], notices: string[] = [];
	harnessModule({
		on: (name: string, handler: Handler) => void handlers.set(name, handler),
		registerCommand: (name: string, command: { handler: (args: string, ctx: unknown) => Promise<void> }) => void commands.set(name, command),
		sendMessage: async (message: { content: string }, options: unknown) => void sent.push({ content: message.content, options }),
		sendUserMessage: (text: string) => void asked.push(text),
		getCommands: () => [{ name: "skill:max-build", source: "skill" }],
	} as unknown as ExtensionAPI, {} as Hub, run);
	const ctx = { cwd: root, hasUI: true, isIdle: () => true, ui: { notify: (text: string) => void notices.push(text) } };
	const emit = (name: string, event: Record<string, unknown> = {}) => handlers.get(name)?.(event, ctx);
	await emit("session_start");
	const write = async (path: string, content: string) => {
		const verdict = await emit("tool_call", { toolName: "write", input: { path, content } }) as { block?: boolean; reason?: string } | undefined;
		if (verdict?.block) return { verdict, note: "" };
		put(path, content);
		const result = await emit("tool_result", { toolName: "write", input: { path, content }, content: [{ type: "text", text: "Wrote." }], isError: false }) as { content: { text: string }[] } | undefined;
		return { verdict, note: result?.content.at(-1)?.text.trim() ?? "" };
	};
	return { root, put, git, emit, write, sent, asked, notices, command: (name: string, args: string) => commands.get(name)?.handler(args, ctx) };
}

test("an edit against a block rule is refused before the file changes, with the reason and the other route", async () => {
	const s = await session({ ".harness.json": CONFIG });
	const { verdict } = await s.write("src/db.ts", "export const q = prisma.user();\n");
	expect(verdict).toMatchObject({ block: true });
	expect(verdict?.reason).toContain("src/db.ts:1 no-orm: export const q = prisma.user(); -> SQL stays visible. Instead: write the query");
	expect(existsSync(join(s.root, "src/db.ts"))).toBe(false);
	expect((await s.write("scripts/seed.ts", "prisma.seed();\n")).verdict).toBeUndefined();
});

test("edit and apply_patch calls are judged by the lines they add, not by lines already in the file", async () => {
	const s = await session({ ".harness.json": CONFIG, "src/db.ts": "export const q = prisma.user();\n" });
	const call = (toolName: string, input: unknown) => s.emit("tool_call", { toolName, input }) as Promise<{ block?: boolean } | undefined>;
	expect(await call("edit", { path: "src/db.ts", edits: [{ oldText: "export const q = prisma.user();", newText: "export const q = prisma.user();\nexport const n = 1;" }] })).toBeUndefined();
	expect(await call("edit", { path: "src/db.ts", edits: [{ oldText: "x", newText: "prisma.order();" }] })).toMatchObject({ block: true });
	expect(await call("apply_patch", { input: "*** Begin Patch\n*** Update File: src/db.ts\n@@\n export const q = prisma.user();\n+export const n = 1;\n*** End Patch" })).toBeUndefined();
	expect(await call("apply_patch", { input: "*** Begin Patch\n*** Add File: src/x.ts\n+prisma.order();\n*** End Patch" })).toMatchObject({ block: true });
});

test("a warn rule annotates once and never blocks", async () => {
	const s = await session({ ".harness.json": CONFIG });
	const first = await s.write("src/a.ts", "class A {}\n");
	expect(first.verdict).toBeUndefined();
	expect(first.note).toContain("direction (advisory) src/a.ts:1 no-class: class A {}");
	expect((await s.write("src/a.ts", "class A {}\nexport const b = 1;\n")).note).toBe("");
});

test("a push is judged by its commits, and by the working tree when the same command commits", async () => {
	const s = await session({ ".harness.json": CONFIG });
	const push = (command: string) => s.emit("tool_call", { toolName: "bash", input: { command } }) as Promise<{ block?: boolean; reason?: string } | undefined>;
	s.put("src/db.ts", "prisma.user();\n");
	expect(await push("git push")).toBeUndefined();
	expect(await push("git add -A && git commit -m x && git push")).toMatchObject({ block: true });
	s.git("add", "-A");
	s.git("commit", "-q", "-m", "db");
	s.git("switch", "-q", "main");
	expect(await push("git push origin work")).toMatchObject({ block: true });
	expect(await push("git switch work && git push -u origin HEAD")).toMatchObject({ block: true });
	s.git("switch", "-q", "work");
	expect(await push("git switch -c fresh && git push -u origin fresh")).toMatchObject({ block: true });
	for (const command of ["git checkout package-lock.json && git push -u origin HEAD", "git checkout src/db.ts && git push", "git push origin no-such-branch"]) expect(await push(command)).toMatchObject({ block: true });
	expect(await push("git switch main && git push")).toBeUndefined();
	s.put("src/db.ts", "sql`select 1`;\n");
	expect(await push("git commit -m y && git push")).toMatchObject({ block: true });
	expect((await push("gh pr create --fill"))?.reason).toContain("src/db.ts:1 no-orm");
});

test("the branches a command publishes are read from the command", () => {
	for (const [command, args] of [
		["git push", ["--committed"]], ["git push -u origin", ["--committed"]], ["git push origin feature", ["--ref", "feature"]],
		["git push --force-with-lease origin +fix:main other", ["--ref", "fix", "--ref", "other"]], ["git switch feature && git push", ["--ref", "feature"]],
		["git switch feature && git push -u origin HEAD", ["--ref", "feature"]], ["git checkout feature && git push origin HEAD:feature", ["--ref", "feature"]], ["git push -u origin HEAD", ["--ref", "HEAD"]],
		["git switch -c fresh && git push -u origin fresh", ["--committed"]], ["git checkout -b fresh && git push -u origin HEAD", ["--ref", "HEAD"]], ["git push --all origin", ["--heads"]], ["gh pr create --head feature --fill", ["--ref", "feature"]], ["gh pr create --fill", ["--committed"]],
		['git push origin "$(git branch --show-current)"', ["--committed"]], ["git push origin feature 2>&1 | tail -3", ["--ref", "feature"]], ["git push origin --delete old", []], ["git push origin :old", []],
	] as const) expect([command, publishedRefs(command)]).toEqual([command, [...args]]);
});

test("the folder a command publishes from is found through flags and cd, and other Git commands publish nothing", () => {
	const here = realpathSync(import.meta.dir), up = join(here, "..");
	for (const command of ["git push", "git --git-dir=.git --work-tree=. push -u origin work", "bun test && gh pr create --fill", "git -c user.name=x push"]) expect(publishFolder(command, here)).toBe(here);
	for (const command of ["git -C .. push", "cd .. && git push", `cd "${up}" && git push`]) expect(publishFolder(command, here)).toBe(up);
	for (const command of ["git status", "git stash push", "git commit -m 'push later'", "echo git-push", "npm run push"]) expect(publishFolder(command, here)).toBeUndefined();
});

test("a rule softened or removed during the session still holds edits and pushes to the base direction", async () => {
	const s = await session({ ".harness.json": CONFIG });
	s.put(".harness.json", CONFIG.replace('"block"', '"warn"'));
	expect((await s.write("src/db.ts", "prisma.user();\n")).verdict).toMatchObject({ block: true });
	rmSync(join(s.root, ".harness.json"));
	expect((await s.write("src/db.ts", "prisma.user();\n")).verdict).toMatchObject({ block: true });
	s.put("src/db.ts", "prisma.user();\n");
	s.git("add", "-A");
	s.git("commit", "-q", "-m", "off direction");
	expect(await s.emit("tool_call", { toolName: "bash", input: { command: "git push" } })).toMatchObject({ block: true });
});

test("turning the checks on mid-session does not blame the user's earlier edit", async () => {
	const s = await session({}, { "src/mine.ts": "prisma.mine();\n" });
	await s.write(".harness.json", CONFIG);
	await s.emit("agent_end", { messages: [] });
	expect(s.sent).toEqual([]);
	s.put("src/later.ts", "prisma.later();\n");
	await s.emit("tool_call", { toolName: "bash", input: { command: "true" } });
	await s.emit("agent_end", { messages: [] });
	expect(s.sent[0]?.content).toContain("src/later.ts:1 no-orm");
	expect(s.sent).toHaveLength(1);
	expect(s.sent[0]?.content).not.toContain("src/mine.ts");
});

test("code written after the checks were turned on counts in that same turn", async () => {
	const s = await session({}, { "src/mine.ts": "prisma.mine();\n" });
	await s.write(".harness.json", CONFIG);
	await s.emit("tool_call", { toolName: "bash", input: { command: "sh gen.sh" } });
	s.put("src/gen.ts", "prisma.gen();\n");
	await s.emit("agent_end", { messages: [] });
	expect(s.sent[0]?.content).toContain("src/gen.ts:1 no-orm");
	expect(s.sent[0]?.content).not.toContain("src/mine.ts");
});

test("a turn that only used the shell is checked, and a turn that only read is not", async () => {
	const s = await session({ ".harness.json": CONFIG });
	s.put("src/shell.ts", "prisma.shell();\n");
	await s.emit("tool_call", { toolName: "read", input: { path: "src/shell.ts" } });
	await s.emit("agent_end", { messages: [] });
	expect([...s.sent, ...s.notices]).toEqual([]);
	await s.emit("tool_call", { toolName: "bash", input: { command: "sh gen.sh" } });
	await s.emit("agent_end", { messages: [] });
	expect(s.sent[0]?.content).toContain("src/shell.ts:1 no-orm");
});

test("a change made outside the edit tools is caught once at the end, but the user's earlier change is not", async () => {
	const s = await session({ ".harness.json": CONFIG }, { "src/mine.ts": "prisma.mine();\n" });
	await s.write("src/ok.ts", "export const ok = 1;\n");
	await s.emit("agent_end", { messages: [] });
	expect(s.sent).toEqual([]);
	await s.emit("tool_call", { toolName: "bash", input: { command: "sh gen.sh" } });
	s.put("src/shell.ts", "prisma.shell();\n");
	await s.emit("agent_end", { messages: [], aborted: true });
	expect(s.sent).toEqual([]);
	await s.emit("agent_end", { messages: [] });
	await s.emit("agent_end", { messages: [] });
	expect(s.sent).toHaveLength(1);
	expect(s.sent[0]?.content).toContain("src/shell.ts:1 no-orm");
	expect(s.sent[0]?.content).not.toContain("src/mine.ts");
	expect(s.sent[0]?.options).toEqual({ triggerTurn: true, deliverAs: "followUp" });
});

test("the commit or PR verdict is shown to the user once per change and never starts a turn", async () => {
	const s = await session({ ".harness.json": CONFIG });
	await s.write("src/a.ts", "export const a = 1;\n");
	await s.emit("agent_end", { messages: [] });
	await s.emit("agent_end", { messages: [] });
	expect(s.notices.filter((line) => line.startsWith("Harness →"))).toEqual(["Harness → commit: the uncommitted changes form one unit; no test reaches src/a.ts"]);
	expect(s.sent).toEqual([]);
});

test("removing an export is flagged with the symbol, with or without a project file", async () => {
	const s = await session({ "src/a.ts": "export const keep = 1;\nexport const gone = 2;\n" });
	expect((await s.write("src/a.ts", "export const keep = 2;\n")).note).toContain("src/a.ts no longer exports gone. Check every user with lsp_find_references");
	expect((await s.write("src/b.ts", "export const fresh = 1;\n")).note).toBe("");
});

test("without .harness.json nothing is blocked or announced; a broken one warns and does not stop work", async () => {
	const plain = await session({});
	expect((await plain.write("src/db.ts", "prisma.user();\n")).verdict).toBeUndefined();
	expect(await plain.emit("tool_call", { toolName: "bash", input: { command: "git push" } })).toBeUndefined();
	await plain.emit("agent_end", { messages: [] });
	expect([...plain.notices, ...plain.sent]).toEqual([]);
	const broken = await session({ ".harness.json": "{" });
	expect(broken.notices[0]).toStartWith("Direction checks are off: .harness.json:");
	expect((await broken.write("src/db.ts", "prisma.user();\n")).verdict).toBeUndefined();
	expect(readFileSync(join(broken.root, "src/db.ts"), "utf8")).toBe("prisma.user();\n");
});

test("this project's hosted-CI rule catches trigger forms and ignores a step that pushes an image", async () => {
	const core = await loadHarnessCore();
	const harness = core.loadHarness(join(import.meta.dir, ".."));
	const hits = (yaml: string) => core.directionFindings(".github/workflows/x.yml", yaml.split("\n").map((text, i) => ({ number: i + 1, text })), harness, "diff").length;
	for (const yaml of ["on: push", "on: [push, pull_request]", "on:\n  - push", "on:\n  push:\n    tags: ['v*']", "on:\n  pull_request_target:", "on:\n  schedule:\n    - cron: '0 0 * * *'"]) expect(hits(yaml)).toBe(1);
	for (const yaml of ["on:\n  workflow_dispatch:", "        with:\n          push: true", "      - run: git push"]) expect(hits(yaml)).toBe(0);
});

test("/harness starts the pass, /harness status only reports, and /swarm says when its skill is missing", async () => {
	const s = await session({ ".harness.json": CONFIG }, { "src/a.ts": "export const a = 1;\n" });
	await s.command("harness", "");
	await s.command("harness", "init");
	expect(s.asked).toEqual(["/skill:max-build harness", "/skill:max-build harness init"]);
	await s.command("harness", "status");
	expect(s.notices.at(-1)).toContain("ship: commit");
	await s.command("swarm", "port the parsers");
	expect(s.asked).toHaveLength(2);
	expect(s.notices.at(-1)).toContain("swarm skill is not installed");
});
