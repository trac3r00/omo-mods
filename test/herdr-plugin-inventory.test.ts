import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { panelSource } from "./herdr-panel-source.ts";

// The Plugins panel against a fake Herdr host: this computer, bob-mini (connected), imac (offline), quiet (connected,
// no OmO) and win (connected, OmO without a snapshot). Remote dashboard JSON comes through `hc file read`.
const HOME = "/home/me";
const ROOT = `${HOME}/.omo/agent/omo-mods`;
const now = Date.UTC(2026, 11, 15);
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

const skill = (name: string, path: string, description = `${name} skill`) => ({ name: `skill:${name}`, description, path, scope: "user" });
const snapshot = (sessionId: string, extra: Record<string, unknown> = {}) => ({
	sessionId, updatedAt: now,
	skills: [skill("herdr", `${HOME}/.agents/skills/herdr/SKILL.md`), skill("memory", `${HOME}/.omo/agent/skills/memory/SKILL.md`)],
	prompts: [{ name: "review", description: "Review prompt" }],
	mcp: [{ name: "context7", kind: "stdio", target: "npx", source: `${HOME}/.omo/agent/mcp.json`, enabled: true, removable: true, status: "idle" },
		{ name: "rea", kind: "unknown", source: "engine", removable: false, status: "connected" }],
	...extra,
});

