import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { herdrCoreReporter } from "../src/herdr-omo-reporter.ts";
import { blockKind, CoreReporter } from "../src/modules/herdr/core-reporter.ts";
import { RemotePaneArranger } from "../src/modules/herdr/arranger.ts";
import { classifySample, clientSockets, FreezeDetector, keepsWindowOpen, parseNetstat, recoverClient, stuckHelpers } from "../src/modules/herdr/freeze.ts";
import { HerdrReporter, herdrAgrees, selectReport } from "../src/modules/herdr/reporter.ts";
import { readHerdrConfig, takeLease, writeHerdrConfig } from "../src/modules/herdr/runtime.ts";
import { appWindowReady, coreRunner, hcCallTimeoutMs, hcEnv, herdrHost, osc7501, parseAppLs, parseCoreTerminal, parseTabNode, shareWeights, type CoreExec } from "../src/shared/herdr-core.ts";
import { chooseDirection, Herdr, shellLine, socketCall, splitRatio } from "../src/shared/herdr.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const said = (wire = "") => Buffer.from(/msg=([^:\u0007]*)/.exec(wire)?.[1] ?? "", "base64").toString();

test("host detection excludes RPC sessions and gives legacy panes precedence", () => {
	const argv = ["bun", "extension.ts"];
	for (const [env, host] of [
		[{}, undefined],
		[{ HC_TERMINAL_ID: "t8" }, "core"],
		[{ HERDR_ENV: "1", HERDR_PANE_ID: "p1", HC_TERMINAL_ID: "t8" }, "legacy"],
	] as const) {
		expect(herdrHost(env, argv)).toBe(host);
		expect(herdrHost(env, [...argv, "--mode", "rpc"])).toBeUndefined();
	}
	const env = { HC_TERMINAL_ID: "t8", HC_SCOPE: "scope" };
	expect(hcEnv(["send", "t9", " /reload"], env)).toEqual({ HC_SCOPE: "scope" });
	expect(hcEnv(["send", "t9", "message"], env)).toBe(env);
});

test("terminal documents preserve identifiers and split weights preserve sibling proportions", () => {
	const app = { spaces: [{ id: "sp1", name: "repo", tabs: [{ id: "tb1", terminals: [{ terminal: "t8", pane: "p8", status: "working", app: "pi" }] }] }] };
	expect(parseAppLs(JSON.stringify(app))[0]).toMatchObject({ terminal: "t8", pane: "p8", tabId: "tb1", spaceId: "sp1", status: "working" });
	expect(parseCoreTerminal({ address: "t8", state: "live", foreground: { pid: 12, argv: ["pi"] } })).toMatchObject({ address: "t8", foreground: { pid: 12 } });
	expect(parseCoreTerminal(null)).toBeUndefined();
	const tree = parseTabNode({ id: "row", type: "row", children: [
		{ id: "a", type: "block", size: { weight: 2 }, content: { terminal: "t1" } },
		{ id: "b", type: "block", content: { terminal: "t2" } },
		{ id: "c", type: "block", content: { terminal: "t3" } },
	] });
	const child = tree?.children[2];
	if (!tree || !child) throw new Error("Invalid split fixture");
	expect(shareWeights(tree, child, 0.5)).toEqual([{ id: "a", weight: 1.3333 }, { id: "b", weight: 0.6667 }, { id: "c", weight: 2 }]);
});

test("pane policies quote shell input and translate socket mutations distinctly from reads", () => {
	expect(chooseDirection({ width: 160, height: 40 })).toBe("right");
	expect(chooseDirection({ width: 60, height: 40 })).toBe("down");
	expect(splitRatio("down", "strip", { width: 100, height: 100 })).toBe(0.12);
	expect(shellLine(["echo", "a'b", "two words"], "linux")).toBe("echo 'a'\\''b' 'two words'");
	expect(socketCall(["pane", "run", "p1", "echo ok"])).toEqual({ method: "pane.send_input", params: { pane_id: "p1", text: "echo ok", keys: ["enter"] }, mutates: true });
	expect(socketCall(["pane", "get", "p1"])).toMatchObject({ method: "pane.get", mutates: false });
	expect(socketCall(["pane", "split", "--pane", "p1", "--direction", "right", "--ratio", "bad", "--no-focus"])).toBeUndefined();
});

