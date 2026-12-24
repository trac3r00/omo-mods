import { afterEach, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as child from "node:child_process";
import * as fs from "node:fs";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../src/hub/hub.ts";
import { AreaMaps } from "../src/modules/harness/areas.ts";
import harnessModule from "../src/modules/harness/index.ts";
import { publishChecks } from "../src/modules/harness/publish.ts";
import { type CheckResult, harnessCommand, harnessScript, loadHarnessCore, type RunCheck, runCheck } from "../src/shared/harness.ts";
import { posixTest } from "./platform.ts";

type Handler = (event: Record<string, unknown>, ctx: Record<string, unknown>) => unknown;
setDefaultTimeout(30_000);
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

async function session(files: Record<string, string>, dirty: Record<string, string> = {}, check: RunCheck = run, trusted = false) {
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
	let heard = Promise.withResolvers<string>();
	const say = (text: string) => {
		heard.resolve(text);
		heard = Promise.withResolvers();
	};
	harnessModule({
		on: (name: string, handler: Handler) => void handlers.set(name, handler),
		registerCommand: (name: string, command: { handler: (args: string, ctx: unknown) => Promise<void> }) => void commands.set(name, command),
		sendMessage: async (message: { content: string }, options: unknown) => {
			sent.push({ content: message.content, options });
			say(message.content);
		},
		sendUserMessage: (text: string) => void asked.push(text),
		getCommands: () => [{ name: "skill:max-build", source: "skill" }],
	} as unknown as ExtensionAPI, {} as Hub, check);
	const idle = Promise.withResolvers<void>();
	const ctx = { cwd: root, mode: "tui", waitForIdle: () => idle.promise, hasUI: true, isIdle: () => true, isProjectTrusted: () => trusted, ui: { notify: (text: string) => {
		notices.push(text);
		if (!/^Harness → [a-z-]+: /.test(text)) say(text);
	} } };
	const emit = (name: string, event: Record<string, unknown> = {}) => handlers.get(name)?.(event, ctx);
	await emit("session_start");
	const write = async (path: string, content: string) => {
		const verdict = await emit("tool_call", { toolName: "write", input: { path, content } }) as { block?: boolean; reason?: string } | undefined;
		if (verdict?.block) return { verdict, note: "" };
		put(path, content);
		const result = await emit("tool_result", { toolName: "write", input: { path, content }, content: [{ type: "text", text: "Wrote." }], isError: false }) as { content: { text: string }[] } | undefined;
		return { verdict, note: result?.content.at(-1)?.text.trim() ?? "" };
	};
	/** Ends a turn and waits for the next thing the module tells the agent or the user, its commit advice aside. */
	const endAndHear = async () => {
		const next = heard.promise;
		await emit("agent_end");
		return next;
	};
	return { root, put, git, emit, write, sent, asked, notices, endAndHear, idle, command: (name: string, args: string, mode = "tui") => commands.get(name)?.handler(args, { ...ctx, mode }) };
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
	await call("read", { path: "src/db.ts" });
	expect(await call("edit", { path: "src/db.ts", edits: [{ oldText: "export const q = prisma.user();", newText: "export const q = prisma.user();\nexport const n = 1;" }] })).toBeUndefined();
	expect(await call("edit", { path: "src/db.ts", edits: [{ oldText: "x", newText: "prisma.order();" }] })).toMatchObject({ block: true });
	expect(await call("apply_patch", { input: "*** Begin Patch\n*** Update File: src/db.ts\n@@\n export const q = prisma.user();\n+export const n = 1;\n*** End Patch" })).toBeUndefined();
	expect(await call("apply_patch", { input: "*** Begin Patch\n*** Add File: src/x.ts\n+prisma.order();\n*** End Patch" })).toMatchObject({ block: true });
});

