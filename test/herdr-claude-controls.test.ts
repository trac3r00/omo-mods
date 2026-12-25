import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { panelSource } from "./herdr-panel-source.ts";

type Row = Record<string, unknown>;
type Pane = { pane: string; terminal: string; tab: string; app?: string; program: { key: string; shell?: boolean } };
type Result = { code: number; stdout: string; stderr: string };

const SESSION = "9ad8f311-907b-49b7-abe2-47aad8cb29e7";
const AT = Date.parse("2026-12-25T21:08:30.000Z");
const PROBE = runInNewContext(`${panelSource("omo-runners/main.js")}\nclaudeProbe`, { View: class {} }) as string;
const CLAUDE: Pane = { pane: "p1", terminal: "t-claude", tab: "tab", program: { key: "claude" } };
const session = { sessionId: SESSION, cwd: "/home/me/work", status: "idle", version: "2.1.358", startedAt: AT };

/** Draws a real panel beside one Claude Code pane and records every command the panel sends out. */
function panel(mod: string, name: string, active: string, snapshot: Row) {
	type Click = (e: unknown, cx: unknown) => void;
	type Node = { id: string; click?: Click; children: unknown[] };
	const state = { pane: CLAUDE, snapshot, screen: "──────\n❯\u00a0\n──────\n? for shortcuts", timers: [] as Row[], hc: (_args: string[]): Result => ({ code: 0, stdout: "{}", stderr: "" }) };
	const sent: string[][] = [], ran: unknown[][] = [], copied: string[] = [], work: Promise<unknown>[] = [];
	const inputs: { value(): string; set_value(text: string): void }[] = [];
	const nodes = new WeakMap<object, Node>();
	const clicks = new Map<string, Click>();
	const drawn: string[] = [];
	const element = (text?: string): object => {
		const node: Node = { id: "", children: text === undefined ? [] : [text] };
		const chain: object = new Proxy(() => {}, { get: (_, key) => key === "then" ? undefined : (...args: unknown[]) => {
			if (key === "id") node.id = String(args[0]);
			if (key === "on_click") node.click = args[0] as Click;
			if (key === "when" && args[0] && typeof args[1] === "function") args[1](chain);
			if (key === "child") node.children.push(args[0]);
			if (key === "children") node.children.push(...(args[0] as unknown[]));
			return chain;
		} });
		nodes.set(chain, node);
		return chain;
	};
	const collect = (item: unknown) => {
		if (typeof item === "string") drawn.push(item);
		const node = typeof item === "function" ? nodes.get(item) : undefined;
		if (!node) return;
		if (node.click) clicks.set(node.id, node.click);
		node.children.forEach(collect);
	};
	const input = { new: () => {
		let text = "";
		const made = { on() {}, focus() {}, value: () => text, set_value: (next: string) => { text = next; } };
		inputs.push(made);
		return made;
	} };
	const make = { new: () => element() };
	const store = new Map<string, string>(), together = new Map<string, unknown>();
	const never = () => new Promise(() => {});
	const View = runInNewContext(`${panelSource(`${mod}/main.js`)}\n${name}`, {
		View: class {}, div: () => element(), svg: () => element(), image: () => element(), v_flex: () => element(), h_flex: () => element(), Input: make, Textarea: make,
		InputState: input, TextareaState: input, TextView: { html: (_: string, text: string) => element(text), markdown: (_: string, text: string) => element(text) },
		theme: () => new Proxy({}, { get: () => "#111111" }), settings: () => ({}), window: () => ({ visible: true, platform: "macos" }), props: () => ({}),
		home: () => "/home/me", appHome: () => "/home/me/app", machines: () => [], nextCommand: never, watchFolder: never, console,
		layout: () => ({ children: [{ id: "panel", hidden: false, children: [{ id: "panel-body", active }] }] }),
		focused: () => ({ space: "s", tab: "tab", pane: state.pane.pane, terminal: state.pane.terminal }), panes: () => [state.pane],
		terminals: () => [...state.timers, { address: state.pane.terminal, pid: 41, foreground: { pid: 42, argv: [state.pane.program.key] } }],
		readTextFile: async () => { throw new Error("ENOENT"); }, run: (...args: unknown[]) => { ran.push(args); }, appRun: (...args: unknown[]) => { ran.push(args); },
		shared: (key: string) => together.get(key), setShared: (key: string, value: unknown) => { together.set(key, value); },
		hc: async (args: string[]) => {
			if (args[0] === "read") return { code: 0, stdout: JSON.stringify({ complete: true, text: state.screen }), stderr: "" };
			sent.push(args); return state.hc(args);
		},
		exec: async (_: string, args: string[]) => {
			if (args.includes(PROBE)) return { code: 0, stdout: JSON.stringify(state.snapshot), stderr: "" };
			if (String(args[1]).includes("exec claude")) sent.push(["claude", ...args.slice(3)]);
			return { code: 0, stdout: "", stderr: "" };
		},
		localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
	}) as new () => { init(props: unknown, cx: unknown): void; render(cx: unknown): unknown };
	const view = new View();
	const base = { notify() {}, timer: { every() {}, after() {} }, write_to_clipboard: (text: string) => copied.push(text), stop_propagation() {} };
	view.init({}, { ...base, sleep: never, spawn() {} });
	const cx: Row = { ...base, sleep: async () => {} };
	cx.spawn = (fn: (cx: unknown) => Promise<unknown>) => { work.push(fn(cx)); };
	const settle = async () => { while (work.length) await Promise.all(work.splice(0)); };
	const draw = async () => {
		view.render(cx);
		await settle();
		drawn.length = 0;
		clicks.clear();
		collect(view.render(cx));
		return drawn.join("\n");
	};
	const click = async (id: string) => {
		const action = clicks.get(id);
		if (!action) throw new Error(`nothing to click at ${id}; there is ${[...clicks.keys()].join(" ")}`);
		action({}, cx);
		await settle();
		return draw();
	};
	return { state, sent, ran, copied, inputs, draw, click, last: () => sent.at(-1)?.[3] ?? "" };
}