function host() {
	const local = new Map<string, unknown>([
		[`${ROOT}/dashboard/plugins/t1.json`, snapshot("s1")],
		[`${ROOT}/dashboard/plugins/t2.json`, snapshot("s2", { mcp: [{ name: "context7", kind: "stdio", target: "npx", source: `${HOME}/.omo/agent/mcp.json`, removable: true, status: "connected" }] })],
	]);
	const remote = new Map<string, string>([
		["bob-mini:.omo/agent/omo-mods/dashboard/plugins/t9.json", JSON.stringify(snapshot("b9", { skills: [skill("bop", "/Users/bob/.agents/skills/bop/SKILL.md")], prompts: [] }))],
		["bob-mini:/Users/bob/.agents/skills/bop/SKILL.md", "---\nname: bop\n---\n# Bop on bob-mini"],
	]);
	const hcCalls: string[] = [], execCalls: string[] = [], writes: string[] = [];
	let focus: { space: string; tab: string; pane: string | null; terminal: string | null; shown: null } | null = null;
	const panes = [{ terminal: "t1", tab: "a", pane: "p1", app: "omo" }, { terminal: "t2", tab: "b", pane: "p2", app: null, program: { key: "shell" } },
		{ terminal: "t3", tab: "c", pane: "p3", app: null, program: { key: "zsh" } }];
	const terminals = [
		{ address: "t1", agent: "omo" }, { address: "t2", report: { app: "omo" } }, { address: "t3", agent: "zsh" },
		{ address: "bob-mini/t9", agent: "omo" }, { address: "bob-mini/t8", report: { app: "omo" }, foreground: { argv: ["ssh", "-tt", "worker", "omo"] } },
		{ address: "imac/t5", agent: "omo" }, { address: "win/t4", agent: "omo" },
	];
	const machines = [{ name: null, layout: "ready" }, { name: "win", layout: "ready" }, { name: "bob-mini", layout: "ready" }, { name: "imac", layout: "unavailable" }, { name: "quiet", layout: "ready" }];
	const drawn: string[] = [];
	const clicks = new Map<string, (event: unknown, cx: unknown) => void>();
	let lastId = "";
	const node = (): unknown => new Proxy(() => {}, {
		get: (_t, key) => (key === "then" ? undefined : (...args: unknown[]) => {
			if (key === "id") lastId = String(args[0]);
			if (key === "on_click" && typeof args[0] === "function") clicks.set(lastId, args[0] as (event: unknown, cx: unknown) => void);
			if (key === "when" && args[0] && typeof args[1] === "function") (args[1] as (el: unknown) => unknown)(chain);
			for (const arg of args) if (typeof arg === "string" && key === "child") drawn.push(arg);
			return chain;
		}),
		apply: () => chain,
	});
	const chain = node();
	const builder = (...args: unknown[]) => { for (const arg of args) if (typeof arg === "string") drawn.push(arg); return chain; };
	const state = () => ({ on() {}, value: () => "x", set_value() {} });
	const store = new Map<string, string>();
	const globals = {
		View: class {}, div: builder, svg: builder, v_flex: builder, h_flex: builder,
		Input: { new: builder }, InputState: { new: state }, Textarea: { new: builder }, TextareaState: { new: state },
		TextView: { markdown: (_id: string, text: string) => { drawn.push(text); return chain; } },
		appHome: () => `${HOME}/.config/herdr-app`, home: () => HOME, settings: () => ({}), theme: () => new Proxy({}, { get: () => "#111111" }),
		window: () => ({ visible: true, platform: "macos" }), nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
		machines: () => machines, terminals: () => terminals, panes: () => panes, focused: () => focus, spaces: () => [],
		readTextFile: async (path: string) => {
			if (path.endsWith("/paths.json")) return null;
			if (!local.has(path)) throw new Error("missing");
			return JSON.stringify(local.get(path));
		},
		writeTextFile: async (path: string) => { writes.push(path); return null; },
		core: { hc: async (args: string[]) => {
			const key = `${args[3]}:${args.at(-1)}`;
			hcCalls.push(key);
			return remote.has(key) ? { code: 0, stdout: remote.get(key), stderr: "" } : { code: 1, stdout: "", stderr: "no such file" };
		} },
		exec: async (command: string, args: string[], options: { on?: string }) => {
			const key = `${options?.on}:${args[0]}`;
			execCalls.push(`${command} ${key}`);
			return remote.has(key) ? { code: 0, stdout: remote.get(key), stderr: "" } : { code: 1, stdout: "", stderr: "missing" };
		},
		localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
		Date: class extends Date { static now() { return now; } }, console,
	};
	const source = panelSource("omo-plugins/main.js");
	const api = runInNewContext(`${source}\n({ OmoPlugins, inventoryOf, shortPath, skillSource })`, globals);
	const view = Object.create(api.OmoPlugins.prototype);
	const cx = {
		spawn: (run: (context: unknown) => Promise<unknown>) => { void run(cx).catch(() => {}); },
		notify: () => {}, sleep: () => new Promise(() => {}),
		timer: { every: () => {} }, write_to_clipboard: () => {},
	};
	view.init({}, cx);
	const draw = async () => {
		for (let i = 0; i < 4; i++) { drawn.length = 0; clicks.clear(); view.render(cx); await flush(); }
		drawn.length = 0; clicks.clear(); view.render(cx);
		return drawn.join("\n");
	};
	const click = async (id: string) => {
		const handler = clicks.get(id);
		if (!handler) throw new Error(`no ${id} among ${[...clicks.keys()].join(", ")}`);
		handler(null, cx);
		await flush();
	};
	return { api, view, cx, local, remote, hcCalls, execCalls, writes, draw, click, clicks, setFocus: (terminal: string | null) => { focus = terminal ? { space: "sp", tab: panes.find((p) => p.terminal === terminal)!.tab, pane: "p", terminal, shown: null } : null; } };
}

test("every machine's skills and MCP servers are grouped by source, with each host's missing data explained", async () => {
	const h = host();
	await h.draw();
	const inv = h.view.inventory(h.cx);
	expect(inv.hosts.map((x: { on: string | null }) => x.on)).toEqual([null, "bob-mini", "imac", "quiet", "win"]);
	const [here, bob, imac, quiet, win] = inv.hosts;
	expect(here).toMatchObject({ sessions: 2, published: 2, notice: null });
	expect(here.skills.map((g: { label: string }) => g.label)).toEqual(["~/.agents/skills", "~/.omo/agent/skills", "Prompt templates"]);
	// One entry per skill even though both sessions publish it.
	expect(here.skills[0].items).toHaveLength(1);
	expect(here.skills[0].items[0]).toMatchObject({ name: "herdr", sessions: ["t1", "t2"] });
	expect(here.mcp.map((g: { label: string }) => g.label)).toEqual(["~/.omo/agent/mcp.json", "OmO engine"]);
	expect(here.mcp[0].items[0]).toMatchObject({ name: "context7", statuses: ["idle", "connected"] });
	expect(bob).toMatchObject({ sessions: 1, published: 1, notice: null });
	expect(bob.skills[0]).toMatchObject({ label: "~/.agents/skills", items: [{ name: "bop", sessions: ["bob-mini/t9"] }] });
	expect(imac.notice).toContain("imac is not connected");
	expect(quiet.notice).toContain("No OmO session is running on quiet");
	expect(win.notice).toContain("No plugin snapshot from win (1 OmO session)");
	expect(inv.counts).toEqual({ skills: 3, prompts: 1, mcp: 4 });
	// The offline machine is never read and an SSH client's launcher terminal is not taken for a session there.
	expect(h.hcCalls.some((call) => call.startsWith("imac:") || call.includes("/t8.json"))).toBe(false);
	expect(h.api.shortPath(h.api.skillSource("C:\\Users\\me\\.agents\\skills\\x\\SKILL.md"))).toBe("~\\.agents\\skills");
	expect(h.api.skillSource("/opt/prompts/flat.md")).toBe("/opt/prompts");
});