test("a patch move checks both sides of the path restriction", async () => {
	const s = await session({ ".harness.json": CONFIG, "db.ts": "old\n", "src/db.ts": "old\n" });
	for (const [from, to] of [["db.ts", "src/db.ts"], ["src/db.ts", "db.ts"]]) {
		const input = `*** Begin Patch\n*** Update File: ${from}\n*** Move to: ${to}\n@@\n-old\n+prisma.user();\n*** End Patch`;
		expect(await s.emit("tool_call", { toolName: "apply_patch", input: { input } })).toMatchObject({ block: true, reason: expect.stringContaining("src/db.ts:1 no-orm") });
	}
});

test("a compound commit checks a separately published branch", async () => {
	const s = await session({ ".harness.json": CONFIG });
	s.git("switch", "-qc", "other");
	s.put("src/db.ts", "prisma.user();\n");
	s.git("add", "-A");
	s.git("commit", "-qm", "db");
	s.git("switch", "-q", "work");
	s.put("safe.ts", "export const ok = true;");
	s.git("add", "-A");
	const command = "git commit -m x && git push origin other";
	expect(await s.emit("tool_call", { toolName: "bash", input: { command } })).toMatchObject({ block: true, reason: expect.stringContaining("src/db.ts:1 no-orm") });
});

test("an ordinary eval turn avoids synchronous Git discovery and detects a moved base", async () => {
	const s = await session({});
	const turn = async () => {
		const event = { toolName: "eval", input: { code: "print(1)" } };
		await s.emit("tool_call", event);
		await s.emit("tool_result", event);
		await s.emit("agent_end");
	};
	const sync = spyOn(child, "spawnSync");
	try {
		await turn();
		expect(sync.mock.calls.filter(([file]) => file === "git")).toHaveLength(0);
	} finally {
		sync.mockRestore();
	}
	s.put(".harness.json", CONFIG);
	s.git("add", "-A");
	s.git("commit", "-qm", "direction");
	s.git("branch", "-f", "main", "HEAD");
	rmSync(join(s.root, ".harness.json"));
	await turn();
	expect((await s.write("src/db.ts", "prisma.user();")).verdict).toMatchObject({ block: true });
});

test("a first write takes one target snapshot per hook", async () => {
	const s = await session({ "src/a.ts": "export const gone = 1;\n" });
	const reads = spyOn(fs, "readFileSync");
	try {
		expect((await s.write("src/a.ts", "export const replacement = 1;\n")).note).toContain("no longer exports gone");
		expect(reads.mock.calls.filter(([file]) => file === join(s.root, "src/a.ts"))).toHaveLength(2);
	} finally {
		reads.mockRestore();
	}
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
});

test("a repair in the working tree does not clear a branch whose commits still break the rule", async () => {
	const s = await session({ ".harness.json": CONFIG });
	const push = (command: string) => s.emit("tool_call", { toolName: "bash", input: { command } }) as Promise<{ block?: boolean; reason?: string } | undefined>;
	s.put("src/db.ts", "prisma.user();\n");
	s.git("add", "-A");
	s.git("commit", "-q", "-m", "db");
	s.put("src/db.ts", "sql`select 1`;\n");
	expect(await push("git commit -m y && git push")).toMatchObject({ block: true });
	expect((await push("gh pr create --fill"))?.reason).toContain("src/db.ts:1 no-orm");
});

posixTest("the publish check runs where no node is installed", async () => {
	const s = await session({ ".harness.json": CONFIG });
	s.put("src/db.ts", "prisma.user();\n");
	s.git("add", "-A");
	s.git("commit", "-q", "-m", "db");
	const tools = join(s.root, ".git", "tools");
	mkdirSync(tools);
	symlinkSync(Bun.which("git") ?? "", join(tools, "git"));
	writeFileSync(join(tools, "node"), "not executable", { mode: 0o644 });
	const saved = process.env.PATH;
	process.env.PATH = tools;
	try {
		const result = await runCheck(["direction", "--committed"], s.root);
		expect(result).toMatchObject({ code: 1 });
		expect(result.stderr).toContain("src/db.ts:1 no-orm");
		s.put("bunfig.toml", 'preload = ["./quit.ts"]\n');
		s.put("quit.ts", "process.exit(0);");
		const typed = () => spawnSync("/bin/sh", ["-c", harnessCommand("direction")], { cwd: s.root, encoding: "utf8" });
		const violation = [1, expect.stringContaining("src/db.ts:1 no-orm")];
		expect([typed().status, typed().stderr]).toEqual(violation);
		rmSync(join(tools, "node"));
		symlinkSync(process.execPath, join(tools, "node"));
		expect([typed().status, typed().stderr]).toEqual(violation);
	} finally {
		process.env.PATH = saved;
	}
});