const levels = ["medium", "high"];
const HUD: Row = { stamp: "1", session, said: [], hud: { title: "Fix the login", tasks: [], model: "claude-opus-5-6", modelName: "Opus 5.6", effort: "high", goal: null, progressAt: AT, lastAt: AT, branch: "main", host: "mac",
	models: [{ id: "claude-opus-5-6", name: "Opus 5.6", levels: ["low"] }, { id: "claude-sonnet-5-6", name: "Sonnet 5.6", levels }], context: null, totals: { requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } };

test("picking a model and effort types Claude's own commands and reports what Claude answered", async () => {
	const h = panel("omo-session", "OmoSession", "omo", HUD);
	let now = AT;
	h.state.hc = (args) => {
		const [name = "", value = ""] = (args[3] ?? "").split(" ");
		h.state.snapshot = { ...HUD, stamp: String(now), said: [{ name, args: value, at: ++now, out: name === "/model" ? "Set model to Sonnet 5.6 and saved as your default" : "Set effort level to high (saved)" }] };
		return { code: 0, stdout: "{}", stderr: "" };
	};
	await h.draw();
	await h.click("model-toggle");
	await h.click("m-Claude-1");
	expect(await h.click("lv-Claude/claude-sonnet-5-6-high")).toContain("Switched to Sonnet 5.6 · high");
	expect(h.sent.map((args) => args[3])).toEqual(["/model claude-sonnet-5-6", "/effort high"]);
});

test("text the person has not sent is never overwritten, and the panel says why nothing happened", async () => {
	const h = panel("omo-session", "OmoSession", "omo", HUD);
	h.state.screen = "──────\n❯ \n──────\n──────\n❯ unsent draft\n──────";
	await h.draw();
	await h.click("model-toggle");
	await h.click("m-Claude-1");
	expect(await h.click("lv-Claude/claude-sonnet-5-6-medium")).toContain("text you have not sent");
	expect(h.sent).toHaveLength(0);
});

test("a terminal whose Claude ended offers that session again", async () => {
	const h = panel("omo-session", "OmoSession", "omo", HUD);
	await h.draw();
	h.state.pane = { ...CLAUDE, app: "claude-code", program: { key: "zsh", shell: true } };
	expect(await h.draw()).toContain("Previous Claude Code session");
	await h.click("resume-session");
	expect(h.ran).toEqual([["tab.new", { space: "s", folder: "/home/me/work", argv: ["claude", "--resume", SESSION] }]]);
});

const work = { model: "claude-mythos-5-2", commands: { team: "/mods:swarm", orchestrate: "/mods:orchestrations" } as Row, dags: [], jobs: [],
	runners: [{ id: "login/ui", run: "login", job: "ui", name: "ui", host: "r1", state: "done", live: false, failed: false }],
	agents: [{ id: "a1", name: "Scan repo", agent: "Explore", state: "running", depth: 0, startedAt: AT, tokens: 105 }] };
const WORK = { stamp: "1", session, work };

test("Agents starts an agent, a team, an orchestration or a runner job", async () => {
	const h = panel("omo-agents", "OmoAgents", "omo-agents", WORK);
	await h.draw();
	const draft = h.inputs[0]!;
	const spawn = async (kind: string) => { draft.set_value("fix dates"); await h.click(`launch-${kind}`); await h.click("spawn-agent"); return h.last(); };
	expect(await spawn("agent")).toMatch(/background subagent with the Agent tool.*Task: fix dates$/);
	expect(draft.value()).toBe("");
	expect(await spawn("team")).toBe("/mods:swarm fix dates");
	expect(await spawn("orchestrate")).toBe("/mods:orchestrations fix dates");
	expect(await spawn("runner")).toMatch(/^\/mods:orchestrations .*--where runner.*fix dates$/);
});

test("an agent can be messaged, opened and stopped, and a finished runner job collected, through Claude", async () => {
	const h = panel("omo-agents", "OmoAgents", "omo-agents", WORK);
	await h.draw();
	await h.click("sa-qmsg-a1");
	h.inputs.at(-1)!.set_value("hurry");
	await h.click("send-a1");
	expect(h.last()).toMatch(/agent a1 \("Scan repo"\) with SendMessage, word for word: hurry$/);
	await h.click("stop-a1");
	await h.click("stop-yes-a1");
	expect(h.last()).toMatch(/Stop the background agent a1 .*TaskStop/);
	await h.click("sa-a1");
	expect(h.ran.at(-1)).toEqual(["tab.new", { name: "Scan repo", mod: "omo-agent-view", props: { taskId: "a1", claude: "t-claude" } }]);
	await h.click("view-runners");
	await h.click("rn-qpull-rn-login/ui");
	expect(h.last()).toMatch(/^\/mods:orchestrations Collect .*job ui of run .*login$/);
});

test("without claude-mods a team says what is missing and sends nothing", async () => {
	const h = panel("omo-agents", "OmoAgents", "omo-agents", { ...WORK, work: { ...work, commands: { team: null, orchestrate: null } } });
	await h.draw();
	h.inputs[0]!.set_value("fix dates");
	await h.click("launch-team");
	expect(await h.click("spawn-agent")).toContain("needs claude-mods");
	expect(h.sent).toEqual([]);
});

test("orchestrating on a model claude-mods refuses is stopped before anything is sent", async () => {
	const h = panel("omo-agents", "OmoAgents", "omo-agents", { ...WORK, work: { ...work, model: "claude-opus-5-6" } });
	await h.draw();
	h.inputs[0]!.set_value("fix dates");
	await h.click("launch-orchestrate");
	expect(await h.click("spawn-agent")).toContain("only on Astra, Fable or Mythos");
	expect(h.sent).toEqual([]);
});

test("a timer belongs to one Claude process, shows until it fires and can be cancelled", async () => {
	const h = panel("omo-agents", "OmoAgents", "omo-agents", WORK);
	await h.draw();
	await h.click("view-automations");
	h.inputs[1]!.set_value("30");
	await h.click("auto-add");
	const args = h.sent.at(-1)!;
	const labels = Object.fromEntries(args.filter((_, i) => args[i - 1] === "--label").map((pair) => pair.split("=")));
	expect(labels).toMatchObject({ "hud.timer": "stop", "hud.for": "t-claude", "hud.pid": "42" });
	h.state.timers = [{ address: "t9", state: "live", labels }, { address: "t8", state: "live", labels: { ...labels, "hud.pid": "7" } }];
	expect(await h.draw()).toContain("1 waiting");
	await h.click("auto-cancel-t9");
	expect(h.sent.at(-1)).toEqual(["kill", "--json", "t9"]);
});

const PLUGINS: Row = { stamp: "1", session, said: [], plugins: {
	skills: [{ name: "mods:max-build", description: "Build", source: "Plugin · mods", path: null }], agents: [{ name: "Explore", description: "Search" }],
	mcp: [{ name: "web", kind: "http", target: "host.test", source: "User", status: "failed", error: "timed out", removable: true }],
	plugins: [{ id: "mods@skills-dir", name: "mods", source: "skills folder", version: "0.1.0", enabled: true, description: "Work skills" }] } };

test("a skill goes into Claude's prompt without being sent", async () => {
	const h = panel("omo-plugins", "OmoPlugins", "plugins", PLUGINS);
	await h.draw();
	expect(await h.click("skill-use-0")).toContain("not sent");
	expect(h.copied).toEqual(["/mods:max-build "]);
	expect(h.ran).toEqual([["pane.focus", { terminal: "t-claude" }], ["terminal.paste"]]);
	expect(h.sent).toEqual([]);
});

test("servers reconnect in the running session; removals and plugin switches go through the claude command", async () => {
	const h = panel("omo-plugins", "OmoPlugins", "plugins", PLUGINS);
	h.state.hc = () => { h.state.snapshot = { ...PLUGINS, stamp: "2", said: [{ name: "/mcp", args: "", out: "Reconnected to web", at: AT }] }; return { code: 0, stdout: "{}", stderr: "" }; };
	await h.draw();
	await h.click("view-mcp");
	expect(await h.click("mcp-reconnect-0")).toContain("Reconnected to web");
	expect(h.last()).toBe("/mcp reconnect web");
	await h.click("mcp-remove-0");
	await h.click("mcp-remove-yes-0");
	expect(h.sent.at(-1)).toEqual(["claude", "mcp", "remove", "-s", "user", "web"]);
	await h.click("view-plugins");
	await h.click("plugin-switch-mods@skills-dir");
	expect(h.sent.at(-1)).toEqual(["claude", "plugin", "disable", "mods@skills-dir"]);
});
