import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { runInNewContext } from "node:vm";
import { writeStatusCache } from "../src/modules/runner/handoffs.ts";
import { recordSpace, spacesPath } from "../src/modules/runner/launch.ts";
import * as dashboard from "../src/modules/dashboard/config.ts";
import { panelSource } from "./herdr-panel-source.ts";

const now = Date.UTC(2026, 10, 20);
let clock = now;
const root = "/data";

/** Two OmO sessions in their own tabs; `owner` opened a subagent monitor tab (`monitor`, terminal t9), `other` did not. */
const files = new Map<string, string>();
for (const id of ["owner", "other"]) {
	for (const kind of ["hud", "plugins", "bots"]) files.set(`${root}/dashboard/${kind}/${id}.json`, JSON.stringify({ sessionId: id, statuses: {}, updatedAt: now }));
}
files.set(`${root}/dashboard/agents/owner.json`, JSON.stringify({ slots: [{ paneId: "t9", tabId: "monitor", taskId: "st_1" }] }));
files.set(`${root}/dashboard/agents/other.json`, JSON.stringify({ slots: [] }));
const panes = [{ terminal: "other", tab: "b" }, { terminal: "owner", tab: "a" }, { terminal: "t9", tab: "monitor" }, { terminal: "sh", tab: "plain" }, { terminal: "far/owner", tab: "c" }];

const readFixture = async (path: string): Promise<string> => { const text = files.get(path); if (text === undefined) throw new Error("missing"); return text; };

type Exec = (command: string, args: string[], options: { on?: string | null }) => Promise<{ code: number; stdout: string; stderr: string }>;
const noExec: Exec = async () => ({ code: 1, stdout: "", stderr: "" });

function panel(file: string, name: string, focus: { tab: string; terminal: string; space?: string }, readTextFile = readFixture, exec: Exec = noExec, live?: { argv: string[]; app: string }) {
	const source = panelSource(file);
	const Panel = runInNewContext(`${source}\n${name}`, {
		Date: class extends Date { static now() { return clock; } },
		View: class {},
		focused: () => focus,
		panes: () => live ? [{ ...focus, app: live.app, status: "working", program: { key: live.app } }] : focus.terminal === "t7" ? [...panes, { ...focus, program: { shell: true } }] : panes,
		terminals: () => live ? [{ address: focus.terminal, foreground: { argv: live.argv }, report: { app: live.app, msg: "Running checks" } }] : [],
		readTextFile,
		exec,
	});
	const view = Object.assign(Object.create(Panel.prototype), { dir: root, pin: null, cache: new Map(), stale: new Set(), loading: new Map(), invalid: new Set() });
	const pending: Promise<unknown>[] = [];
	const cx = { spawn: (run: (context: unknown) => Promise<unknown>) => { pending.push(run(cx)); }, notify: () => {} };
	// Each pick starts the reads it still needs; it has settled once a pick starts none.
	const settle = async (): Promise<{ id?: string } | null> => {
		for (;;) {
			const found = view.pick(cx);
			if (!pending.length) return found ?? null;
			await Promise.all(pending.splice(0));
		}
	};
	return { view, cx, pending, settle };
}

const PANELS = [["omo-session/main.js", "OmoSession"], ["omo-agents/main.js", "OmoAgents"], ["omo-plugins/main.js", "OmoPlugins"], ["omo-bots/session.js", "Session"]] as const;

test.each(PANELS)("%s reads a Windows machine that has no cat.exe, without reading local data", async (file, name) => {
	const read = async (path: string, options?: { on?: string }) => {
		if (options?.on !== "cms-desktop") throw Error("not remote");
		if (!/dashboard\/(hud|plugins|bots|roster)\/t1.json$/.test(path)) throw Error("missing");
		return JSON.stringify({ sessionId: "windows", updatedAt: now });
	};
	const noCat = async () => { throw Error("cannot start cat: program not found"); };
	const found = await panel(file, name, { tab: "r", terminal: "cms-desktop/t1" }, read, noCat).settle();
	expect(found).toMatchObject({ id: "t1", on: "cms-desktop" });
});