test("without a focused session the panel browses all machines read-only and previews a remote SKILL.md on its machine", async () => {
	const h = host();
	const text = await h.draw();
	for (const shown of ["This computer", "bob-mini", "imac is not connected", "No plugin snapshot from win", "No OmO session in this tab"]) expect(text).toContain(shown);
	await h.click("inv-skill-head-1-0-0");
	const opened = await h.draw();
	expect(opened).toContain("# Bop on bob-mini");
	expect(h.execCalls).toContain("cat bob-mini:/Users/bob/.agents/skills/bop/SKILL.md");
	expect(opened).toContain("focus an OmO session on bob-mini that lists it");
	expect([...h.clicks.keys()].some((id) => id.startsWith("inv-skill-add-"))).toBe(false);
	expect(h.writes).toEqual([]);
});

test("a focused session keeps its own view, and All machines adds only to that session for a skill it lists", async () => {
	const h = host();
	h.setFocus("t1");
	expect(await h.draw()).toContain("This computer");
	await h.click("scope-session");
	const own = await h.draw();
	expect(own).not.toContain("This computer");
	expect(h.clicks.has("view-mcp") && h.clicks.has("scope-all")).toBe(true);
	await h.click("scope-all");
	expect(await h.draw()).toContain("This computer");
	// Local herdr is listed by t1: its add goes to t1's request folder.
	await h.click("inv-skill-head-0-0-0");
	await h.draw();
	await h.click("inv-skill-add-0-0-0");
	expect(h.writes).toHaveLength(1);
	expect(h.writes[0]).toStartWith(`${ROOT}/dashboard/requests/t1/`);
	// bob-mini's skill is not t1's: no add.
	h.view.open = null;
	await h.click("inv-skill-head-1-0-0");
	await h.draw();
	expect([...h.clicks.keys()].some((id) => id === "inv-skill-add-1-0-0")).toBe(false);
	await h.click("scope-session");
	expect(await h.draw()).not.toContain("This computer");
});

test("a pending removal, an open add form and a drawn action never reach another or a replaced session", async () => {
	const h = host();
	h.setFocus("t1");
	h.view.view = "mcp";
	await h.draw();
	await h.click("scope-session");
	await h.draw();
	const t1 = h.view.pick(h.cx);
	await h.click("mcp-remove-0");
	expect(await h.draw()).toContain("Remove?");
	await h.click("mcp-add-toggle");
	h.setFocus("t2");
	const other = await h.draw();
	expect(other).not.toContain("Remove?");
	expect(h.clicks.has("mcp-remove-yes-0")).toBe(false);
	h.view.submitAdd(h.cx);
	expect(h.view.adding).toBe(false);
	h.view.ask(t1, "mcp:context7", { action: "mcp", op: "reconnect", name: "context7" }, { pending: "", ok: "", fail: "" }, h.cx);
	await flush();
	expect(h.writes).toEqual([]);
	// The same session re-read with the same content still takes the click drawn before the read.
	h.setFocus("t1");
	await h.draw();
	const drawn = h.view.pick(h.cx);
	for (const key of h.view.cache.keys()) h.view.stale.add(key);
	await h.draw();
	h.view.ask(drawn, "mcp:context7", { action: "mcp", op: "reconnect", name: "context7" }, { pending: "", ok: "", fail: "" }, h.cx);
	await flush();
	expect(h.writes).toHaveLength(1);
	// A new OmO session in the same terminal is not the one the click was drawn for.
	h.local.set(`${ROOT}/dashboard/plugins/t1.json`, snapshot("s1-next"));
	for (const key of h.view.cache.keys()) h.view.stale.add(key);
	await h.draw();
	h.view.ask(drawn, "mcp:context7", { action: "mcp", op: "reconnect", name: "context7" }, { pending: "", ok: "", fail: "" }, h.cx);
	await flush();
	expect(h.writes).toHaveLength(1);
});

