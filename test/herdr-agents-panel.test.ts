import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { panelSource } from "./herdr-panel-source.ts";

const HOME = "/home/me";
const NOW = Date.UTC(2026, 11, 20, 14, 30, 0);
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function agentsHost() {
	const drawn: string[] = [];
	const clicks = new Map<string, (e: unknown, cx: unknown) => void>();
	const writes: { path: string; body: Record<string, unknown> }[] = [];
	const copied: string[] = [];
	const runs: { cmd: string; args: unknown }[] = [];
	const errors: unknown[] = [];
	const inputStates: { value: () => string; set_value: (v: string) => void; triggerSubmit: () => void; focused: boolean }[] = [];
	let lastId = "";
	const chain: unknown = new Proxy(() => {}, {
		get: (_t, key) => (key === "then" ? undefined : (...args: unknown[]) => {
			if (key === "id") lastId = String(args[0]);
			if (key === "on_click" && typeof args[0] === "function") clicks.set(lastId, args[0] as (e: unknown, cx: unknown) => void);
			if (key === "when" && args[0] && typeof args[1] === "function") (args[1] as (el: unknown) => unknown)(chain);
			for (const arg of args) if (typeof arg === "string" && key === "child") drawn.push(arg);
			return chain;
		}),
		apply: () => chain,
	});
	const builder = (...args: unknown[]) => { for (const arg of args) if (typeof arg === "string") drawn.push(arg); return chain; };
	const store = new Map<string, string>();
	const OmoAgents = runInNewContext(`${panelSource("omo-agents/main.js")}\nOmoAgents`, {
		View: class {}, div: builder, svg: builder, image: builder, v_flex: builder, h_flex: builder,
		Input: { new: builder },
		InputState: { new: (opts?: { value?: string }) => {
			let val = opts?.value ?? "";
			let submit: ((e: unknown, cx: unknown) => void) | null = null;
			const st = {
				focused: false,
				on(ev: string, fn: (e: unknown, cx: unknown) => void) { if (ev === "submit") submit = fn; },
				value: () => val,
				set_value(next: string) { val = next; },
				focus() { st.focused = true; },
				triggerSubmit() { submit?.(null, cx); },
			};
			inputStates.push(st);
			return st;
		} },
		TextView: { markdown: (_id: string, text: string) => { drawn.push(text); return chain; } },
		appHome: () => `${HOME}/.config/herdr-app`, home: () => HOME, settings: () => ({ font_family: "JetBrains Mono" }),
		theme: () => new Proxy({}, { get: () => "#111111" }), window: () => ({ visible: true, platform: "macos" }),
		nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
		panes: () => [{ terminal: "t1", tab: "tab1", pane: "p1", app: "omo" }],
		focused: () => ({ space: "sp1", tab: "tab1", pane: "p1", terminal: "t1" }),
		props: () => ({}),
		run: (cmd: string, args: unknown) => { runs.push({ cmd, args }); },
		readTextFile: async () => { throw new Error("ENOENT"); },
		writeTextFile: async (path: string, text: string) => { writes.push({ path, body: JSON.parse(text) }); },
		localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
		Date: class extends Date { static now() { return NOW; } }, console,
	}) as new () => Record<string, unknown>;
	const view = new OmoAgents();
	const cx = {
		spawn: (fn: (c: unknown) => Promise<unknown>) => { void fn(cx).catch((error) => { errors.push(error); }); },
		notify() {},
		sleep: () => new Promise(() => {}),
		timer: { every() {} },
		write_to_clipboard(text: string) { copied.push(text); },
		stop_propagation() {},
	};
	(view.init as (p: unknown, cx: unknown) => void)({}, cx);
	const found = {
		address: "t1", on: null, id: "t1",
		hud: { sessionId: "s1", sessionName: "main-session", now: "Implementing panel polish", updatedAt: NOW },
		roster: {
			sessionId: "s1", updatedAt: NOW,
			subagents: [
				{ id: "st_run", name: "Active worker", agent: "deep", state: "running", model: "claude-sonnet-4-6", startedAt: NOW - 60_000, progress: 0.5 },
				{ id: "st_fail", name: "Broken lint", agent: "quick", state: "failed", model: "gemini-3-flash", activity: "Lint failed", startedAt: NOW - 120_000, endedAt: NOW - 90_000 },
			],
			dags: [],
			runnerHosts: [{ host: "r1", reachable: true, sessions: 1 }],
			runners: [
				{ id: "r1:s1", host: "r1", name: "Remote migration", state: "failed", failed: true, live: false, error: "exit 1", canResume: true, updatedAt: NOW - 30_000 },
			],
		},
		jobs: { sessionId: "s1", jobs: [{ kind: "monitor", id: "mon-1", description: "Watch tests", startedAt: NOW - 10_000 }] },
		automations: { sessionId: "s1", items: [{ id: "a1", kind: "stop", label: "Auto-stop", state: "waiting", dueAt: NOW + 300_000, createdAt: NOW - 10_000 }] },
	};
	view.pick = () => found;
	const draw = () => { drawn.length = 0; clicks.clear(); (view.render as (c: unknown) => void)(cx); return drawn.join("\n"); };
	return { view, cx, drawn, clicks, writes, copied, runs, errors, inputStates, found, draw };
}