test("SSH OmO reads the exact runner's native HUD, rejects cross-session data and never sends picker actions to the launcher", async () => {
	const file = "/home/user/.omo/agent/sessions/--work--/date-s9.jsonl";
	const live = { app: "omo", argv: ["ssh", "-tt", "worker-09", `omo --session '${file}'`] };
	const session = { id: "s9", file, live: true, cwd: "/work" };
	const statuses = [{ runner: { name: "worker-09" }, checkedAt: now, up: true, sessions: [session] }];
	const calls: string[][] = [];
	let spaces: object[] = [];
	let disconnected = false;
	let hud = { sessionId: "s9", sessionFile: file, model: "astra:high", todos: [], totals: { requests: 18 } };
	const exec: Exec = async (cmd, args, { on }) => {
		if (on !== "launcher") throw Error("wrong machine");
		if (cmd === "cat") return { code: 0, stdout: JSON.stringify(args[0]?.endsWith("/runner/status.json") ? { statuses } : args[0]?.endsWith("/runner/spaces.json") ? spaces : null), stderr: "" };
		calls.push([cmd, ...args]);
		if (disconnected) throw Error("lost connection");
		const warm = args.at(-1)?.includes('"previous":"v1"');
		return { code: 0, stdout: JSON.stringify({ hud: warm ? { ...hud, todos: undefined, totals: {} } : hud,
			stamp: "v1", socket: "tui-09", plugins: { models: [] }, ok: true }), stderr: "" };
	};
	const make = () => panel("omo-session/main.js", "OmoSession", { tab: "r", terminal: "launcher/t8" }, readFixture, exec, live);
	const { view, settle } = make();
	const found = await settle();
	expect(found).toMatchObject({ via: "worker-09", hud, plugins: { models: [] } });
	expect(calls).toHaveLength(1);
	expect(await view.ask(found, { action: "thinking", level: "high" })).toMatchObject({ ok: true });
	expect(calls).toHaveLength(2);
	for (const args of calls) {
		expect(args[0]).toBe("ssh");
		expect(args.at(-2)).toBe("worker-09");
		expect(args.at(-1)).toContain(file);
	}
	const refresh = () => { for (const key of view.cache.keys()) view.stale.add(key); return settle(); };
	expect(await refresh()).toMatchObject({ hud });
	expect(calls.at(-1)?.at(-1)).toContain('"previous":"v1"');
	disconnected = true;
	const offline = await refresh();
	expect(offline).toMatchObject({ hud: { ...hud, now: "offline · last known state" }, socket: null });
	expect(await view.ask(offline, { action: "model" })).toMatchObject({ ok: false });
	disconnected = false;
	expect(await refresh()).toMatchObject({ hud, socket: "tui-09" });
	spaces = [{ paneId: "t8", runner: "old", jobId: "old", handoffId: "old", remoteDir: "/previous", openedAt: now - 1000 }];
	expect(await make().settle()).toMatchObject({ hud, via: "worker-09" });
	spaces = [];
	hud = { ...hud, sessionId: "other" };
	expect(await make().settle()).not.toHaveProperty("hud");
	hud = { ...hud, sessionId: "s9", sessionFile: file + ".other" };
	expect(await make().settle()).not.toHaveProperty("hud");
	statuses[0]!.runner.name = live.argv[2] = "-other";
	const before = calls.length;
	await make().settle();
	expect(calls).toHaveLength(before);
});

test("the shipped probe only switches the single matching live TUI and closes its client even on refusal", async () => {
	const script = runInNewContext(`${panelSource("omo-session/main.js")}\nrunnerProbe`, { View: class {} }) as string;
	const file = "/home/user/.omo/agent/sessions/project/log.jsonl";
	const calls: string[] = [];
	let path = file, duplicate = false;
	class RpcClient {
		async start() {}
		async stop() { calls.push("disconnect"); }
		async listSessions() { return [{ sessionId: "s9", sessionPath: file }]; }
		async getState() { return { sessionId: "s9", sessionFile: path }; }
		async setModel(provider: string, model: string) { calls.push(`${provider}/${model}`); }
		async setThinkingLevel(level: string) { calls.push(level); }
	}
	const run = async (socket: string, action: object) => {
		calls.length = 0;
		const endpoint = { endpoint_kind: "tui", dir: "/registry", socket: "current" };
		const sdk = { RpcClient, listHostEndpoints: async () => duplicate ? [endpoint, { ...endpoint, socket: "second" }] : [endpoint] };
		const output: string[] = [];
		await runInNewContext(`(async () => {${script.replaceAll("await import(", "await load(")}\n})()`, {
			require: (name: string) => name === "node:os" ? { homedir: () => "/home/user" } : name === "node:path" ? { join: posix.join } : { realpathSync: (s: string) => s },
			load: async () => sdk, process: { argv: ["bun", JSON.stringify({ id: "s9", file, socket, action })] },
			console: { log: (s: string) => output.push(s) }, setTimeout, clearTimeout,
		});
		return output;
	};
	const model = { action: "model", provider: "cpa", model: "astra" };
	expect(await run("current", model)).toEqual(['{"ok":true}']);
	expect(calls).toEqual(["cpa/astra", "disconnect"]);
	expect(await run("current", { action: "thinking", level: "high" })).toEqual(['{"ok":true}']);
	expect(calls).toEqual(["high", "disconnect"]);
	expect(await run("stale", model)).toEqual(["null"]);
	expect(calls).toEqual(["disconnect"]);
	path = `${file}.other`;
	expect(await run("current", model)).toEqual(["null"]);
	expect(calls).toEqual(["disconnect"]);
	path = file;
	duplicate = true;
	expect(await run("current", model)).toEqual(["null"]);
	expect(calls).toEqual(["disconnect", "disconnect"]);
});