test("session view supports 1-click skill use, type filters, and jumping from failed MCP pill to issues filter", async () => {
	const h = host();
	h.local.set(`${ROOT}/dashboard/plugins/t1.json`, snapshot("s1", {
		mcp: [
			{ name: "context7", kind: "stdio", target: "npx", source: `${HOME}/.omo/agent/mcp.json`, enabled: true, removable: true, status: "connected" },
			{ name: "broken", kind: "http", target: "https://broken.local/mcp", source: `${HOME}/.omo/agent/mcp.json`, enabled: true, removable: true, status: "failed", error: "connection refused" },
		],
	}));
	h.setFocus("t1");
	await h.draw();
	await h.click("scope-session");
	const skillsText = await h.draw();
	expect(skillsText).toContain("herdr skill");
	expect(skillsText).toContain("1 failed");

	await h.click("skill-use-0");
	expect(h.writes).toHaveLength(1);
	expect(h.writes[0]).toStartWith(`${ROOT}/dashboard/requests/t1/`);

	await h.click("sf-prompt");
	const promptsOnly = await h.draw();
	expect(promptsOnly).toContain("/review");
	expect(promptsOnly).not.toContain("herdr skill");

	await h.click("plugins-failed-jump");
	const issues = await h.draw();
	expect(issues).toContain("broken");
	expect(issues).not.toContain("context7");
	expect(h.clicks.has("mcp-reconnect-1")).toBe(true);
});

test("plugins filters failed MCP in All machines, reconciles active/disabled counts, avoids stuck prompt filter and double empty states", async () => {
	const h = host();
	h.local.set(`${ROOT}/dashboard/plugins/t1.json`, snapshot("s1", {
		prompts: [],
		mcp: [
			{ name: "ok-srv", kind: "stdio", target: "npx", source: `${HOME}/.omo/agent/mcp.json`, enabled: true, status: "connected" },
			{ name: "conn-srv", kind: "stdio", target: "npx", source: `${HOME}/.omo/agent/mcp.json`, enabled: true, status: "connecting" },
			{ name: "dis-srv", kind: "http", target: "https://x.local/mcp", source: `${HOME}/.omo/agent/mcp.json`, enabled: false, status: "failed" },
			{ name: "bad-srv", kind: "http", target: "https://y.local/mcp", source: `${HOME}/.omo/agent/mcp.json`, enabled: true, status: "failed", error: "refused" },
		],
	}));
	h.setFocus("t1");
	const allSkills = await h.draw();
	expect(allSkills).toContain("1 failed");
	await h.click("plugins-failed-jump");
	const allIssues = await h.draw();
	expect(allIssues).toContain("bad-srv");
	expect(allIssues).not.toContain("ok-srv");
	expect(h.clicks.has("mcp-manage-session")).toBe(true);

	await h.click("mcp-manage-session");
	await h.draw();
	await h.click("mf-connected");
	const activeSession = await h.draw();
	expect(activeSession).toContain("ok-srv");
	expect(activeSession).toContain("conn-srv");
	expect(activeSession).toContain("Active\n2");

	h.view.view = "skills";
	h.view.skillFilter = "prompt";
	const skillsNoPrompts = await h.draw();
	expect(skillsNoPrompts).toContain("herdr skill");

	h.local.set(`${ROOT}/dashboard/plugins/t1.json`, snapshot("s1", { prompts: [], mcp: [] }));
	h.view.cache.clear();
	h.view.view = "mcp";
	h.view.mcpFilter = "all";
	const emptyMcp = await h.draw();
	expect(emptyMcp).toContain("No MCP servers configured yet");
	expect(emptyMcp).not.toContain("Nothing here in this session");
});
