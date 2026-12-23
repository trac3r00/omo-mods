import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, writeRunnerConfig } from "../src/modules/runner/config.ts";
import { HandoffWatch, handoffRows, ownHandoff, writeStatusCache } from "../src/modules/runner/handoffs.ts";
import type { SpaceRecord } from "../src/modules/runner/launch.ts";
import type { RemoteSession, RunnerStatus } from "../src/modules/runner/remote.ts";
import { rosterRunners } from "../src/modules/dashboard/roster.ts";
import { applyRunnerRequest, canPullRunner, parseRunnerRequest } from "../src/modules/dashboard/runner-requests.ts";
import { handlePanelRequest, PanelRequests } from "../src/modules/dashboard/requests.ts";
import { readJson } from "../src/shared/data.ts";
import { posixShell } from "../src/shared/shell.ts";
import { parseProbe, PROBE_SCRIPT } from "../src/modules/runner/remote.ts";
import { openSpace, trackedRemoteCommand } from "../src/modules/runner/launch.ts";
import * as fs from "node:fs";
import { posixTest, typedCommand } from "./platform.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
posixTest("OmO on a runner finds the handoff its launcher shell recorded, up its process tree", async () => {
	const home = mkdtempSync(join(tmpdir(), "runner-home-"));
	roots.push(home);
	const dir = join(home, ".omo", "agent", "runner-handoffs");
	const probe = `${JSON.stringify(process.execPath)} -e ${JSON.stringify(`import { ownHandoff } from ${JSON.stringify(join(import.meta.dir, "..", "src", "modules", "runner", "handoffs.ts"))}; console.log(ownHandoff(${JSON.stringify(dir)}) ?? "none")`)}`;
	const child = Bun.spawn(["sh", "-c", trackedRemoteCommand(probe, "h-1", "/work")], { env: { ...process.env, HOME: home }, stdout: "pipe", stderr: "pipe" });
	const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
	expect({ out: out.trim(), code }).toEqual({ out: "h-1", code: 0 });
	// Outside a handoff (and for one that ended) there is none.
	expect(ownHandoff(dir)).toBeUndefined();
	expect(JSON.parse(readFileSync(join(dir, "h-1.json"), "utf8")).state).toBe("ended");
	expect(ownHandoff(join(home, "missing"))).toBeUndefined();
});

test("a handoff is matched only through the running record of an ancestor", () => {
	const dir = mkdtempSync(join(tmpdir(), "runner-handoffs-"));
	roots.push(dir);
	writeFileSync(join(dir, "a.json"), JSON.stringify({ id: "a", state: "running", pid: 40 }));
	writeFileSync(join(dir, "b.json"), JSON.stringify({ id: "b", state: "ended", pid: 30 }));
	writeFileSync(join(dir, "c.json"), JSON.stringify({ id: "c", state: "running", pid: 99 }));
	const parents = new Map([[10, 20], [20, 30], [30, 40], [40, 1]]);
	const parentOf = (pid: number): number => parents.get(pid) ?? 0;
	expect(ownHandoff(dir, 10, parentOf)).toBe("a");
	expect(ownHandoff(dir, 30, parentOf)).toBe("a");
	expect(ownHandoff(dir, 50, parentOf)).toBeUndefined();
});

function fixture() {
	const dataDir = mkdtempSync(join(tmpdir(), "dashboard-runners-"));
	roots.push(dataDir);
	writeRunnerConfig(join(dataDir, "config-omo-runner.json"), { ...DEFAULT_CONFIG, runners: [{ name: "r" }, { name: "empty" }] });
	const session: RemoteSession = { id: "s", title: "Remote work", cwd: "/home/worker/src/repo", file: "/home/worker/.omo/agent/sessions/repo/s.jsonl", live: true, last: "", lastAt: 100 };
	const status: RunnerStatus = { runner: { name: "r" }, up: true, sessions: [session], checkedAt: 100 };
	const space: SpaceRecord = { runner: "r", remoteDir: "~/src/repo", paneId: "terminal", workspaceId: "workspace", openedAt: 50 };
	mkdirSync(join(dataDir, "runner"), { recursive: true });
	writeFileSync(join(dataDir, "runner", "spaces.json"), JSON.stringify([space]));
	writeStatusCache(dataDir, [status], 100);
	return { dataDir, session, status, space };
}