test("omo-agents supports filtering, Enter-to-spawn, inline message focus, two-step stop, and task ID copy", async () => {
	const h = agentsHost();
	expect(h.draw()).toContain("Active worker");

	h.clicks.get("agent-filter-failed")!(null, h.cx);
	const failedText = h.draw();
	expect(failedText).toContain("Broken lint");
	expect(h.clicks.has("sa-st_fail")).toBe(true);
	expect(h.clicks.has("sa-st_run")).toBe(false);
	h.clicks.get("agent-filter-all")!(null, h.cx);
	h.draw();
	expect(h.clicks.has("sa-st_run")).toBe(true);

	const draftInput = h.inputStates[0]!;
	draftInput.set_value("Verify panel layout");
	draftInput.triggerSubmit();
	await flush();
	expect(h.writes.map((w) => w.body)).toMatchObject([{ action: "agent", op: "spawn", sessionId: "s1", text: "Verify panel layout" }]);

	h.draw();
	h.clicks.get("sa-qstop-st_run")!(null, h.cx);
	expect(h.writes).toHaveLength(1);
	h.draw();
	h.clicks.get("sa-qstop-yes-st_run")!(null, h.cx);
	await flush();
	expect(h.writes.at(-1)?.body).toMatchObject({ action: "agent", op: "cancel", taskId: "st_run" });

	h.draw();
	h.clicks.get("sa-qmsg-st_run")!(null, h.cx);
	const expanded = h.draw();
	expect(expanded).toContain("st_run");
	expect(h.inputStates.at(-1)?.focused).toBe(true);
	h.clicks.get("copy-id-st_run")!(null, h.cx);
	expect(h.copied).toEqual(["st_run"]);
});

test("omo-agents handoffs quick retry and automation presets dispatch exact session requests", async () => {
	const h = agentsHost();
	h.draw();

	h.clicks.get("view-runners")!(null, h.cx);
	const handoffs = h.draw();
	expect(handoffs).toContain("Remote migration");
	h.clicks.get("rn-qretry-rn-r1:s1")!(null, h.cx);
	await flush();
	expect(h.writes.at(-1)?.body).toMatchObject({ action: "runner", op: "retry", runnerId: "r1:s1" });

	h.clicks.get("view-automations")!(null, h.cx);
	h.draw();
	h.clicks.get("auto-preset-60")!(null, h.cx);
	h.draw();
	h.clicks.get("auto-add")!(null, h.cx);
	await flush();
	expect(h.writes.at(-1)?.body).toMatchObject({ action: "automation", op: "add", kind: "stop", minutes: 60 });

	h.clicks.get("auto-cancel-a1")!(null, h.cx);
	await flush();
	const cancelWrite = h.writes.at(-1)?.body;
	expect(cancelWrite).toMatchObject({ action: "automation", op: "cancel", automationId: "a1" });
	expect(cancelWrite?.id).not.toBe("a1");
	expect((h.view.pending as Map<string, unknown>).has(String(cancelWrite?.id))).toBe(true);
	expect(h.errors).toEqual([]);
});