test("remote splits translate owner labels without invoking the app", async () => {
	const calls: Array<{ program: string; args: readonly string[] }> = [];
	const run = coreRunner({ hasApp: () => false, exec: async (program, args) => {
		calls.push({ program, args });
		if (args[0] === "get") return JSON.stringify({ address: "t6", state: "live", labels: { "herdr.space": "sp9", "herdr.tab": "tb9" } });
		return JSON.stringify({ address: "t42", state: "live" });
	} });
	expect(JSON.parse(await run(["pane", "split", "--pane", "t6", "--direction", "down", "--ratio", "0.64"]))).toMatchObject({ result: { pane: { pane_id: "t42" } } });
	expect(calls.find(c => c.args[0] === "run")?.args.slice(0, -2)).toEqual([
		"run", "--bg", "--json", "--label", "herdr.space=sp9", "--label", "herdr.tab=tb9",
		"--label", "omo.split.from=t6", "--label", "omo.split.direction=down", "--label", "omo.split.ratio=0.64", "--label", "omo.owner=t6",
	]);
	await run(["pane", "close", "t42"]);
	expect(calls.at(-1)).toEqual({ program: "hc", args: ["kill", "t42"] });
	expect(calls.some(c => c.program === "app")).toBe(false);
});

test("wait-output converts units and refuses timeouts rather than claiming a started pane", async () => {
	const calls: Array<readonly string[]> = [];
	let reason = "output";
	const run = coreRunner({ exec: async (_program, args) => {
		calls.push(args);
		return JSON.stringify({ reason, terminal: "t9" });
	} });
	await run(["pane", "wait-output", "--match", "READY", "--timeout", "180000", "t9"]);
	expect(calls[0]).toEqual(["wait", "t9", "--output", "READY", "--timeout", "180", "--json"]);
	expect(hcCallTimeoutMs("hc", calls[0] ?? [])).toBe(195_000);
	reason = "timeout";
	await expect(run(["pane", "wait-output", "--match", "READY", "--timeout", "500", "t9"])).rejects.toThrow();
	expect(calls[1]?.[5]).toBe("1");
});

test("worktree creation rolls back only its own resources if the app refuses the space", async () => {
	const git: Array<readonly string[]> = [];
	const run = coreRunner({
		exec: async () => JSON.stringify({ error: "space-refused" }),
		git: async (_cwd, args) => { git.push(args); return ""; },
	});
	await expect(run(["worktree", "create", "--cwd", "/repo", "--branch", "omo/a", "--base", "abc", "--label", "a"])).rejects.toThrow();
	expect(git).toEqual([
		["worktree", "add", "-b", "omo/a", join("/repo-worktrees/a"), "abc"],
		["worktree", "remove", "--force", join("/repo-worktrees/a")], ["branch", "-D", "omo/a"],
	]);
});

test("agent input fallback is restricted to unregistered or unready agents", async () => {
	const calls: string[][] = [];
	let error = "agent_not_ready";
	const herdr = new Herdr(async args => {
		calls.push(args);
		if (args[0] === "agent") throw new Error(error);
		return "{}";
	}, "owner");
	await herdr.promptAgent("child", "/reload");
	expect(calls.slice(1)).toEqual([["pane", "send-text", "child", "/reload"], ["pane", "send-keys", "child", "enter"]]);
	error = "permission_denied";
	await expect(herdr.promptAgent("child", "go")).rejects.toThrow(error);
	expect(calls).toHaveLength(4);
});

test("OSC status sanitizes framing bytes, limits progress, and publishes changes once", () => {
	const wire = osc7501({ state: "blocked", kind: "question", progress: 150, msg: "a:b\nc\x1b" });
	expect(wire.startsWith("\x1b]7501;")).toBe(true);
	expect(wire.endsWith("\x07")).toBe(true);
	expect(wire).toContain("kind=question");
	expect(wire).toContain("progress=100");
	expect(wire.slice(8, -1)).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
	expect(osc7501({ state: "working", kind: "permission" })).not.toContain("kind=");
	const writes: string[] = [];
	const reporter = new CoreReporter(wire => writes.push(wire));
	reporter.publish();
	reporter.publish();
	reporter.setBlocked("question", true, "fixture");
	reporter.publish();
	expect(writes).toHaveLength(2);
	expect(writes.at(-1)).toContain("state=blocked");
	expect(blockKind("permission", "fixture")).toBe("permission");
	reporter.clear();
	expect(writes.at(-1)).toBe("\x1b]7501;state=clear\x07");
});