test("runner snapshots identify sessions, match home-relative handoffs, and publish verified terminals", () => {
	const f = fixture();
	const idle = { ...f.session, id: "idle", live: false };
	const rows = handoffRows([f.space, { ...f.space, sessionId: "idle", paneId: "gone", openedAt: 49 }], [{ ...f.status, sessions: [f.session, idle] }], 100, [{ pane_id: "terminal" }]);
	expect(rosterRunners(rows)).toEqual([
		{ id: "r:s", host: "r", name: "Remote work", state: "running", live: true, updatedAt: 100, lastHeartbeatAt: 100, sessionId: "s", cwd: "/home/worker/src/repo", terminal: "terminal", canResume: false },
		{ id: "r:idle", host: "r", name: "Remote work", state: "idle", live: false, updatedAt: 100, lastHeartbeatAt: 100, sessionId: "idle", cwd: "/home/worker/src/repo", canResume: true },
	]);
	expect(canPullRunner(f.dataDir, "r:s", "/local/repo")).toBe(true);
	expect(canPullRunner(f.dataDir, "r:s", "/local/other")).toBe(false);
	expect(canPullRunner(f.dataDir, "r:missing", "/local/repo")).toBe(false);
});

test("dashboard probes all configured hosts without handoffs and reuses cache for sixty seconds", async () => {
	const f = fixture();
	writeFileSync(join(f.dataDir, "runner", "spaces.json"), "[]");
	const asked: string[][] = [];
	const ready = Promise.withResolvers<RunnerStatus[]>();
	const watch = new HandoffWatch(f.dataDir, async (names) => { asked.push([...names]); return ready.promise; }, true, async () => []);
	watch.rows(60_100);
	watch.rows(60_100);
	expect(asked).toEqual([["r", "empty"]]);
	ready.resolve([f.status, { runner: { name: "empty" }, up: false, error: "ssh unavailable", sessions: [], checkedAt: 60_100 }]);
	await watch.settled();
	expect(watch.hosts()).toEqual([
		{ host: "r", reachable: true, sessions: 1 },
		{ host: "empty", reachable: false, detail: "ssh unavailable", sessions: 0 },
	]);
	watch.rows(120_099);
	expect(asked).toHaveLength(1);
	watch.rows(120_100);
	await watch.settled();
	expect(asked).toHaveLength(2);
});

test("runner open focuses its recorded live view and message submits exactly once", async () => {
	const f = fixture();
	let focused = "";
	const submitted: string[] = [];
	const run = async (args: string[]) => {
		if (args[0] === "pane" && args[1] === "list") return JSON.stringify({ result: { panes: [{ pane_id: "terminal" }] } });
		if (args[0] === "workspace" && args[1] === "focus") { focused = args[2] ?? ""; return "{}"; }
		if (args[0] === "pane" && args[1] === "wait-output") return "{}";
		if (args[0] === "pane" && args[1] === "run") { submitted.push(typedCommand(args[3] ?? "")); return "{}"; }
		throw new Error(`Unexpected Herdr action: ${args.join(" ")}`);
	};
	const deps = { dataDir: f.dataDir, cwd: "/local/repo", run };
	await applyRunnerRequest(parseRunnerRequest({ id: "r:s", op: "open" }), deps);
	await applyRunnerRequest(parseRunnerRequest({ id: "r:s", op: "message", text: "Continue the task" }), deps);
	expect(focused).toBe("workspace");
	expect(submitted).toEqual(["Continue the task"]);
});