test.each(PANELS.slice(0, 3))("%s resolves a direct SSH OmO by host and exact transcript, without a space mapping", async (file, name) => {
	const path = "/home/user/session one.jsonl";
	const live = { app: "omo", argv: ["ssh", "-tt", "-o", "BatchMode=yes", "worker-08", `cd /work && exec omo --session '${path}' --model x`] };
	const session = { id: "correct", file: path, live: true, cwd: "/work", title: "Correct", last: "OK", lastAt: now };
	const statuses = ["worker-09", "worker-08"].map(host => ({
		runner: { name: host }, checkedAt: now, up: true, sessions: [
			{ ...session, id: "wrong", file: `${path}.other` }, { ...session, id: host === "worker-08" ? "correct" : "wrong" },
		],
	}));
	const exec: Exec = async (cmd, args, { on }) => {
		if (cmd !== "cat" || on !== "launcher") throw Error("wrong machine");
		const data = args[0]?.endsWith("/runner/status.json") ? { statuses } : null;
		return { code: data ? 0 : 1, stdout: JSON.stringify(data), stderr: "" };
	};
	const select = () => panel(file, name, { tab: "r", terminal: "launcher/t8" }, readFixture, exec, live).settle();
	expect(await select()).toMatchObject({
		job: { runner: "worker-08", jobId: "correct", title: "Correct", state: "running" },
		report: { ssh: true, status: "working", message: "Running checks" },
	});
	live.argv[5] = "exec omo --session '/home/user/session one.jsonl.bak'";
	expect(await select()).not.toMatchObject({ job: { jobId: "correct" } });
});

test("Windows OmO without a dashboard still shows a live report, not an unrelated tab", async () => {
	const found = await panel("omo-session/main.js", "OmoSession", { tab: "r", terminal: "desktop/t1" }, readFixture, noExec, { app: "omo", argv: ["omo.exe"] }).settle();
	expect(found).toMatchObject({ report: { status: "working", message: "Running checks" } });
});

test.each(PANELS.slice(0, 3))("%s does not promote plain SSH into an OmO session", async (file, name) => {
	const found = await panel(file, name, { tab: "r", terminal: "launcher/t8" }, readFixture, noExec, { app: "ssh", argv: ["ssh", "-tt", "worker"] }).settle();
	expect(found).toBeNull();
});

test.each(PANELS)("%s shows the owning session on its subagent's monitor tab", async (file, name) => {
	expect((await panel(file, name, { tab: "monitor", terminal: "t9" }).settle())?.id).toBe("owner");
});

test.each(PANELS)("%s shows no session on a tab no session opened, and its own session first", async (file, name) => {
	expect(await panel(file, name, { tab: "plain", terminal: "sh" }).settle()).toBeNull();
	expect((await panel(file, name, { tab: "b", terminal: "other" }).settle())?.id).toBe("other");
});

// Herdr can drop a host read (a mod reload strands it): that file must be read again, not wait on it forever.
test.each(PANELS)("%s reads a file again when an earlier read never answered", async (file, name) => {
	let dropped = false;
	const read = (path: string): Promise<string> => {
		if (!dropped && path.endsWith("/other.json")) { dropped = true; return new Promise<string>(() => {}); }
		return readFixture(path);
	};
	const { view, cx, pending, settle } = panel(file, name, { tab: "b", terminal: "other" }, read);
	try {
		view.pick(cx);
		expect(dropped).toBe(true);
		pending.length = 0;
		clock = now + 30_000;
		expect((await settle())?.id).toBe("other");
	} finally {
		clock = now;
	}
});