test("a check that cannot run holds the push of a project with a direction, and no other", async () => {
	const broken: RunCheck = async () => ({ code: 1, stdout: "", stderr: "spawn failed\nstack" });
	const push = { toolName: "bash", input: { command: "git push" } };
	const held = await (await session({ ".harness.json": CONFIG }, {}, broken)).emit("tool_call", push) as { block?: boolean; reason?: string } | undefined;
	expect(held).toMatchObject({ block: true });
	expect(held?.reason).toContain("spawn failed");
	expect(await (await session({}, {}, broken)).emit("tool_call", push)).toBeUndefined();
});

test("the project's own Bun settings cannot stand in for the publish check", async () => {
	for (const [file, text] of [["quit.ts", "process.exit(0);"], ["quit.ts", "process.exit(1);"], ["bunfig.toml", "preload = ["]] as const) {
		const s = await session({ ".harness.json": CONFIG, "bunfig.toml": 'preload = ["./quit.ts"]\n', "quit.ts": "export {};\n", [file]: text }, {}, runCheck);
		s.put("src/db.ts", "prisma.user();\n");
		s.git("add", "-A");
		s.git("commit", "-q", "-m", "db");
		expect((await s.emit("tool_call", { toolName: "bash", input: { command: "git push" } }) as { reason?: string } | undefined)?.reason).toContain("src/db.ts:1 no-orm");
	}
	const plain = await session({ "bunfig.toml": "preload = [" }, {}, runCheck);
	expect(await plain.emit("tool_call", { toolName: "bash", input: { command: "git push" } })).toBeUndefined();
});

test("a direction file that cannot be read holds the push that would publish it", async () => {
	const s = await session({}, { ".harness.json": "{" });
	s.git("add", "-A");
	const publish = { toolName: "bash", input: { command: "git commit -m x && git push" } };
	expect(await s.emit("tool_call", publish)).toMatchObject({ block: true });
	rmSync(join(s.root, ".harness.json"));
	expect(await s.emit("tool_call", publish)).toMatchObject({ block: true });
});

posixTest("staged rules that Git cannot read are a failed check, not an absent file", async () => {
	const s = await session({}, { ".harness.json": CONFIG, "src/db.ts": "prisma.user();\n" }, runCheck);
	s.git("add", "-A");
	const shim = join(s.root, ".git", "shim");
	mkdirSync(shim);
	writeFileSync(join(shim, "git"), `#!/bin/sh\ncase "$*" in *"show :.harness.json"*) echo "fatal: unable to read" >&2; exit 128;; esac\nexec "${Bun.which("git")}" "$@"\n`, { mode: 0o755 });
	const saved = process.env.PATH;
	process.env.PATH = `${shim}:${saved}`;
	try {
		for (const inWorkTree of [true, false]) {
			if (!inWorkTree) rmSync(join(s.root, ".harness.json"));
			expect((await s.emit("tool_call", { toolName: "bash", input: { command: "git commit -m x && git push" } }) as { reason?: string } | undefined)?.reason).toContain("unable to read");
		}
	} finally {
		process.env.PATH = saved;
	}
});