test("runner resume opens an unattached idle session with the existing runner attach operation", async () => {
	const f = fixture();
	writeStatusCache(f.dataDir, [{ ...f.status, sessions: [{ ...f.session, live: false }] }], 100);
	let attached = "";
	const run = async (args: string[]) => {
		if (args[1] === "list") return JSON.stringify({ result: { panes: [] } });
		if (args[0] === "workspace" && args[1] === "create") return JSON.stringify({ result: { root_pane: { pane_id: "new", workspace_id: "new-space" } } });
		if (args[0] === "pane" && args[1] === "run") { attached = typedCommand(args[3] ?? ""); return "{}"; }
		throw new Error(`Unexpected Herdr action: ${args.join(" ")}`);
	};
	await applyRunnerRequest(parseRunnerRequest({ id: "r:s", op: "resume" }), { dataDir: f.dataDir, cwd: "/local/repo", run });
	expect(attached).toContain("--session");
	expect(attached).toContain("'/home/worker/src/repo'");
	expect(readJson<SpaceRecord[]>(join(f.dataDir, "runner", "spaces.json"), []).at(-1)).toMatchObject({ sessionId: "s", paneId: "new" });
});

test("runner pull preserves existing command errors and rejects unknown local counterparts", async () => {
	const f = fixture();
	await expect(applyRunnerRequest(parseRunnerRequest({ id: "r:s", op: "pull" }), {
		dataDir: f.dataDir, cwd: "/local/repo", exec: async () => ({ code: 1, stdout: "", stderr: "remote transfer failed" }),
	})).rejects.toThrow("remote transfer failed");
	await expect(applyRunnerRequest(parseRunnerRequest({ id: "r:s", op: "pull" }), { dataDir: f.dataDir, cwd: "/other/local" })).rejects.toThrow("known local repository");
});

test.each([
	{ id: "../r:s", op: "open" }, { id: "r:s", op: "delete" },
	{ id: "r:s", op: "message", text: " " }, { id: "r:s", op: "message", text: "a".repeat(20001) },
])("runner boundary rejects malformed input %#", (raw) => {
	expect(() => parseRunnerRequest(raw)).toThrow();
});

test("runner operations report unavailable sessions, hosts, views and unsupported stop", async () => {
	const f = fixture();
	const deps = { dataDir: f.dataDir, cwd: "/local/repo", run: async () => JSON.stringify({ result: { panes: [] } }) };
	await expect(applyRunnerRequest(parseRunnerRequest({ id: "r:s", op: "stop" }), deps)).rejects.toThrow("unsupported");
	await expect(applyRunnerRequest(parseRunnerRequest({ id: "r:missing", op: "open" }), deps)).rejects.toThrow("not available");
	await expect(applyRunnerRequest(parseRunnerRequest({ id: "r:s", op: "resume" }), deps)).rejects.toThrow("already running");
	await expect(applyRunnerRequest(parseRunnerRequest({ id: "r:s", op: "message", text: "Hi" }), deps)).rejects.toThrow("no attached Herdr view");
	writeStatusCache(f.dataDir, [{ ...f.status, up: false }], 100);
	await expect(applyRunnerRequest(parseRunnerRequest({ id: "r:s", op: "open" }), deps)).rejects.toThrow("unreachable");
});

test("panel runner dispatch preserves unique receipt ids and returns operation failures", async () => {
	const f = fixture();
	const channel = new PanelRequests(f.dataDir, "owner", (raw) => handlePanelRequest(raw, {
		setModel: async () => false, setThinkingLevel: () => {},
	}, { modelRegistry: { getAvailable: () => [] }, ui: { pasteToEditor() {}, getEditorText: () => "", setEditorText() {} } }, {
		mcp: async () => async () => {}, agent: async () => {}, automation: async () => {},
		runner: (request) => applyRunnerRequest(request, { dataDir: f.dataDir, cwd: "/local/repo" }),
	}), { watch: () => ({ close() {}, on() {} }), interval: () => () => {}, now: () => 100 });
	try {
		await channel.drain();
		writeFileSync(join(channel.dir, "unique.json"), JSON.stringify({ id: "unique", action: "runner", runnerId: "r:s", op: "stop" }));
		await channel.drain();
		const { recent, ...latest } = readJson<Record<string, unknown>>(join(f.dataDir, "dashboard/requests/owner.result.json"), {});
		expect(latest).toEqual({
			id: "unique", ok: false, error: "Runner stop is unsupported: the runner module exposes no stop operation", at: 100,
		});
		expect(recent).toEqual([latest]);
	} finally { await channel.stop(); }
});