test("omo-agents keeps actions live after unchanged re-reads, excludes DAG nodes from subagent counts, and hides unsupported runner actions", async () => {
	const files = new Map<string, string>([
		[`${HOME}/.omo/agent/omo-mods/dashboard/hud/t1.json`, JSON.stringify({ sessionId: "s1", sessionName: "main", now: "working", updatedAt: NOW })],
		[`${HOME}/.omo/agent/omo-mods/dashboard/roster/t1.json`, JSON.stringify({
			sessionId: "s1", updatedAt: NOW,
			subagents: [
				{ id: "st_done", name: "Done helper", state: "done", startedAt: NOW - 60_000, endedAt: NOW - 10_000 },
				{ id: "st_d1", name: "DAG 1", state: "running", dagRunId: "d1", dagNodeId: "n1", startedAt: NOW - 20_000 },
				{ id: "st_d2", name: "DAG 2", state: "failed", dagRunId: "d1", dagNodeId: "n2", startedAt: NOW - 30_000, endedAt: NOW - 5_000 },
				{ id: "st_d3", name: "DAG 3", state: "running", dagRunId: "d1", dagNodeId: "n3", startedAt: NOW - 15_000 },
			],
			dags: [{ id: "d1", name: "Release", state: "running", startedAt: NOW - 30_000, nodes: [
				{ id: "n1", name: "Build", state: "running", taskId: "st_d1" },
				{ id: "n2", name: "Lint", state: "failed", taskId: "st_d2" },
				{ id: "n3", name: "Test", state: "running", taskId: "st_d3" },
			] }],
			runnerHosts: [{ host: "r1", reachable: true, sessions: 2 }],
			runners: [
				{ id: "r1:idle", host: "r1", name: "Idle handoff", state: "idle", live: false, updatedAt: NOW - 50_000 },
				{ id: "r1:stalled", host: "r1", name: "Stalled handoff", state: "stalled", failed: true, live: true, error: "heartbeat stale", updatedAt: NOW - 5_000 },
			],
		})],
		[`${HOME}/.omo/agent/omo-mods/dashboard/jobs/t1.json`, JSON.stringify({ sessionId: "s1", jobs: [{ kind: "monitor", id: "m1", description: "Watch CI", startedAt: NOW - 10_000 }] })],
	]);
	const drawn: string[] = [];
	const clicks = new Map<string, (e: unknown, cx: unknown) => void>();
	const writes: Record<string, unknown>[] = [];
	const errors: unknown[] = [];
	let lastId = "";
	const chain: unknown = new Proxy(() => {}, {
		get: (_t, key) => (key === "then" ? undefined : (...args: unknown[]) => {
			if (key === "id") lastId = String(args[0]);
			if (key === "on_click" && typeof args[0] === "function") clicks.set(lastId, args[0] as (e: unknown, cx: unknown) => void);
			if (key === "when" && args[0] && typeof args[1] === "function") (args[1] as (el: unknown) => unknown)(chain);
			for (const arg of args) if (typeof arg === "string" && key === "child") drawn.push(arg);
			return chain;
		}),
		apply: () => chain,
	});
	const builder = (...args: unknown[]) => { for (const arg of args) if (typeof arg === "string") drawn.push(arg); return chain; };
	const OmoAgents = runInNewContext(`${panelSource("omo-agents/main.js")}\nOmoAgents`, {
		View: class {}, div: builder, svg: builder, image: builder, v_flex: builder, h_flex: builder,
		Input: { new: builder }, InputState: { new: (o?: { value?: string }) => ({ on() {}, value: () => o?.value ?? "", set_value() {}, focus() {} }) },
		TextView: { markdown: builder },
		appHome: () => `${HOME}/.config/herdr-app`, home: () => HOME, settings: () => ({ font_family: "JetBrains Mono" }),
		theme: () => new Proxy({}, { get: () => "#111111" }), window: () => ({ visible: true, platform: "macos" }),
		nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
		panes: () => [{ terminal: "t1", tab: "tab1", pane: "p1", app: "omo" }],
		focused: () => ({ space: "sp1", tab: "tab1", pane: "p1", terminal: "t1" }),
		props: () => ({}), run: () => {},
		readTextFile: async (path: string) => { if (files.has(path)) return files.get(path)!; throw new Error("ENOENT"); },
		writeTextFile: async (_path: string, text: string) => { writes.push(JSON.parse(text)); },
		localStorage: { getItem: () => null, setItem: () => {} },
		Date: class extends Date { static now() { return NOW; } }, console,
	}) as new () => Record<string, unknown>;
	const view = new OmoAgents();
	const cx = { spawn: (fn: (c: unknown) => Promise<unknown>) => { void fn(cx).catch((e) => { errors.push(e); }); }, notify() {}, sleep: () => new Promise(() => {}), timer: { every() {} }, write_to_clipboard() {}, stop_propagation() {} };
	(view.init as (p: unknown, cx: unknown) => void)({}, cx);
	const draw = async () => {
		for (let i = 0; i < 3; i++) { drawn.length = 0; clicks.clear(); (view.render as (c: unknown) => void)(cx); await flush(); }
		drawn.length = 0; clicks.clear(); (view.render as (c: unknown) => void)(cx);
		return drawn.join("\n");
	};

	const text = await draw();
	expect(text).toContain("0 running · 1 done");
	expect(clicks.has("agent-filter-failed")).toBe(false);

	(view.stale as Set<string>).add("dashboard/roster/t1.json|");
	(view.read as (rel: string, on: null, cx: unknown) => void)("dashboard/roster/t1.json", null, cx);
	await flush();
	clicks.get("sa-st_done")!(null, cx);
	await flush();
	expect(writes.at(-1)).toMatchObject({ action: "agent", op: "open", taskId: "st_done" });

	clicks.get("view-runners")!(null, cx);
	await draw();
	expect(clicks.has("rn-qretry-rn-r1:stalled")).toBe(false);
	expect(clicks.has("rn-qopen-rn-r1:stalled")).toBe(true);
	clicks.get("rn-r1:idle")!(null, cx);
	await draw();
	expect(clicks.has("stop-rn-r1:idle")).toBe(false);
	expect(clicks.has("send-rn-r1:idle")).toBe(false);
	expect(clicks.has("retry-rn-r1:idle")).toBe(true);
	expect(errors).toEqual([]);
});