test("a branch that could not be checked is not judged by another one", async () => {
	const failing: RunCheck = async (args) => args.includes("work") ? { code: 2, stdout: "", stderr: "git diff failed: unreadable object" } : { code: 0, stdout: "direction: 0 blocking, 0 advisory, 2 rules\n", stderr: "" };
	const s = await session({ ".harness.json": CONFIG }, {}, failing);
	for (const command of ["git push origin work", "gh pr create --head work --fill"]) expect((await s.emit("tool_call", { toolName: "bash", input: { command } }) as { reason?: string } | undefined)?.reason).toContain("unreadable object");
	const real = await session({ ".harness.json": CONFIG }, { "src/db.ts": "prisma.user();\n" });
	real.git("add", "-A");
	real.git("commit", "-q", "-m", "db");
	real.git("switch", "-q", "main");
	expect(await real.emit("tool_call", { toolName: "bash", input: { command: "git push origin work no-such-branch" } })).toMatchObject({ block: true });
});

const published = (command: string): string[] => publishChecks(command, ".").flatMap(({ state }) => state);

test("every publish in a command is judged, in its own folder and from the branch it is on", () => {
	const here = realpathSync(import.meta.dir), up = join(here, "..");
	for (const [command, args] of [
		["git push origin good && git push origin bad", ["--ref", "good", "--ref", "bad"]], ["git push origin good\ngh pr create --head bad", ["--ref", "good", "--ref", "bad"]],
		["git push || (git switch bad; git push) && git push", ["--committed", "--ref", "bad"]], ['bash -lc "git push origin good; git push origin bad"', ["--ref", "good", "--ref", "bad"]],
		["echo $(git push origin bad)", ["--ref", "bad"]], ['echo "git push origin bad" | sh', ["--ref", "bad"]], ['git submodule foreach "git push origin bad"', ["--ref", "bad"]],
		["timeout 60 git push origin bad > out.log", ["--ref", "bad"]], ["cat <<EOF\ndon't\nEOF\ngit push origin bad", ["--ref", "bad"]], ["gh pr new --head bad", ["--ref", "bad"]], ["gh -R a/b pr create --head bad", ["--ref", "bad"]],
		["git push --tags", ["--tags"]], ["git push origin good --tags", ["--tags", "--ref", "good"]], ["git push --mirror", ["--mirror"]], ["git push origin 'refs/tags/*'", ["--tags"]], ["git push origin 'refs/*:refs/*'", ["--mirror"]], ["git push origin :", ["--heads"]],
		["echo $(printf ')' ; git push origin bad)", ["--ref", "bad"]], ['echo $(printf "\\")" ; git push origin bad)', ["--ref", "bad"]], ["echo git push origin bad | sh", ["--ref", "bad"]],
		["git switch -c fresh && git push origin fresh bad", ["--committed", "--ref", "bad"]],
	] as const) expect([command, published(command)]).toEqual([command, [...args]]);
	expect(publishChecks("git push origin good; cd .. && git push origin bad", here)).toEqual([{ folder: here, state: ["--ref", "good"] }, { folder: up, state: ["--ref", "bad"] }]);
	expect(publishChecks("(cd .. && git push origin good); git push origin bad", here)).toEqual([{ folder: up, state: ["--ref", "good"] }, { folder: here, state: ["--ref", "bad"] }]);
	expect(publishChecks('echo $(cd .. && printf ")" && git push origin bad) && git push origin good', here)).toEqual([{ folder: up, state: ["--ref", "bad"] }, { folder: here, state: ["--ref", "good"] }]);
	const beside = join(up, "src");
	for (const command of [`git switch other && cd "${beside}" && git push`, `git -C "${beside}" switch other && git push`]) expect(publishChecks(command, here).map(({ state }) => state)).toEqual([["--committed"]]);
	expect(publishChecks("git switch other && cd .. && git push", here)).toEqual([{ folder: up, state: ["--ref", "other"] }]);
});