test("report state prioritizes blockers and includes detached wake sources", () => {
	const base = { turnActive: false, children: 0, monitors: 0, blocked: new Map<string, string | undefined>() };
	expect(selectReport(base).state).toBe("idle");
	expect(selectReport({ ...base, wakeSources: new Map([["senpi-codemode", 1]]) }).state).toBe("working");
	expect(selectReport({ ...base, children: 2, monitors: 1 }).state).toBe("working");
	expect(selectReport({ ...base, turnActive: true, blocked: new Map([["ask", "fixture"]]) })).toEqual({ state: "blocked", message: "fixture" });
	expect(herdrAgrees("idle", "done")).toBe(true);
	expect(herdrAgrees("working", "idle")).toBe(false);
});

function fakeOmo(ui: Record<string, unknown> = {}) {
	const handlers = new Map<string, Array<(event: unknown, ctx: unknown) => unknown>>();
	const bus = new Map<string, Array<(data: unknown) => void>>();
	const pi = {
		on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => void handlers.set(name, [...(handlers.get(name) ?? []), handler]),
		events: {
			on: (name: string, handler: (data: unknown) => void) => {
				bus.set(name, [...(bus.get(name) ?? []), handler]);
				return () => bus.set(name, (bus.get(name) ?? []).filter(h => h !== handler));
			},
			emit: (name: string, data: unknown) => { for (const h of bus.get(name) ?? []) h(data); },
		},
	};
	const cwd = mkdtempSync(join(tmpdir(), "omo-mods-herdr-core-"));
	dirs.push(cwd);
	const ctx = { mode: "tui", cwd, ui, isIdle: () => true, sessionManager: { getSessionId: () => "herdr-core-fixture-session" } };
	const fire = async (name: string, event: unknown = {}) => { for (const h of handlers.get(name) ?? []) await h(event, ctx); };
	return { pi: pi as unknown as Parameters<typeof herdrCoreReporter>[0], fire, emit: pi.events.emit };
}

test("a host dialog blocker left open by a replaced dialog clears on typed input, an ask-user question does not", async () => {
	const writes: string[] = [];
	const omo = fakeOmo();
	herdrCoreReporter(omo.pi, wire => writes.push(wire));
	await omo.fire("session_start", { reason: "startup" });
	try {
		omo.emit("herdr:blocked", { active: true, id: "dialog-1", label: "Pick one" });
		omo.emit("herdr:blocked", { active: true, id: "question-1", label: "Scope - which?", kind: "question" });
		await omo.fire("input", { type: "input", source: "interactive", text: "go" });
		expect(writes.at(-1)).toContain("state=blocked");
		expect(said(writes.at(-1))).toContain("Scope - which?");
		omo.emit("herdr:blocked", { active: false, id: "question-1" });
		expect(writes.at(-1)).toContain("state=idle");
		omo.emit("herdr:blocked", { active: true, id: "dialog-2", label: "Confirm" });
		await omo.fire("input", { type: "input", source: "rpc", text: "remote" });
		expect(writes.at(-1)).toContain("state=blocked");
		await omo.fire("input", { type: "input", source: "interactive", text: "go" });
		expect(writes.at(-1)).toContain("state=idle");
	} finally {
		await omo.fire("session_shutdown", { reason: "quit" });
	}
});