test.each([
	[{ up: false, error: "ssh refused" }, {}, "failed", "ssh refused"],
	[{}, { error: "provider error" }, "failed", "provider error"],
	[{}, { exitCode: 7 }, "failed", "Runner exited with code 7"],
	[{ checkedAt: 1 }, {}, "stalled", "Runner heartbeat is stale"],
] as const)("runner failures reflect remote and heartbeat evidence %#", (host, session, state, error) => {
	const f = fixture();
	const rows = handoffRows([f.space], [{ ...f.status, checkedAt: 200_000, ...host, sessions: [{ ...f.session, ...session }] }], 200_000);
	expect(rosterRunners(rows)[0]).toMatchObject({ state, failed: true, error: expect.stringContaining(error) });
});

test("quiet transcripts are healthy when host probes keep answering, while handoff exits and vanished processes fail", () => {
	const f = fixture();
	const rows = handoffRows([{ ...f.space, handoffId: "h" }], [{ ...f.status, checkedAt: 200_000,
		handoffs: [{ id: "h", cwd: f.session.cwd, state: "ended", alive: false, exitCode: 9, updatedAt: 150_000 }] }], 200_000);
	expect(rosterRunners(rows)[0]).toMatchObject({ state: "failed", error: "Runner exited with code 9", live: false, lastHeartbeatAt: 200_000 });
	const disappeared = handoffRows([{ ...f.space, handoffId: "h" }], [{ ...f.status, checkedAt: 200_000,
		handoffs: [{ id: "h", cwd: f.session.cwd, state: "running", alive: false, updatedAt: 150_000 }] }], 200_000);
	expect(disappeared[0]).toMatchObject({ failed: true, error: "Runner process disappeared without an exit status" });
	expect(rosterRunners(handoffRows([f.space], [{ ...f.status, checkedAt: 200_000 }], 200_000))[0]).toMatchObject({ state: "running" });
});

test("a failed probe keeps session identity but replaces false healthy liveness", async () => {
	const f = fixture();
	const watch = new HandoffWatch(f.dataDir, async () => { throw new Error("probe failed"); }, true, async () => []);
	watch.rows(60_100);
	await watch.settled();
	expect(rosterRunners(watch.rows(60_101))[0]).toMatchObject({ id: "r:s", state: "failed", failed: true, error: "probe failed" });
});

test("runner transcript parser reports assistant failure and a bounded real log tail", () => {
	const f = fixture();
	const path = join(f.dataDir, "remote.jsonl");
	writeFileSync(path, [
		{ type: "session", id: "s", cwd: "/repo" },
		{ type: "message", timestamp: 100, message: { role: "assistant", stopReason: "error", errorMessage: "request failed",
			content: [{ type: "text", text: Array.from({ length: 45 }, (_, i) => `line ${i}`).join("\n") }] } },
	].map((row) => JSON.stringify(row)).join("\n"));
	const body = PROBE_SCRIPT.slice(PROBE_SCRIPT.indexOf("const parse = "), PROBE_SCRIPT.indexOf("const sessions = [];"));
	const parse: (file: string) => { error?: string; logTail?: string } = new Function("fs", `${body}\nreturn parse;`)(fs);
	const parsed = parse(path);
	expect(parsed.error).toBe("request failed");
	expect(parsed.logTail?.split("\n")).toEqual(Array.from({ length: 40 }, (_, i) => `line ${i + 5}`));
	expect(parseProbe(JSON.stringify({ sessions: [{ ...f.session, error: parsed.error, logTail: parsed.logTail, exitCode: 2 }] })).sessions[0])
		.toMatchObject({ error: "request failed", exitCode: 2, logTail: parsed.logTail });
});