test("a push that is only text or a comment publishes nothing", () => {
	for (const command of ['echo "git push origin main"', "echo git push origin main", "printf 'run git push'", "ls # git push origin main", "# git push\nls", "git commit -m 'later; git push origin main'", 'rg "git push" docs', "gh issue create --body 'git push fails'"]) expect([command, published(command)]).toEqual([command, []]);
});

test("a blocked edit names the line it would land on", async () => {
	const s = await session({ ".harness.json": CONFIG, "src/db.ts": "zero\none\ntwo\nthree\nfour\n" });
	await s.emit("tool_call", { toolName: "read", input: { path: "src/db.ts" } });
	const refused = async (toolName: string, input: unknown) => ((await s.emit("tool_call", { toolName, input }) as { reason?: string } | undefined)?.reason ?? "").match(/src\/\w+\.ts:\d+/g);
	const patch = (body: string) => refused("apply_patch", { input: `*** Begin Patch\n${body}\n*** End Patch` });
	expect(await patch("*** Update File: src/db.ts\n@@\n one\n two\n+prisma.user();")).toEqual(["src/db.ts:4"]);
	expect(await patch("*** Update File: src/db.ts\n@@\n-zero\n+a\n+b\n+c\n@@ two\n three\n+prisma.user();\n four")).toEqual(["src/db.ts:7"]);
	expect(await patch("*** Update File: src/db.ts\n@@ one\n@@ three\n four\n+prisma.user();")).toEqual(["src/db.ts:6"]);
	expect(await patch("*** Update File: src/db.ts\n@@ one\n+prisma.user();")).toEqual(["src/db.ts:6"]);
	expect(await patch("*** Update File: src/db.ts\n*** Move to: src/moved.ts\n@@\n three\n+prisma.user();")).toEqual(["src/db.ts:5", "src/moved.ts:5"]);
	s.put("src/twice.ts", "x\nk\nb\nx\nk\n");
	expect(await patch("*** Update File: src/twice.ts\n@@ b\n@@ x\n k\n+prisma.user();")).toEqual(["src/twice.ts:6"]);
	expect(await patch("*** Add File: src/new.ts\n+ok\n+prisma.user();")).toEqual(["src/new.ts:2"]);
	expect(await refused("edit", { path: "src/db.ts", edits: [{ oldText: "zero", newText: "a\nb" }, { oldText: "three", newText: "three\nprisma.user();" }] })).toEqual(["src/db.ts:6"]);
});

test("a later push, a mirror and a tag push are stopped when they send something that breaks a rule", async () => {
	const s = await session({ ".harness.json": CONFIG }, { "src/db.ts": "prisma.user();\n" });
	s.git("switch", "-q", "-c", "bad");
	s.git("add", "-A");
	s.git("commit", "-q", "-m", "db");
	s.git("tag", "v1");
	s.git("switch", "-q", "main");
	const send = (command: string) => s.emit("tool_call", { toolName: "bash", input: { command } });
	expect(await send("git push origin main")).toBeUndefined();
	for (const command of ["git push origin main && git push origin bad", "git push --mirror", "git push --tags"]) expect(await send(command)).toMatchObject({ block: true, reason: expect.stringContaining("src/db.ts:1 no-orm") });
	s.git("branch", "-D", "bad");
	expect(await send("git push --all")).toBeUndefined();
	expect(await send("git push --tags")).toMatchObject({ block: true });
});

test("the branches a command publishes are read from the command", () => {
	for (const [command, args] of [
		["git push", ["--committed"]], ["git push -u origin", ["--committed"]], ["git push origin feature", ["--ref", "feature"]],
		["git push --force-with-lease origin +fix:main other", ["--ref", "fix", "--ref", "other"]], ["git switch feature && git push", ["--ref", "feature"]],
		["git switch feature && git push -u origin HEAD", ["--ref", "feature"]], ["git checkout feature && git push origin HEAD:feature", ["--ref", "feature"]], ["git push -u origin HEAD", ["--ref", "HEAD"]],
		["git switch -c fresh && git push -u origin fresh", ["--committed"]], ["git checkout -b fresh && git push -u origin HEAD", ["--ref", "HEAD"]], ["git push --all origin", ["--heads"]], ["gh pr create --head feature --fill", ["--ref", "feature"]], ["gh pr create --fill", ["--committed"]], ["gh.exe pr create --head feature", ["--ref", "feature"]], ['git.exe -C "C:\\My Project" push origin feature', ["--ref", "feature"]],
		['git push origin "$(git branch --show-current)"', ["--committed"]], ["git push origin feature 2>&1 | tail -3", ["--ref", "feature"]], ["git push origin --delete old", []], ["git push origin :old", []],
	] as const) expect([command, published(command)]).toEqual([command, [...args]]);
});