test("a goal waiting on its continuation timer reports working, and idle once the wait ends", async () => {
	const writes: string[] = [];
	const omo = fakeOmo();
	herdrCoreReporter(omo.pi, wire => writes.push(wire));
	await omo.fire("session_start", { reason: "startup" });
	try {
		expect(writes.at(-1)).toContain("state=idle");
		omo.emit("goal_continuation_timer_state", { armed: true, kind: "monitor", dueAtMs: 1 });
		expect(writes.at(-1)).toContain("state=working");
		expect(said(writes.at(-1))).toContain("keeping cache warm");
		omo.emit("goal_continuation_timer_state", { armed: false, kind: "monitor" });
		expect(writes.at(-1)).toContain("state=idle");
	} finally {
		await omo.fire("session_shutdown", { reason: "quit" });
	}
	const base = { turnActive: false, children: 1, monitors: 0, blocked: new Map<string, string | undefined>() };
	expect(selectReport({ ...base, goalWait: "providerRetry" })).toEqual({ state: "working", message: "goal paused: provider retry pending + 1 subagent running" });
});

test("the host's own program status cannot report idle over live background work", async () => {
	const writes: string[] = [];
	const setProgramStatus = (status: { state: string } | undefined) => void writes.push(`host:${status?.state ?? "clear"}`);
	const ui: { setProgramStatus?: typeof setProgramStatus } = { setProgramStatus };
	const omo = fakeOmo(ui);
	herdrCoreReporter(omo.pi, wire => writes.push(wire));
	await omo.fire("session_start", { reason: "startup" });
	try {
		omo.emit("wake_source_state", { source: "terminal-background-sessions", activeCount: 1 });
		ui.setProgramStatus?.({ state: "idle" });
		await omo.fire("agent_settled");
		expect(writes.at(-1)).toContain("state=working");
		expect(said(writes.at(-1))).toContain("1 background session");
		expect(writes.filter(w => w.startsWith("host:"))).toEqual([]);
	} finally {
		await omo.fire("session_shutdown", { reason: "quit" });
	}
	expect(ui.setProgramStatus).toBe(setProgramStatus);
});

test("reporter repairs detected labels and persistent disagreement, then releases authority", async () => {
	let now = 0;
	let detected = "pi";
	let status = "idle";
	const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
	const reporter = new HerdrReporter({ paneId: "p1", now: () => now, repairCooldownMs: 10_000, send: async (method, params) => {
		calls.push({ method, params });
		if (method === "agent.get") return { agent: { agent: detected, agent_status: status } };
		if (method === "pane.report_agent" && params.agent === detected) status = String(params.state);
		return {};
	} });
	await reporter.claim({ agent_session_id: "s1" });
	reporter.setTurn(true);
	await reporter.publish();
	await reporter.publish();
	expect(calls).toHaveLength(2);
	detected = "claude";
	status = "idle";
	expect(await reporter.verify()).toBe("relabelled");
	expect(status).toBe("working");
	status = "idle";
	expect(await reporter.verify()).toBe("ok");
	expect(await reporter.verify()).toBe("republished");
	status = "idle";
	expect(await reporter.verify()).toBe("ok");
	expect(await reporter.verify()).toBe("cooldown");
	now = 10_000;
	expect(await reporter.verify()).toBe("republished");
	await reporter.release();
	const count = calls.length;
	await reporter.publish(true);
	expect(calls).toHaveLength(count);
	expect(calls.at(-1)?.method).toBe("pane.release_agent");
});

test("leases reject live competitors but recover stale owners and persist policy", () => {
	const dir = mkdtempSync(join(tmpdir(), "ui-herdr-"));
	dirs.push(dir);
	const path = join(dir, "lease.json");
	const alive = new Set([100, 200]);
	const check = (pid: number) => alive.has(pid);
	expect(takeLease(path, 100, 0, 30_000, check)).toBe(true);
	expect(takeLease(path, 200, 10_000, 30_000, check)).toBe(false);
	expect(takeLease(path, 200, 30_001, 30_000, check)).toBe(true);
	alive.delete(200);
	expect(takeLease(path, 100, 30_002, 30_000, check)).toBe(true);
	writeHerdrConfig(dir, { freeze: "notify" });
	expect(readHerdrConfig(dir)).toEqual({ freeze: "notify" });
});