// `omo-mods runner` on bob-mini opened terminal t7 running OmO on omo-runner-02, which publishes as handoff-h7.
test("omo-session shows a runner session through the launching machine's runner records, over ssh", async () => {
	const bob = new Map<string, string>([
		[".omo/agent/omo-mods/runner/spaces.json", JSON.stringify([{ runner: "omo-runner-02", paneId: "t7", handoffId: "h7", remoteDir: "/src", workspaceId: "w", openedAt: 1 }, { runner: "omo-runner-02", paneId: "t8", remoteDir: "/src", workspaceId: "w", openedAt: 2 }])],
		[".omo/agent/omo-mods/config-omo-runner.json", JSON.stringify({ runners: [{ name: "omo-runner-02", host: "omo-runner-02", ip: "10.10.0.183", user: "doldori" }] })],
	]);
	const runner = new Map<string, string>([[".omo/agent/omo-mods/dashboard/hud/handoff-h7.json", JSON.stringify({ sessionId: "remote", statuses: {}, updatedAt: now })]]);
	const calls: string[] = [];
	const exec: Exec = async (command, args, { on }) => {
		calls.push([on, command, ...args].join(" "));
		if (on !== "bob-mini") return { code: 1, stdout: "", stderr: "" };
		if (command === "cat") return bob.has(args[0] ?? "") ? { code: 0, stdout: bob.get(args[0] ?? "") ?? "", stderr: "" } : { code: 1, stdout: "", stderr: "" };
		const remote = /^'cat' '(.+)'$/.exec(args.at(-1) ?? "")?.[1] ?? "";
		return command === "ssh" && args.includes("omo-runner-02") && runner.has(remote) ? { code: 0, stdout: runner.get(remote) ?? "", stderr: "" } : { code: 1, stdout: "", stderr: "" };
	};
	const found = await panel("omo-session/main.js", "OmoSession", { tab: "r", terminal: "bob-mini/t7" }, readFixture, exec).settle() as { id?: string; on?: string; via?: string } | null;
	expect(found).toMatchObject({ id: "handoff-h7", on: "bob-mini", via: "omo-runner-02", runnerName: "omo-runner-02" });
	expect(calls.some((call) => call.startsWith("bob-mini ssh -o BatchMode=yes"))).toBe(true);
	// A runner terminal without a handoff record (older launches) has nothing to find.
	expect(await panel("omo-session/main.js", "OmoSession", { tab: "r", terminal: "bob-mini/t8" }, readFixture, exec).settle()).toBeNull();
});

test("a cold panel finds the last saved transcript, never a switched-away one or a replacement process's quit", async () => {
	const dir = mkdtempSync(join(tmpdir(), "herdr-reopen-"));
	try {
		const file = join(dir, "한 글.jsonl");
		const pointer = join(dir, "dashboard", "resume", "t7.json");
		const owner = { pid: 101, sessionId: "work", cwd: dir, sessionFile: file, updatedAt: now };
		const env = { HC_TERMINAL_ID: "t7", HERDR_APP_SPACE: "sp", HERDR_APP_TAB: "r" };
		writeFileSync(file, '{"type":"session","id":"work"}\n');
		dashboard.writeOwner(dir, "t7", owner, env);
		const view = panel("omo-session/main.js", "OmoSession", { tab: "r", terminal: "t7", space: "sp" }, async path => readFileSync(join(dir, path.slice(root.length)), "utf8"));
		expect(await view.settle()).toMatchObject({ resume: { sessionFile: file, sessionId: "work", updatedAt: now } });
		dashboard.clearResume(dir, "t7", 100);
		expect(JSON.parse(readFileSync(pointer, "utf8")).sessionId).toBe("work");
		dashboard.writeOwner(dir, "t7", { ...owner, sessionId: "next", sessionFile: join(dir, "missing.jsonl") }, env);
		expect(() => readFileSync(pointer)).toThrow();
		dashboard.writeOwner(dir, "t7", { ...owner, pid: 102 }, env);
		dashboard.clearResume(dir, "t7", 102);
		expect(() => readFileSync(pointer)).toThrow();
	} finally { rmSync(dir, { recursive: true, force: true }); }
});