test("log refresh updates the cache and retry starts the same remote session rather than focusing its dead pane", async () => {
	const f = fixture();
	let launched = "";
	let creates = 0;
	const run = async (args: string[]) => {
		if (args[1] === "list") return JSON.stringify({ result: { panes: [{ pane_id: "terminal" }] } });
		if (args[0] === "workspace" && args[1] === "create") { creates++; return JSON.stringify({ result: { root_pane: { pane_id: "retry", workspace_id: "retry-space" } } }); }
		if (args[0] === "pane" && args[1] === "run") { launched = typedCommand(args[3] ?? ""); return "{}"; }
		throw new Error(`Unexpected Herdr action ${args.join(" ")}`);
	};
	const exec = async () => ({ code: 0, stdout: JSON.stringify({ sessions: [{ ...f.session, live: false, logTail: "failure detail" }] }), stderr: "" });
	const deps = { dataDir: f.dataDir, cwd: "/local/repo", run, exec, now: () => 200 };
	await applyRunnerRequest(parseRunnerRequest({ id: "r:s", op: "log" }), deps);
	expect(readJson<{ statuses: RunnerStatus[] }>(join(f.dataDir, "runner/status.json"), { statuses: [] }).statuses[0]?.sessions[0]?.logTail).toBe("failure detail");
	await applyRunnerRequest(parseRunnerRequest({ id: "r:s", op: "retry" }), deps);
	expect(creates).toBe(1);
	expect(launched).toContain("--session");
	expect(launched).toContain("s");
	expect(readJson<SpaceRecord[]>(join(f.dataDir, "runner/spaces.json"), []).at(-1)).toMatchObject({ sessionId: "s", paneId: "retry" });
	expect(() => trackedRemoteCommand("exit 1", "../bad", "/repo")).toThrow("Invalid");
});

test.each([0, 7])("runner launch wrapper atomically records the real process exit %i", async (code) => {
	const f = fixture();
	const child = Bun.spawn([posixShell("sh"), "-c", trackedRemoteCommand(`exit ${code}`, "fixture", "/repo", "s")], {
		env: { ...process.env, HOME: f.dataDir }, stdout: "ignore", stderr: "pipe",
	});
	try {
		expect(await child.exited).toBe(code);
		const dir = join(f.dataDir, ".omo/agent/runner-handoffs");
		expect(JSON.parse(readFileSync(join(dir, "fixture.json"), "utf8"))).toMatchObject({ id: "fixture", cwd: "/repo", sessionId: "s", state: "ended", exitCode: code });
		expect(readdirSync(dir)).toEqual(["fixture.json"]);
	} finally {
		if (child.exitCode === null) { child.kill(); await child.exited; }
	}
});

posixTest("runner launch scopes umask 077 so new handoff and RPC directories stay private from a permissive shell", async () => {
	const home = mkdtempSync(join(tmpdir(), "runner-mask-"));
	roots.push(home);
	const agent = join(home, ".omo", "agent");
	mkdirSync(agent, { recursive: true });
	chmodSync(agent, 0o775);
	const child = Bun.spawn(["sh", "-c", `umask 002; ${trackedRemoteCommand('mkdir -p "$HOME/.omo/agent/rpc"', "mask", "/repo")}`], {
		env: { ...process.env, HOME: home }, stdout: "ignore", stderr: "pipe",
	});
	try {
		expect(await child.exited).toBe(0);
		expect(statSync(join(agent, "runner-handoffs")).mode & 0o777).toBe(0o700);
		expect(statSync(join(agent, "rpc")).mode & 0o777).toBe(0o700);
		expect(statSync(agent).mode & 0o777).toBe(0o775);
		expect(JSON.parse(readFileSync(join(agent, "runner-handoffs", "mask.json"), "utf8"))).toMatchObject({ id: "mask", state: "ended", exitCode: 0 });
	} finally {
		if (child.exitCode === null) { child.kill(); await child.exited; }
	}
});

test("untracked runner spaces scope umask 077 to the remote shell command", async () => {
	let launched = "";
	const run = async (args: string[]) => {
		if (args[0] === "workspace" && args[1] === "create") return JSON.stringify({ result: { root_pane: { pane_id: "new", workspace_id: "space" } } });
		if (args[0] === "pane" && args[1] === "run") { launched = typedCommand(args[3] ?? ""); return "{}"; }
		throw new Error(`Unexpected Herdr action ${args.join(" ")}`);
	};
	await openSpace({ runner: { name: "r" }, cwd: "/repo", label: "r: repo", remote: "cd /repo && exec omo --session s", run });
	expect(launched).toContain("umask 077; cd /repo && exec omo --session s");
});