const sample = (frame: string) => `Call graph:\n    100 Thread_1 DispatchQueue_1: com.apple.main-thread\n      + 100 ${frame} (in herdr)\n`;
test("freeze parsing selects client sockets and helpers without probing the host", () => {
	const rows = parseNetstat("aa stream 0 0 0 bb 0 0 10 0 0 0 herdr:1 /fixture.sock\nbb stream 2048 0 0 aa 0 0 100 0 0 0 herdr:7");
	expect(clientSockets(rows, "/fixture.sock")).toMatchObject([{ pid: 7, recvQ: 2048, rxBytes: 100 }]);
	expect(classifySample(sample("kevent")).blocked).toBe(false);
	expect(classifySample(sample("std::fs::rename"))).toMatchObject({ blocked: true, cause: "selection-save" });
	expect(classifySample(sample("wait4"))).toMatchObject({ blocked: true, cause: "notification" });
	expect(classifySample("invalid").blocked).toBe(false);
	const stalled = classifySample(sample("_RNvXs_NtNtCscEX5ZwinSox_3std2io5stdioNtB4_9StdoutRawNtB6_5Write9write_all"));
	expect(stalled).toMatchObject({ blocked: true, cause: "terminal-output" });
	const event = { pid: 7, cause: stalled.cause, since: 0, report: "", verdict: stalled };
	expect([keepsWindowOpen(event, false), keepsWindowOpen(event, true), keepsWindowOpen({ ...event, cause: "unknown" }, false)]).toEqual([true, false, false]);
	expect(stuckHelpers("70 7 00:05 terminal-notifier\n71 7 00:01 osascript\n72 8 00:10 terminal-notifier", [7])).toEqual(new Map([[7, [70]]]));
});

test("two blocked samples report one freeze and a healthy sample rearms detection", async () => {
	let now = 0;
	let report = sample("wait4");
	const detector = new FreezeDetector({
		now: () => now, clients: async () => [{ pid: 7, stat: "S", recvQ: 0, rxBytes: 1, helpers: [70] }],
		sample: async () => report,
	});
	expect(await detector.step()).toEqual([]);
	now++;
	expect(await detector.step()).toMatchObject([{ pid: 7, cause: "notification", since: 0 }]);
	expect(await detector.step()).toEqual([]);
	report = sample("kevent");
	await detector.step();
	report = sample("wait4");
	expect(await detector.step()).toEqual([]);
	expect(await detector.step()).toHaveLength(1);
});

test("notification recovery kills only the helper when that restores responsiveness", async () => {
	const killed: number[] = [];
	const result = await recoverClient({ pid: 7, tty: "ttys000", helpers: [70], cause: "notification", since: 0, report: "", verdict: classifySample(sample("wait4")) }, {
		kill: pid => { killed.push(pid); }, alive: () => false, wait: async () => {},
		responsive: async () => true, reattach: async () => { throw new Error("Must not reattach a live client"); },
	});
	expect(killed).toEqual([70]);
	expect(result).toEqual({ freed: true, ended: false, reattached: false });
});

function arrangerFixture() {
	const dir = mkdtempSync(join(tmpdir(), "ui-herdr-arranger-"));
	dirs.push(dir);
	const panes = new Map([["local", "p1"], ["remote/t6", "remote/p6"], ["remote/t10", "remote/p10"]]);
	const labels = new Map<string, Record<string, string>>([
		["remote/t6", {}], ["remote/t10", { "omo.split.from": "t6", "omo.split.direction": "down", "omo.owner": "t6" }],
	]);
	let focus = "p1";
	const gets: string[] = [];
	const mutations: Array<{ name: string; params: Record<string, unknown> }> = [];
	const exec: CoreExec = async (program, args) => {
		if (program === "hc" && args[0] === "get") gets.push(args[1] ?? "");
		if (program === "hc") return JSON.stringify({ address: args[1], state: "live", labels: labels.get(args[1] ?? "") ?? {} });
		if (args[0] === "ls") return JSON.stringify({ spaces: ["local", "remote"].map(machine => ({
			id: `${machine}/sp1`, tabs: [{ id: `${machine}/tb1`, terminals: [...panes].filter(([terminal]) => terminal.includes("/") === (machine === "remote")).map(([terminal, pane]) => ({ terminal, pane })) }],
		})) });
		if (args[0] === "status") return JSON.stringify({ focused_pane: focus });
		const params: Record<string, unknown> = JSON.parse(args[2] ?? "{}");
		const name = args[1] ?? "";
		mutations.push({ name, params });
		if (name === "pane.focus") focus = String(params.pane);
		else if (!["terminal.park", "terminal.keep", "space.select"].includes(name)) throw new Error(`Unexpected command ${name}`);
		return '{"pending":true}';
	};
	return {
		dir, panes, labels, mutations, gets,
		make: () => new RemotePaneArranger(dir, { exec, hasApp: () => true, lease: () => true }),
		saved: (): { arranged: string[]; pending?: { phase: string } } => JSON.parse(readFileSync(join(dir, "herdr", "arranged.json"), "utf8")),
	};
}