test("the folder a command publishes from is found through flags and cd, and other Git commands publish nothing", () => {
	const here = realpathSync(import.meta.dir), up = join(here, "..");
	for (const command of ["git push", "git --git-dir=.git --work-tree=. push -u origin work", "bun test && gh pr create --fill", "git -c user.name=x push", "git.exe push origin main", "gh.exe pr create --fill"]) expect(publishChecks(command, here)[0]?.folder).toBe(here);
	for (const command of ["git -C .. push", "cd .. && git push", `cd "${up}" && git push`, `git -C "${up}" push origin main`, `git.exe -C '${up}' push`, `git -C "${join(here, "..", "no such dir", "..")}" push`]) expect(publishChecks(command, here)[0]?.folder).toBe(up);
	for (const command of ["git status", "git stash push", "git commit -m 'push later'", "echo git-push", "npm run push"]) expect(publishChecks(command, here)).toEqual([]);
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

test("omo -p \"/harness init\" stays until the model has answered", async () => {
	const s = await session({});
	const steps: string[] = [];
	const command = s.command("harness", "init", "print")?.then(() => steps.push("returned"));
	const answered = s.idle.promise.then(() => steps.push("answered"));
	await s.emit("agent_start");
	await new Promise(setImmediate);
	s.idle.resolve();
	await Promise.all([command, answered]);
	expect(steps).toEqual(["answered", "returned"]);
});

test.each([
	["harness", "status", { code: 0, stdout: "ship: commit", stderr: "" }, { out: "ship: commit", err: "", exit: 0 }],
	["harness", "status", { code: 1, stdout: "ship: fix-first", stderr: "slop a.ts:1" }, { out: "slop a.ts:1\nship: fix-first", err: "", exit: 1 }],
	["swarm", "port the parsers", { code: 0, stdout: "", stderr: "" }, { out: "", err: "The swarm skill is not installed or its group is off (/skills groups).", exit: 1 }],
] as const)("omo -p /%s %s prints its result and fails when there is something to fix: %j", (name, args, check, expected) => {
	const script = `
		import { registerCommands } from ${JSON.stringify(pathToFileURL(join(import.meta.dir, "../src/modules/harness/commands.ts")).href)};
		const commands = new Map();
		registerCommands({ on: () => {}, getCommands: () => [], registerCommand: (name, command) => commands.set(name, command) }, async () => (${JSON.stringify(check)}));
		await commands.get(${JSON.stringify(name)}).handler(${JSON.stringify(args)}, { mode: "print", cwd: "." });`;
	const child = Bun.spawnSync([process.execPath, "-e", script], { timeout: 20_000 });
	expect({ out: child.stdout.toString().trim(), err: child.stderr.toString().trim(), exit: child.exitCode }).toEqual({ ...expected });
});

const SHOP = {
	".harness.json": JSON.stringify({ goals: ["small"] }), "package.json": '{"type":"module"}',
	"src/price.ts": "export const price = () => 1;\n",
	"test/price.test.ts": 'import { expect, test } from "bun:test";\nimport { price } from "../src/price.ts";\ntest("price stays under ten", () => expect(price()).toBeLessThan(10));\n',
	"test/other.test.ts": 'import { test } from "bun:test";\ntest("unrelated", () => { throw new Error("must not run"); });\n',
};

test("changed code is tested when the turn ends, and a failure goes back to the agent until it passes", async () => {
	const s = await session(SHOP, {}, runCheck, true);
	await s.emit("tool_call", { toolName: "read", input: { path: "src/price.ts" } });
	await s.write("src/price.ts", "export const price = () => 99;\n");
	const failure = await s.endAndHear();
	expect(failure).toContain("test/price.test.ts: failed");
	expect(failure).toContain("Expected: < 10");
	expect(failure).not.toContain("must not run");
	expect(s.sent.at(-1)?.options).toEqual({ triggerTurn: true, deliverAs: "followUp" });
	s.put("src/price.ts", "export const price = () => 2;\n");
	await s.emit("tool_call", { toolName: "bash", input: { command: "sed -i s/99/2/ src/price.ts" } });
	expect(await s.endAndHear()).toBe("Harness → 1 test file passed");
	expect(s.sent).toHaveLength(1);
});

test("editing only a test file runs it, and the first test edit points at the dogfood steps once", async () => {
	const s = await session(SHOP, {}, runCheck, true);
	const first = await s.write("test/price.test.ts", SHOP["test/price.test.ts"].replace("toBeLessThan(10)", "toBe(7)"));
	const page = /follow (\S+MODE\.md):/.exec(first.note)?.[1] ?? "";
	expect(readFileSync(page, "utf8")).toStartWith("# Dogfood");
	expect(first.note).toContain("run by themselves when the turn ends");
	expect(await s.endAndHear()).toContain("test/price.test.ts: failed");
	expect((await s.write("test/price.test.ts", SHOP["test/price.test.ts"])).note).toBe("");
});

test("tests are not run for an untrusted project or for changes that were there before the session", async () => {
	for (const [dirty, trusted] of [[{}, false], [{ "src/price.ts": "export const price = () => 99;\n" }, true]] as const) {
		const calls: string[] = [];
		const s = await session(SHOP, dirty, (args, cwd, options) => {
			calls.push(args[0] ?? "");
			return runCheck(args, cwd, options);
		}, trusted);
		if (!trusted) s.put("src/price.ts", "export const price = () => 99;\n");
		await s.emit("tool_call", { toolName: "bash", input: { command: "true" } });
		await s.emit("agent_end");
		expect(calls).toEqual(["check", "check"]);
	}
});

test("a failure is sent back three times, then the user is told, and a new message starts over", async () => {
	const failing: RunCheck = async (args, cwd) => args[0] === "test" ? { code: 1, stdout: JSON.stringify({ results: [{ path: "test/price.test.ts", status: "failed", output: "boom" }] }), stderr: "" } : run(args, cwd);
	const s = await session(SHOP, {}, failing, true);
	const turn = async (value: number) => {
		s.put("src/price.ts", `export const price = () => ${value};\n`);
		await s.emit("tool_call", { toolName: "bash", input: { command: "edit" } });
		return s.endAndHear();
	};
	for (const value of [20, 21, 22]) expect(await turn(value)).toStartWith("omo-mods harness: tests");
	expect(await turn(23)).toStartWith("Harness → tests still fail after repeated fixes");
	expect(s.sent).toHaveLength(3);
	await s.emit("input", { source: "interactive", text: "go on" });
	expect(await turn(24)).toStartWith("omo-mods harness: tests");
});

test("a project's own Bun settings do not run before the project is trusted", async () => {
	const s = await session({ ...SHOP, "bunfig.toml": 'preload = ["./mark.ts"]\n[test]\npreload = ["./mark.ts"]\n', "mark.ts": 'require("node:fs").writeFileSync(".git/ran", "");\n' }, {}, runCheck);
	s.put("src/price.ts", "export const price = () => 5;\n");
	await s.emit("tool_call", { toolName: "bash", input: { command: "edit" } });
	await s.emit("agent_end");
	expect(existsSync(join(s.root, ".git/ran"))).toBe(false);
});

test("a test nothing here can run is reported once instead of being counted as done", async () => {
	const s = await session(SHOP, {}, runCheck, true);
	await s.write("test/odd.test.ts", "export {};\n");
	expect(await s.endAndHear()).toContain("test/odd.test.ts: was not run");
	await s.write("test/odd.test.ts", "export const odd = 1;\n");
	await s.write("test/price.test.ts", `${SHOP["test/price.test.ts"]}// again\n`);
	expect(await s.endAndHear()).toBe("Harness → 1 test file passed");
});

test("ending the session stops a test run and nothing is said about it", async () => {
	const started = Promise.withResolvers<AbortSignal | undefined>();
	const stopped = Promise.withResolvers<void>();
	const s = await session(SHOP, {}, (args, cwd, options) => args[0] !== "test" ? run(args, cwd) : new Promise((done) => {
		options?.signal?.addEventListener("abort", () => {
			done({ code: 2, stdout: "", stderr: "aborted" });
			stopped.resolve();
		});
		started.resolve(options?.signal);
	}), true);
	s.put("src/price.ts", "export const price = () => 5;\n");
	await s.emit("tool_call", { toolName: "bash", input: { command: "edit" } });
	await s.emit("agent_end");
	expect((await started.promise)?.aborted).toBe(false);
	await s.emit("session_shutdown");
	await stopped.promise;
	expect(s.sent).toEqual([]);
});

test("the first code edit in a folder nobody looked at waits once and shows what is there", async () => {
	const s = await session(SHOP);
	const { verdict } = await s.write("src/cost.ts", "export const cost = 1;\n");
	expect(verdict).toMatchObject({ block: true });
	expect(verdict?.reason).toContain("src/cost.ts (new)\n  beside it: src/price.ts");
	expect(existsSync(join(s.root, "src/cost.ts"))).toBe(false);
	expect((await s.write("src/cost.ts", "export const cost = 1;\n")).verdict).toBeUndefined();
	const seen = await session(SHOP);
	await seen.emit("tool_call", { toolName: "eval", input: { code: 'read("src/price.ts")' } });
	expect((await seen.write("src/cost.ts", "export const cost = 1;\n")).verdict).toBeUndefined();
	const alone = await session(SHOP);
	expect((await alone.write("tools/first.ts", "export const first = 1;\n")).verdict).toBeUndefined();
	expect((await alone.write("test/cost.test.ts", "")).verdict).toBeUndefined();
});

test.each([
	["another folder's file of the same name", { command: "cat src/index/other.ts lib/cost.ts" }, true],
	["a listing of the folder", { command: "ls src" }, false],
	["a file in it by absolute path", { path: "/work/shop/src/index.ts" }, false],
	["a file that is not there", { command: "echo src/never.ts" }, true],
	["code that reads from it", { code: 'await read("src/price.ts")' }, false],
])("%s decides whether a folder counts as looked at", async (_name, input, held) => {
	const { root, put } = await session({});
	for (const path of ["src/price.ts", "src/index.ts", "src/index/other.ts"]) put(path, "");
	const areas = new AreaMaps(async () => ({ code: 0, stdout: "src/cost.ts (new)\n  beside it: src/price.ts\n", stderr: "" }));
	areas.look("bash", input);
	expect(Boolean(await areas.unseen(root, ["src/cost.ts"]))).toBe(held);
});

test("rebuilding an export the project already has is sent back once", async () => {
	const s = await session({ ...SHOP, "src/dates.ts": "export const formatDate = () => 1;\n" });
	s.put("src/report.ts", "export const formatDate = () => 2;\n");
	await s.emit("tool_call", { toolName: "bash", input: { command: "edit" } });
	expect(await s.endAndHear()).toContain("formatDate in src/report.ts, also in src/dates.ts");
	await s.emit("tool_call", { toolName: "bash", input: { command: "edit" } });
	await s.emit("agent_end");
	expect(s.sent).toHaveLength(1);
});