test.each(["t7", "bob-mini/t7"])("isolated runner %s reads its launcher's job, without an extension, even after collection", async terminal => {
	const dir = mkdtempSync(join(tmpdir(), "herdr-iso-"));
	const id = "12345678-1234-1234-1234-123456789abc";
	const cwd = `/home/worker/.omo-jobs/${id}/work/example`;
	const space = { runner: "r1", paneId: terminal, workspaceId: "sp", handoffId: id, jobId: id, remoteDir: cwd, openedAt: now - 1000 };
	const read = async (path: string) => readFileSync(join(dir, path.replace(/^(\/data|\.omo\/agent\/omo-mods)\//, "")), "utf8");
	const calls: string[] = [];
	const exec: Exec = async (command, args, { on }) => {
		calls.push(`${on}:${command}`);
		const stdout = await read(args[0]!).catch(() => "");
		return { code: stdout ? 0 : 1, stdout, stderr: "" };
	};
	const pick = (workspace = "sp") => panel("omo-session/main.js", "OmoSession", { tab: "r", terminal, space: workspace }, read, exec).settle();
	try {
		recordSpace(spacesPath(dir), space);
		expect(await pick()).toMatchObject({ id: `handoff-${id}`, job: { state: "starting" } });
		expect(await pick("unrelated")).toBeNull();
		writeStatusCache(dir, [{ runner: { name: "r1" }, checkedAt: now, up: true,
			sessions: [{ id, title: "Fix checkout", last: "Testing", lastAt: now, live: true, cwd, file: "s.jsonl",
				todo: { done: 1, total: 3, current: "Ship" }, logTail: "private logs".repeat(100_000) }],
			handoffs: [{ id, cwd, state: "running", alive: true, updatedAt: now }],
		}], now);
		expect(await pick()).toMatchObject({ job: { state: "running", title: "Fix checkout", todo: { current: "Ship" } } });
		expect((await read("/data/runner/panel.json")).length).toBeLessThan(2048);
		writeStatusCache(dir, [{ runner: { name: "r1" }, checkedAt: now, up: false, sessions: [] }], now);
		expect(await pick()).toMatchObject({ job: { state: "offline" } });
		const result = join(dir, "runner", "jobs", id, "result");
		mkdirSync(result, { recursive: true });
		writeFileSync(join(result, "handoff.json"), JSON.stringify({ id, cwd, state: "ended", exitCode: 7, updatedAt: now }));
		expect(await pick()).toMatchObject({ job: { state: "failed", exitCode: 7 } });
		expect(calls.every(c => c === "bob-mini:cat")).toBe(true);
		expect(calls.length > 0).toBe(terminal.includes("/"));
	} finally { rmSync(dir, { recursive: true, force: true }); }
});

// Requests to a session on another machine go to that machine's own data folder, named relative to its home.
test.each([...PANELS.map(([file]) => file), "omo-agent-view/main.js"])("%s sends another machine's requests to its home-relative data folder", (file) => {
	const source = panelSource(file);
	const relData = runInNewContext(`${source}\nrelData`, { View: class {} }) as (path: string) => string;
	expect(relData("/Users/me/.omo/agent/omo-mods")).toBe(".omo/agent/omo-mods");
	expect(relData("/Users/me/.omo/agent/omo-mods/dashboard")).toBe(".omo/agent/omo-mods/dashboard");
	expect(relData("/Users/me/.omo/agent/omo-mods-old")).toBe("/Users/me/.omo/agent/omo-mods-old");
});

test.each(PANELS)("%s keeps the new data folder's files when a read from the old folder answers late", async (file, name) => {
	const answers: ((text: string) => void)[] = [];
	const read = (path: string): Promise<string> => path.startsWith("/old/")
		? new Promise<string>((resolve) => { answers.push(resolve); })
		: readFixture(path);
	const { view, cx, pending } = panel(file, name, { tab: "b", terminal: "other" }, read);
	view.dir = "/old";
	view.pick(cx);
	const oldReads = pending.splice(0);
	view.dir = root; view.cache.clear(); view.loading.clear();
	view.pick(cx);
	await Promise.all(pending.splice(0));
	expect(answers.length).toBeGreaterThan(0);
	for (const answer of answers) answer(JSON.stringify({ sessionId: "old", statuses: {}, updatedAt: now }));
	await Promise.all(oldReads);
	const sessions = [...view.cache].filter(([key]) => String(key).includes("/other.json")).map(([, value]) => value?.sessionId);
	expect(sessions.length).toBeGreaterThan(0);
	expect(sessions.every((id) => id === "other")).toBe(true);
});