test("remote labels share one read and a late split is noticed within three ticks", async () => {
	const f = arrangerFixture();
	const arranger = f.make();
	f.labels.clear();
	let now = 100_000;
	const clock = spyOn(Date, "now").mockImplementation(() => now);
	try {
		await arranger.tick();
		const first = f.gets.length;
		for (let i = 0; i < 2; i++) {
			now += 3_000;
			await arranger.tick();
		}
		const idle = f.gets.length - first;
		f.labels.set("remote/t10", { "omo.split.from": "t6", "omo.owner": "t6", "omo.split.direction": "down" });
		now += 3_000;
		await arranger.tick();
		expect(f.mutations).toContainEqual({ name: "terminal.park", params: { terminal: "remote/t10" } });
		expect({ first, idle, total: f.gets.length }).toEqual({ first: 2, idle: 0, total: 4 });
	} finally {
		clock.mockRestore();
	}
});

test("remote pane moves wait for observed completion across reloads and never repeat a completed move", async () => {
	const f = arrangerFixture();
	const arranger = f.make();
	const first = arranger.tick();
	expect(arranger.tick()).toBe(first);
	await first;
	expect(f.mutations.filter(call => call.name === "terminal.park")).toHaveLength(1);
	expect(f.mutations.some(call => call.name === "terminal.keep")).toBe(false);
	await f.make().tick();
	expect(f.mutations.filter(call => call.name === "terminal.park")).toHaveLength(1);
	f.panes.delete("remote/t10");
	await f.make().tick();
	expect(f.mutations.filter(call => call.name === "terminal.keep")).toEqual([{ name: "terminal.keep", params: { terminal: "remote/t10", place: "down" } }]);
	expect(f.saved().arranged).toEqual([]);
	f.panes.set("remote/t10", "remote/new-pane");
	await f.make().tick();
	expect(f.saved()).toEqual({ arranged: ["remote/t10"] });
	f.mutations.length = 0;
	await f.make().tick();
	expect(f.mutations).toEqual([]);
});

test("remote pane recovery retains a late park until the terminal can be restored in a tab", async () => {
	const f = arrangerFixture();
	for (let i = 0; i < 6; i++) await f.make().tick();
	expect(f.saved().pending?.phase).toBe("recover");
	expect(f.mutations.some(call => call.name === "terminal.keep")).toBe(false);
	f.panes.delete("remote/t10");
	await f.make().tick();
	expect(f.mutations).toContainEqual({ name: "terminal.keep", params: { terminal: "remote/t10", place: "tab" } });
	f.panes.set("remote/t10", "remote/recovered");
	await f.make().tick();
	expect(f.saved()).toEqual({ arranged: ["remote/t10"] });
	expect(f.mutations.at(-1)).toEqual({ name: "pane.focus", params: { pane: "p1" } });
});

test("remote pane intents cannot move terminals against a foreign or mismatched owner", async () => {
	const f = arrangerFixture();
	for (const labels of [
		{ "omo.split.from": "other/t6", "omo.split.direction": "down", "omo.owner": "other/t6" },
		{ "omo.split.from": "t6", "omo.split.direction": "down", "omo.owner": "t7" },
		{ "omo.split.from": "t6", "omo.split.direction": "left", "omo.owner": "t6" },
	]) {
		f.labels.set("remote/t10", labels);
		await f.make().tick();
	}
	expect(f.mutations).toEqual([]);
});

test("workspace create opens a Herdr.app space and gives focus back with --no-focus", async () => {
	const calls: Array<readonly string[]> = [];
	const run = coreRunner({
		exec: async (program, args) => {
			calls.push([program, ...args]);
			if (args[0] === "status") return JSON.stringify({ focused_pane: "p1" });
			if (args[1] === "space.new") return JSON.stringify({ space: "sp7", terminal: "t9" });
			return "{}";
		},
	});
	expect(JSON.parse(await run(["workspace", "create", "--cwd", "/r", "--label", "omo-runner-1: r", "--no-focus"]))).toEqual({
		result: { workspace: { workspace_id: "sp7" }, root_pane: { pane_id: "t9", workspace_id: "sp7" } },
	});
	expect(calls.find((c) => c[2] === "space.new")?.[3]).toBe(JSON.stringify({ name: "omo-runner-1: r", folder: "/r" }));
	expect(calls.at(-1)).toEqual(["app", "do", "pane.focus", JSON.stringify({ pane: "p1" })]);
});

test("without a Herdr window: the probe fails closed, layout and split stay on hc, and a space rename becomes a label", async () => {
	const at = 4_000_000_000_000;
	let probes = 0;
	const refused = async (): Promise<string> => {
		probes++;
		throw new Error("herdr-app: no Herdr window at /x/herdr-app.sock: Connection refused (os error 61)");
	};
	expect(await appWindowReady(refused, at)).toBe(false);
	expect(await appWindowReady(refused, at + 1_000)).toBe(false);
	expect(probes).toBe(1);
	expect(await appWindowReady(async () => JSON.stringify({ focused_pane: "p1" }), at + 60_000)).toBe(true);

	const calls: Array<{ program: string; args: readonly string[] }> = [];
	const run = coreRunner({
		hasApp: async () => false,
		exec: async (program, args) => {
			calls.push({ program, args });
			if (program === "doc") throw new Error("no document");
			if (args[0] === "get") return JSON.stringify({ address: "t6", state: "live", cols: 120, rows: 40, labels: { "herdr.space": "sp9" } });
			if (args[0] === "run") return JSON.stringify({ address: "t42", state: "live" });
			if (args[0] === "label") return "{}";
			throw new Error(`unexpected ${program} ${args.join(" ")}`);
		},
	});
	expect(JSON.parse(await run(["pane", "layout", "--pane", "t6"])).result.layout.panes).toEqual([{ pane_id: "t6", rect: { width: 120, height: 40 } }]);
	expect(JSON.parse(await run(["pane", "split", "--pane", "t6", "--direction", "right", "--ratio", "0.64", "--no-focus"]))).toEqual({ result: { pane: { pane_id: "t42" } } });
	const own = process.env.HC_TERMINAL_ID;
	process.env.HC_TERMINAL_ID = "t3";
	try {
		await run(["workspace", "rename", "spe81", "Verify PRs"]);
		for (const args of [["workspace", "focus", "spe81"], ["tab", "rename", "tb1", "x"], ["tab", "focus", "tb1"], ["agent", "focus", "t3"]]) await run(args);
	} finally {
		if (own === undefined) delete process.env.HC_TERMINAL_ID;
		else process.env.HC_TERMINAL_ID = own;
	}
	expect(calls.some((c) => c.program === "app")).toBe(false);
	expect(calls.at(-1)).toEqual({ program: "hc", args: ["label", "t3", "omo.space.name=Verify PRs"] });
});

test("the window's arranger names a remote session's space from its label once", async () => {
	const dir = mkdtempSync(join(tmpdir(), "herdr-names-"));
	dirs.push(dir);
	const renames: unknown[] = [];
	const exec: CoreExec = async (program, args) => {
		if (program === "app" && args[0] === "ls") return JSON.stringify({ spaces: [{ id: "bob-mini/sp1", name: "bob-mini", tabs: [{ id: "bob-mini/tb1", terminals: [{ terminal: "bob-mini/t6", pane: "bob-mini/p6" }] }] }] });
		if (program === "hc" && args[0] === "get") return JSON.stringify({ address: args[1], state: "live", labels: { "omo.space.name": "Verify PRs" } });
		if (program === "app" && args[1] === "space.rename") {
			renames.push(JSON.parse(args[2] ?? "{}"));
			return "{}";
		}
		return "{}";
	};
	const make = () => new RemotePaneArranger(dir, { exec, hasApp: () => true, lease: () => true });
	await make().tick();
	await make().tick();
	expect(renames).toEqual([{ id: "bob-mini/sp1", name: "Verify PRs" }]);
});
