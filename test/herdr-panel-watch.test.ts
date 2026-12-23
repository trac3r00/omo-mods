import { busyCommand } from "../src/modules/runner/terminal.ts";
import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { panelSource } from "./herdr-panel-source.ts";

// Each omo data panel runs in node:vm against a fake Herdr host: folder watches, sleeps, timers and the clock are the
// test's to drive. Herdr's watchFolder (herdr.d.ts) rejects while 64 folders already wait, can reclaim an idle watch so
// it goes quiet, and sends a batch holding the folder itself for "refresh everything"; a host read can be stranded.

const HOME = "/home/me";
const ROOT = `${HOME}/.omo/agent/omo-mods`;
const QUIET_MS = 15_000;
const RETRY_MS = 5_000;
const LOAD_MS = 10_000;

type Watch = { folder: string; resolve: (paths: string[]) => void; reject: (error: Error) => void; cancelled: boolean; settled: boolean };
type Sleep = { ms: number; resolve: () => void };

/** Every chain of already-answered promises has run once one macrotask turn passes (microtasks drain first). */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function host(options: { strandPaths?: boolean; props?: Record<string, unknown>; paths?: Record<string, unknown>; shell?: boolean } = {}) {
	let now = Date.UTC(2026, 11, 9);
	const files = new Map<string, string>();
	const reads: string[] = [];
	const watches: Watch[] = [];
	const sleeps: Sleep[] = [];
	const timers: { ms: number; handler: (cx: unknown) => void }[] = [];
	let notified = 0;
	const commands: string[] = [];
	const launches: unknown[][] = [];
	const pane = { terminal: "t1", tab: "tab", pane: "p1", program: { shell: options.shell === true, key: "" }, app: "", status: "" };
	const clicks = new Map<string, (event: unknown, cx: unknown) => void>();
	let lastId = "";
	const fresh = () => JSON.stringify({ sessionId: "s1", statuses: {}, updatedAt: now, subagents: [{ id: "st_1", state: "running" }], slots: [], state: "running" });
	for (const kind of ["hud", "owners", "plugins", "bots", "roster", "agents", "jobs", "automations"]) files.set(`${ROOT}/dashboard/${kind}/t1.json`, fresh());
	// A finished agent: a running one's feed is also polled every 1.5 s (omo-agent-view POLL_MS), which is not the watch.
	files.set(`${ROOT}/dashboard/feeds/st_1.json`, JSON.stringify({ state: "done", events: [] }));
	for (const name of ["snapshot", "state", "routing", "status"]) files.set(`${ROOT}/usage/${name}.json`, JSON.stringify({ accounts: [] }));
	const readTextFile = (path: string): Promise<string> => {
		if (path.endsWith("/paths.json")) return options.strandPaths ? new Promise<string>(() => {}) : Promise.resolve(JSON.stringify({ dataDir: ROOT, ...options.paths }));
		reads.push(path);
		const text = files.get(path);
		return text === undefined ? Promise.reject(new Error("missing")) : Promise.resolve(text);
	};
	const watchFolder = (folder: string) => {
		let entry!: Watch;
		const promise = new Promise<string[]>((resolve, reject) => {
			entry = { folder, cancelled: false, settled: false, resolve: (paths) => { entry.settled = true; resolve(paths); }, reject: (error) => { entry.settled = true; reject(error); } };
		});
		watches.push(entry);
		return Object.assign(promise, { cancel: () => { entry.cancelled = true; entry.resolve([]); } });
	};
	// Builders: every call chains; `when` runs its branch; strings handed to `child` are kept as the drawn text.
	const drawn: string[] = [];
	const node = (): unknown => new Proxy(() => {}, {
		get: (_t, key) => (key === "then" ? undefined : (...args: unknown[]) => {
			if (key === "id") lastId = String(args[0]);
			if (key === "on_click" && typeof args[0] === "function") clicks.set(lastId, args[0] as (event: unknown, cx: unknown) => void);
			if (key === "when" && args[0] && typeof args[1] === "function") (args[1] as (el: unknown) => unknown)(chain);
			for (const arg of args) if (typeof arg === "string" && (key === "child" || key === "html")) drawn.push(arg);
			return chain;
		}),
		apply: () => chain,
	});
	const chain = node();
	const builder = (...args: unknown[]) => { for (const arg of args) if (typeof arg === "string") drawn.push(arg); return chain; };
	const stubs: Record<string, unknown> = {
		View: class {}, div: builder, svg: builder, image: builder, v_flex: builder, h_flex: builder, v_virtual_list: builder, Scrollbar: builder,
		TextView: { html: builder }, Input: { new: builder }, InputState: { new: () => ({ on() {}, value: () => "", set_value() {} }) },
		TextareaState: { new: () => ({ on() {}, value: () => "", set_value() {} }) }, Textarea: { new: builder },
		VirtualListScrollHandle: { new: () => ({ release() {} }) },
		appHome: () => `${HOME}/.config/herdr-app`, home: () => HOME, readTextFile, watchFolder,
		exec: async (command: string) => { commands.push(command); return { code: 1, stdout: "", stderr: "" }; }, run: () => null,
		appRun: (...args: unknown[]) => { launches.push(args); return null; },
		focused: () => ({ space: "sp", tab: "tab", terminal: "t1", pane: "p1" }), panes: () => [pane],
		agents: () => [{ address: "t1", status: "working", tab: "tab", space: "sp" }], terminals: () => [], spaces: () => [], layout: () => ({}),
		props: () => options.props ?? {}, checking: () => false, window: () => ({ visible: true }), appWindow: () => ({ visible: true }), settings: () => ({}),
		theme: () => new Proxy({}, { get: () => "#111111" }), nextCommand: () => new Promise(() => {}),
		shared: () => null, setShared: () => null, setAgentOrder: () => null, openOverlay: () => null, closeOverlay: () => null,
		setBadge: () => null, notify: () => null, writeTextFile: async () => null, pickFiles: async () => [],
		localStorage: { getItem: () => null, setItem: () => {} }, console,
		Date: class extends Date { static now() { return now; } },
	};
	const cx = {
		spawn: (run: (context: unknown) => Promise<unknown>) => { void run(cx).catch(() => {}); },
		notify: () => { notified++; },
		sleep: (ms = 0) => new Promise<void>((resolve) => { sleeps.push({ ms, resolve }); }),
		timer: { every: (ms: number, handler: (context: unknown) => void) => { timers.push({ ms, handler }); }, after: () => {} },
		write_to_clipboard: () => {},
	};
	return {
		files, reads, watches, sleeps, drawn, cx, commands, clicks, launches, pane, stubs,
		get notified() { return notified; },
		advance(ms: number) { now += ms; },
		tick(period?: number) { for (const { ms, handler } of timers) if (period === undefined || ms === period) handler(cx); },
		load<T>(file: string, name: string, overrides: Record<string, unknown> = {}): T {
			const source = panelSource(file);
			return runInNewContext(`${source}\n${name}`, { ...stubs, ...overrides }) as T;
		},
		open: (folder: string) => watches.filter((w) => w.folder === folder && !w.settled),
	};
}

type Host = ReturnType<typeof host>;

test("remote reads use the file API, falling back only for oversized or unsupported reads", async () => {
	const h = host();
	const root = ".omo/agent/omo-mods/dashboard/hud";
	const core = { hc: async (args: string[]) => {
		expect(args.slice(0, -1)).toEqual(["file", "read", "--on", "mac", "--"]);
		if (args.at(-1)?.endsWith("/large.json")) return { code: 1, stderr: "file too large" };
		if (args.at(-1)?.endsWith("/old.json")) return { code: 1, stderr: "unrecognized subcommand" };
		if (args.at(-1)?.endsWith("/private.json")) return { code: 1, stderr: "permission denied" };
		return args.at(-1)?.endsWith("/t1.json") ? { code: 0, stdout: "native" } : { code: 3, stderr: "no file" };
	} };
	const exec = async (cmd: string, args: string[], { on }: { on: string }) => {
		h.commands.push(cmd);
		return { code: 0, stdout: `${on}/${args[0]}` };
	};
	const read = h.load<(path: string, on: string) => Promise<string | null>>("omo-session/main.js", "remoteText", { core, exec });
	expect(await read(`${root}/t1.json`, "mac")).toBe("native");
	expect(await read(`${root}/gone.json`, "mac")).toBeNull();
	expect(await read(`${root}/private.json`, "mac")).toBeNull();
	expect(h.commands).toEqual([]);
	expect(await read(`${root}/large.json`, "mac")).toBe(`mac/${root}/large.json`);
	expect(await read(`${root}/old.json`, "mac")).toBe(`mac/${root}/old.json`);
});

test("remote session starts independent reads together and refreshes on refocus without a timer", async () => {
	const h = host();
	const remote = { ...h.pane, app: "omo", terminal: "mac/t7", tab: "mac/tab" };
	let focus = remote;
	let sessionId = "first";
	const core = { hc: async (args: string[]) => {
		const path = args.at(-1)!;
		h.reads.push(path);
		return { code: 0, stdout: JSON.stringify({ sessionId: path.includes("/owners/") ? "other" : sessionId, updatedAt: Date.UTC(2026, 11, 9) }) };
	} };
	const Panel = h.load<any>("omo-session/main.js", "OmoSession", { core, focused: () => focus, panes: () => [remote, h.pane] });
	const view = Object.create(Panel.prototype);
	view.init({}, h.cx);
	await flush();
	view.pick(h.cx);
	view.pick(h.cx);
	expect(h.reads.filter(path => path.endsWith("/t7.json")).map(path => path.split("/").at(-2)).sort()).toEqual(["hud", "owners", "plugins"]);
	await flush();
	expect(view.pick(h.cx)).toMatchObject({ hud: { sessionId }, owner: null, plugins: { sessionId } });
	focus = h.pane;
	view.pick(h.cx);
	focus = remote;
	sessionId = "second";
	view.pick(h.cx);
	await flush();
	expect(view.pick(h.cx)).toMatchObject({ hud: { sessionId }, owner: null, plugins: { sessionId } });
});
type Panel = { file: string; name: string; folders: string[]; props?: Record<string, unknown>; start: (h: Host) => unknown; show: (view: any, h: Host) => void; watched: string };

const pickPanel = (file: string, name: string, watched = "hud"): Panel => ({
	file, name, folders: [`${ROOT}/dashboard`], watched: `${ROOT}/dashboard/${watched}/t1.json`,
	start: (h) => { const Panel = h.load<any>(file, name); const view = Object.create(Panel.prototype); view.init({}, h.cx); return view; },
	show: (view, h) => view.pick(h.cx),
});
const PANELS: Panel[] = [
	pickPanel("omo-session/main.js", "OmoSession"),
	pickPanel("omo-agents/main.js", "OmoAgents"),
	pickPanel("omo-plugins/main.js", "OmoPlugins", "plugins"),
	{
		file: "omo-bots/session.js", name: "Session", folders: [`${ROOT}/dashboard`], watched: `${ROOT}/dashboard/bots/t1.json`,
		start: (h) => { const Session = h.load<any>("omo-bots/session.js", "Session"); return new Session(h.cx); },
		show: (view, h) => view.pick(h.cx),
	},
	{
		file: "omo-agent-view/main.js", name: "OmoAgentView", folders: [`${ROOT}/dashboard`], watched: `${ROOT}/dashboard/feeds/st_1.json`, props: { taskId: "st_1", owner: "t1" },
		start: (h) => { const Panel = h.load<any>("omo-agent-view/main.js", "OmoAgentView"); const view = Object.create(Panel.prototype); view.init({}, h.cx); return view; },
		show: () => {},
	},
	{
		file: "omo-quota/main.js", name: "OmoQuota", folders: [`${ROOT}/usage`, `${ROOT}/..`], watched: `${ROOT}/usage/snapshot.json`,
		start: (h) => { const Panel = h.load<any>("omo-quota/main.js", "OmoQuota"); const view = Object.create(Panel.prototype); view.init({}, h.cx); return view; },
		show: () => {},
	},
	{
		file: "omo-sidebar-agents/main.js", name: "Agents", folders: [`${ROOT}/dashboard/roster`, `${ROOT}/dashboard/hud`], watched: `${ROOT}/dashboard/hud/t1.json`,
		start: (h) => { const Panel = h.load<any>("omo-sidebar-agents/main.js", "Agents"); const view = Object.create(Panel.prototype); view.init({}, h.cx); return view; },
		show: (view, h) => { view.readHud("t1", h.cx); view.readRoster("t1", h.cx); },
	},
];

async function started(panel: Panel, options: { strandPaths?: boolean; paths?: Record<string, unknown> } = {}) {
	const h = host({ ...options, props: panel.props });
	const view = panel.start(h);
	await flush();
	// A file read after another one (a session's owner after its hud) shows up on a later draw: draw until reads stop.
	for (let draws = 0, seen = -1; seen !== h.reads.length && draws < 10; draws++) {
		seen = h.reads.length;
		panel.show(view, h);
		await flush();
	}
	return { h, view };
}

test("OmO hides memory history and status without hiding the session goal", async () => {
	const { h, view } = await started(PANELS[0]!);
	const panel = view as any;
	panel.pick = () => ({ address: "t1", id: "t1", hud: {
		sessionId: "s1", statuses: { memory: "mem:private" },
		memory: { status: "mem:private", saves: [{ at: Date.now(), subject: "private save" }] },
		goal: { objective: "Ship safely", status: "active" },
	} });
	h.drawn.length = 0;
	panel.render(h.cx);
	expect(h.drawn.join("\n")).toContain("Ship safely");
	expect(h.drawn.join("\n")).not.toMatch(/MEMORY|mem:private|private save/);
});

test("Agents submits once to its parent, opens a child and expands only its own jobs", async () => {
	const h = host({});
	let rendering = false;
	const writes: { action: string; op: string; sessionId?: string; taskId?: string }[] = [];
	const Panel = h.load<any>("omo-agents/main.js", "OmoAgents", {
		InputState: { new: () => {
			if (rendering) throw new Error("Herdr cannot create input state during render");
			let value = "";
			return { on() {}, value: () => value, set_value(next: string) { value = next; } };
		} },
		writeTextFile: async (_path: string, text: string) => { writes.push(JSON.parse(text)); },
	});
	const panel = new Panel();
	panel.init({}, h.cx);
	const found = { address: "t1", id: "t1", on: null, roster: { sessionId: "s1", subagents: [{ id: "st_child", state: "running" }] },
		jobs: { sessionId: "s1", jobs: [{ kind: "monitor", id: "watch-42", description: "Observe build", startedAt: Date.now() }] } };
	panel.pick = () => found;
	const draw = () => {
		rendering = true;
		try { panel.render(h.cx); } finally { rendering = false; }
	};
	draw();
	panel.draft.input.set_value("Check build");
	h.clicks.get("spawn-agent")!(null, h.cx);
	h.clicks.get("spawn-agent")!(null, h.cx);
	h.clicks.get("sa-st_child")!(null, h.cx);
	await flush();
	expect(writes).toMatchObject([
		{ action: "agent", op: "spawn", sessionId: "s1", text: "Check build" },
		{ action: "agent", op: "open", taskId: "st_child" },
	]);
	h.clicks.get("bg-job-0")!(null, h.cx);
	panel.render(h.cx);
	expect(h.drawn.join("\n")).toContain("watch-42");
	found.roster.sessionId = "s2";
	h.drawn.length = 0;
	draw();
	await flush();
	draw();
	expect(h.drawn.join("\n")).not.toMatch(/watch-42|Observe build/);
	expect(panel.draft.input.value()).toBe("");
});

async function rereads(panel: Panel, h: Host, view: unknown, action: () => void | Promise<void>): Promise<number> {
	const before = h.reads.filter((path) => path === panel.watched).length;
	await action();
	await flush();
	panel.show(view, h);
	await flush();
	return h.reads.filter((path) => path === panel.watched).length - before;
}

test.each(PANELS.map((p) => [p.file, p] as const))("%s reads everything again and watches again after a watch is refused", async (_file, panel) => {
	const { h, view } = await started(panel);
	for (const folder of panel.folders) expect(h.open(folder)).toHaveLength(1);
	expect(await rereads(panel, h, view, () => { for (const w of [...h.watches]) w.reject(new Error("64 folders already wait")); })).toBeGreaterThan(0);
	const retries = h.sleeps.filter((s) => s.ms === RETRY_MS);
	expect(retries).toHaveLength(panel.folders.length);
	for (const s of retries) s.resolve();
	await flush();
	for (const folder of panel.folders) expect(h.watches.filter((w) => w.folder === folder)).toHaveLength(2);
});

test.each(PANELS.map((p) => [p.file, p] as const))("%s reads everything again for a batch that holds the watched folder", async (_file, panel) => {
	const { h, view } = await started(panel);
	expect(await rereads(panel, h, view, () => { for (const folder of panel.folders) h.open(folder)[0]?.resolve([folder]); })).toBeGreaterThan(0);
	for (const folder of panel.folders) expect(h.open(folder)).toHaveLength(1);
});

// Windows watchers report canonical paths: extended-length prefix, backslashes, and a parent watch without its `x/..`.
test.each(PANELS.map((p) => [p.file, p] as const))("%s reads everything again for a Windows extended-length batch naming the watched folder", async (_file, panel) => {
	const { h, view } = await started(panel);
	const canonical = (folder: string) => `\\\\?\\${folder.replace(/\/[^/]+\/\.\.$/, "").replaceAll("/", "\\")}`;
	expect(await rereads(panel, h, view, () => { for (const folder of panel.folders) h.open(folder)[0]?.resolve([canonical(folder)]); })).toBeGreaterThan(0);
	for (const folder of panel.folders) expect(h.open(folder)).toHaveLength(1);
});

test.each(PANELS.map((p) => [p.file, p] as const))("%s re-arms a watch that heard nothing for 15 s and reads everything again", async (_file, panel) => {
	const { h, view } = await started(panel);
	const first = panel.folders.map((folder) => h.open(folder)[0]);
	expect(await rereads(panel, h, view, () => { h.advance(QUIET_MS - 1); h.tick(); })).toBe(0);
	expect(await rereads(panel, h, view, () => { h.advance(1); h.tick(); })).toBeGreaterThan(0);
	for (const watch of first) expect(watch?.cancelled).toBe(true);
	for (const s of h.sleeps.filter((s) => s.ms === 0)) s.resolve();
	await flush();
	for (const folder of panel.folders) expect(h.open(folder)).toHaveLength(1);
});

test.each(PANELS.map((p) => [p.file, p] as const))("%s leaves a batch of another file's change to that file alone", async (_file, panel) => {
	const { h, view } = await started(panel);
	expect(await rereads(panel, h, view, () => { for (const folder of panel.folders) h.open(folder)[0]?.resolve([`${folder}/someone-else.json`]); })).toBe(0);
});

test.each(PANELS.map((p) => [p.file, p] as const))("%s still watches the usual folder when paths.json is never answered", async (_file, panel) => {
	const { h } = await started(panel, { strandPaths: true });
	expect(h.watches).toHaveLength(0);
	// omo-agent-view looks in two paths.json files, one after the other.
	for (let gaveUp = 0; gaveUp < 2 && !h.watches.length; gaveUp++) {
		for (const s of h.sleeps.filter((s) => s.ms === LOAD_MS)) s.resolve();
		await flush();
	}
	for (const folder of panel.folders) expect(h.open(folder)).toHaveLength(1);
});

// The quiet-watch refresh re-reads every few seconds: a read that finds what is shown must not redraw the window.
test.each(["omo-session/main.js:OmoSession", "omo-agents/main.js:OmoAgents", "omo-plugins/main.js:OmoPlugins", "omo-bots/session.js:Session", "omo-sidebar-agents/main.js:Agents"])("%s redraws only for a read that found something new", async (spec) => {
	const [file = "", name = ""] = spec.split(":");
	const panel = PANELS.find((p) => p.file === file && p.name === name);
	if (!panel) throw new Error(`no panel ${spec}`);
	const { h, view } = await started(panel);
	const marked = h.notified;
	expect(await rereads(panel, h, view, () => { h.open(panel.folders.find((folder) => panel.watched.startsWith(`${folder}/`)) ?? "")[0]?.resolve([panel.watched]); })).toBe(1);
	// One redraw marks the file for a fresh read; the read itself found the same bytes and draws nothing.
	expect(h.notified - marked).toBe(1);
	h.files.set(panel.watched, JSON.stringify({ ...JSON.parse(h.files.get(panel.watched) ?? "{}"), now: "working" }));
	const changed = h.notified;
	expect(await rereads(panel, h, view, () => { h.open(panel.folders.find((folder) => panel.watched.startsWith(`${folder}/`)) ?? "")[0]?.resolve([panel.watched]); })).toBe(1);
	expect(h.notified - changed).toBe(2);
});

test.each(PANELS.filter(p => /^(omo-(session|agents|plugins|bots|sidebar-agents))\//.test(p.file)).map(p => [p.file, p] as const))("%s accepts backslash watch paths and coalesces changes before a draw", async (_file, panel) => {
	const { h, view } = await started(panel);
	const folder = panel.folders.find(f => panel.watched.startsWith(`${f}/`))!;
	const marked = h.notified;
	for (let i = 0; i < 10; i++) {
		h.open(folder)[0]?.resolve([panel.watched.replaceAll("/", "\\")]);
		await flush();
	}
	expect(h.notified - marked).toBe(1);
	expect(await rereads(panel, h, view, () => {})).toBe(1);
});

const remotePanels = PANELS.filter(p => /^omo-(session|agents|plugins|quota)\//.test(p.file)).map(p => [p.file, p] as const);

test.each(remotePanels)("%s identifies a live iMac with no publisher and recovers when its dashboard appears", async (_file, panel) => {
	const h = host();
	const remote = { space: "imac/sp", tab: "imac/tab", pane: "imac/p5", terminal: "imac/t5", app: "omo", status: "working", cwd: "/Users/remote" };
	let connected = false, published = false;
	const reads: string[] = [];
	const snapshot = (name: string) => JSON.stringify({
		sessionId: name, updatedAt: Date.UTC(2026, 11, 9), provider: "test", account: { provider: "test", name },
		statuses: {}, subagents: [], skills: [], mcp: [], prompts: [],
	});
	h.files.set(`${ROOT}/dashboard/hud/t1.json`, snapshot("local"));
	h.stubs.focused = () => connected ? remote : h.pane;
	h.stubs.panes = () => [h.pane, remote];
	h.stubs.terminals = () => [{ address: remote.terminal, foreground: { argv: ["bun", "cli.js"] }, report: { app: "omo" } }];
	h.stubs.exec = async (cmd: string, args: string[], options?: { on?: string }) => {
		if (cmd === "cat") {
			reads.push(`${options?.on}:${args[0]}`);
			if (published && options?.on === "imac" && /^\.omo\/agent\/omo-mods\/dashboard\/\w+\/t5\.json$/.test(args[0] ?? "")) {
				return { code: 0, stdout: snapshot("remote"), stderr: "" };
			}
		}
		return { code: 1, stdout: "", stderr: "not found" };
	};
	const view = panel.start(h) as { render(cx: Host["cx"]): void; pick(cx: Host["cx"]): unknown };
	await flush();
	view.pick(h.cx);
	await flush();
	connected = true;
	const first = view.pick(h.cx);
	if (panel.name !== "OmoQuota") expect(first).toMatchObject({ address: "imac/t5", report: { status: "working" } });
	await flush();
	h.drawn.length = 0;
	view.render(h.cx);
	const text = h.drawn.join(" ");
	expect(text).toContain("imac/t5");
	expect(text).toContain("omo-mods");
	expect(text).not.toContain("local · this session");
	expect(reads).toContain(`imac:.omo/agent/omo-mods/dashboard/${panel.name === "OmoPlugins" ? "plugins" : "hud"}/t5.json`);

	published = true;
	h.advance(5000);
	h.tick(3000);
	h.tick(5000);
	view.pick(h.cx);
	await flush();
	const result = view.pick(h.cx);
	expect(result).toMatchObject(panel.name === "OmoQuota" ? { on: "imac", name: "remote" }
		: { on: "imac", id: "t5", [panel.name === "OmoPlugins" ? "plugins" : "hud"]: { sessionId: "remote" } });
});

test.each(remotePanels)("%s never borrows the underlying local tab for a remote layout terminal", async (_file, panel) => {
	const h = host();
	const address = "192.168.100.84/t5";
	const focus = { tab: "tab", space: "sp", pane: null, terminal: address, cwd: "/work" };
	h.stubs.focused = () => focus;
	h.stubs.terminals = () => [{ address, report: { app: "omo", msg: "On iMac" }, status: "working", cwd: focus.cwd }];
	h.files.set(`${ROOT}/dashboard/hud/t1.json`, JSON.stringify({ updatedAt: Date.UTC(2026, 11, 9), provider: "test", account: { provider: "test", name: "local" } }));
	const view = panel.start(h) as { pick(cx: Host["cx"]): unknown };
	await flush();
	view.pick(h.cx);
	await flush();
	const found = view.pick(h.cx);
	if (panel.name === "OmoQuota") expect(found).toBeNull();
	else expect(found).toMatchObject({ address, on: "192.168.100.84", report: { message: "On iMac", status: "working" } });
});

test("a runner space recorded after the first draw appears on the next remote tick, without a dashboard file", async () => {
	const { h, view } = await started(PANELS[0]!);
	const v = view as any;
	const jobId = "abcdef12-3456-7890-abcd-ef1234567890";
	h.files.set(`${ROOT}/runner/spaces.json`, JSON.stringify([{ paneId: "t1", workspaceId: "sp", runner: "runner-2", jobId, handoffId: jobId, remoteDir: "/work/alpha", openedAt: Date.UTC(2026, 11, 9) }]));
	h.advance(3000);
	h.tick(3000);
	v.pick(h.cx);
	await flush();
	v.render(h.cx);
	expect(h.drawn).toContain("runner-2");
	expect(h.drawn).toContain("Starting");
	expect(h.drawn).not.toContain("No OmO session in this tab");
	expect(h.commands).not.toContain("ssh");
});

test("direct SSH and local sessions use the identical OmO panel, including the picker, goal, folds and copy", async () => {
	const { h, view } = await started(PANELS[0]!);
	const v = view as any;
	const hud = { sessionId: "s9", host: "worker-09", cwd: "/work/한 글", provider: "cpa", model: "astra:medium", now: "waiting for your answer",
		context: { tokens: 100, window: 400, percent: 25 }, totals: { input: 3, output: 10, cacheRead: 2, cacheWrite: 0, requests: 11 },
		todos: [{ name: "Plan", tasks: [{ content: "Scope", status: "completed" }] },
			{ name: "Verify", tasks: [{ content: "Check <output> & logs", status: "in_progress" }] }],
		goal: { objective: "Ship safely", status: "active" } };
	const base = { address: "launcher/t8", on: "launcher", id: "s9", hud, plugins: { models: [{ provider: "cpa", id: "astra" }] } };
	const ssh = { ...base, via: "worker-09", job: { runner: hud.host, jobId: "s9", cwd: hud.cwd, state: "running" }, report: { ssh: true, status: "blocked" } };
	const draw = (found: object) => {
		v.pick = () => found;
		h.drawn.length = 0;
		h.clicks.clear();
		v.render(h.cx);
		return [...h.drawn];
	};
	const local = draw(base);
	expect(local).toContain("<span>omo://launcher/session/s9</span>");
	const remote = draw(ssh);
	// The selectable text's key must also change so a selection cannot follow a different route.
	const refKey = (line: string) => line.startsWith("fv-Session Ref-");
	expect(remote.find(refKey)).not.toBe(local.find(refKey));
	expect(remote.filter(line => !refKey(line))).toEqual(local.filter(line => !refKey(line))
		.map(line => line.replace("omo://launcher/session/s9", "omo://launcher/worker-09/session/s9")));
	for (const text of ["OmO", "cpa", "astra:medium", "waiting for your answer", "CONTEXT", "25%", "REQUESTS", "11", "CACHE HIT", "TOKENS", "TODOS", "1/2 · 50%", "Plan", "Verify", "GOAL", "Directory", "Session ID"]) {
		expect(h.drawn).toContain(text);
	}
	const text = h.drawn.join("\n");
	expect(text).toContain("Check &lt;output&gt; &amp; logs");
	expect(text).not.toMatch(/Read-only|LAST REPLY|Runner/);
	const copied: string[] = [];
	h.clicks.get("field-Session ID")?.(null, { ...h.cx, write_to_clipboard: (s: string) => copied.push(s) });
	h.clicks.get("field-Session Ref")?.(null, { ...h.cx, write_to_clipboard: (s: string) => copied.push(s) });
	expect(copied).toEqual(["s9", "omo://launcher/worker-09/session/s9"]);
	h.clicks.get("phase-head-0")?.(null, h.cx);
	h.clicks.get("model-toggle")?.(null, h.cx);
	expect(draw(ssh).join("\n")).toContain("Scope");
	expect(v.picker).toBe(true);
});

test("Session Ref below Session ID follows the launcher, not the worker hostname, login or terminal", async () => {
	const { h, view } = await started(PANELS[0]!);
	const v = view as any;
	v.cache.set("host|hostname|", "cms-mbp");
	const draw = (found: object) => {
		v.pick = () => ({ address: "t1", id: "t1", ...found });
		h.drawn.length = 0;
		v.render(h.cx);
		return h.drawn;
	};
	const hud = { host: "cms-mbp.local", sessionId: "s1" };
	const local = draw({ hud });
	expect(local.filter(text => ["Session ID", "Session Ref", "Last run"].includes(text))).toEqual(["Session ID", "Session Ref", "Last run"]);
	expect(local).toContain("<span>omo://cms-mbp/session/s1</span>");
	expect(draw({ on: "cms-desktop", hud: { host: "PC" }, owner: { sessionId: "s2" } })).toContain("<span>omo://cms-desktop/session/s2</span>");
	expect(draw({ via: "user@10.0.0.1", runnerName: "worker 08", hud: { host: "node", sessionId: "s3" } })).toContain("<span>omo://cms-mbp/worker%2008/session/s3</span>");
	expect(draw({ hud: { host: "PC" } })).not.toContain("Session Ref");
});

test("a collected job shows its exit code, with no fabricated progress or stale live status", async () => {
	const { h, view } = await started(PANELS[0]!);
	const v = view as any;
	v.pick = () => ({ address: "launcher/t1", on: "launcher", id: "handoff-j", job: { runner: "worker", jobId: "j", cwd: "/sandbox/work/repo",
		state: "failed", exitCode: 7, todo: { done: 0, total: 0 } }, report: { status: "working", message: "still running" } });
	h.drawn.length = 0;
	v.render(h.cx);
	for (const text of ["Failed", "Exit 7", "Job ID", "Directory"]) expect(h.drawn).toContain(text);
	expect(h.drawn).toContain("<span>omo://launcher/worker/job/j</span>");
	expect(h.drawn.join("\n")).not.toMatch(/TODOS|LAST REPLY|still running|NaN|undefined|0\/0/);
});

test("identical local runner metadata does not repaint the window on every remote tick", async () => {
	const { h } = await started(PANELS[0]!);
	const before = h.notified;
	h.advance(3000);
	h.tick(3000);
	await flush();
	expect(h.notified - before).toBe(0);
});

test("a changed HUD during the first read schedules the new value, not a second concurrent load", async () => {
	const h = host();
	const panel = PANELS[0]!;
	const view = panel.start(h) as any;
	await flush();
	const file = "dashboard/hud/t1.json";
	let release!: (value: unknown) => void;
	let calls = 0;
	const load = () => {
		calls++;
		return new Promise(resolve => { release = resolve; });
	};
	view.cached("file", file, null, load, h.cx);
	h.open(`${ROOT}/dashboard`)[0]?.resolve([`${ROOT}/${file}`]);
	await flush();
	view.cached("file", file, null, load, h.cx);
	expect(calls).toBe(1);
	release({ sessionId: "old" });
	await flush();
	view.pick(h.cx);
	await flush();
	expect(view.pick(h.cx).hud.sessionId).toBe("s1");
});

test("after restart a shell can reopen its saved session once, without sending input to the shell", async () => {
	const h = host({ shell: true });
	const file = "C:\\Users\\한 글\\a & b.jsonl";
	h.files.set(`${ROOT}/dashboard/resume/t1.json`, JSON.stringify({ terminal: "t1", tab: "tab", space: "sp", sessionId: "s1", sessionFile: file, cwd: "C:\\Work tree" }));
	const view = PANELS[0]!.start(h) as any;
	await flush();
	for (let i = 0; i < 3; i++) { view.render(h.cx); await flush(); }
	expect(h.launches).toEqual([]);
	const click = h.clicks.get("resume-session");
	expect(click).toBeDefined();
	click!(null, h.cx);
	click!(null, h.cx);
	expect(h.launches).toEqual([["tab.new", { space: "sp", folder: "C:\\Work tree", argv: ["omo", "--session", file] }]]);
});

test.each([{ tab: "other" }, { sessionFile: "bad.jsonl" }, { sessionFile: "/tmp/wrong\n.jsonl" }, { terminal: "t2" }])("a shell ignores a mismatched or malformed recovery pointer %j", async patch => {
	const h = host({ shell: true });
	h.files.set(`${ROOT}/dashboard/resume/t1.json`, JSON.stringify({ terminal: "t1", tab: "tab", space: "sp", sessionId: "s1", sessionFile: "/s/a.jsonl", cwd: "/work", ...patch }));
	const view = PANELS[0]!.start(h) as any;
	await flush();
	for (let i = 0; i < 3; i++) { view.render(h.cx); await flush(); }
	expect(h.clicks.has("resume-session")).toBe(false);
});

test.each(["sp", ""])("a busy runner job keeps its card while its terminal reports work (workspace %j)", async workspaceId => {
	const h = host({ shell: true });
	const now = Date.UTC(2026, 11, 9);
	h.files.set(`${ROOT}/runner/spaces.json`, JSON.stringify([{ paneId: "t1", workspaceId, runner: "worker", jobId: "j7", handoffId: "j7", remoteDir: "/work/repo", openedAt: now - 60_000 }]));
	h.pane.app = /app=([^:]+)/.exec(busyCommand("worker"))![1]!;
	h.pane.status = "working";
	const view = PANELS[0]!.start(h) as any;
	await flush();
	view.pick(h.cx);
	await flush();
	expect(view.pick(h.cx)?.job).toMatchObject({ jobId: "j7", runner: "worker" });
});

test("a collected runner yields to the next local OmO and its restored shell on the same terminal", async () => {
	const h = host({ shell: true });
	const now = Date.UTC(2026, 11, 9);
	const space = { paneId: "t1", workspaceId: "sp", runner: "worker", jobId: "j7", handoffId: "j7", remoteDir: "/work/repo", openedAt: now - 60_000 };
	h.files.set(`${ROOT}/runner/spaces.json`, JSON.stringify([space]));
	h.files.set(`${ROOT}/runner/jobs/j7/result/handoff.json`, JSON.stringify({ id: "j7", cwd: space.remoteDir, state: "ended", exitCode: 0, updatedAt: now - 50_000 }));
	const resume = `${ROOT}/dashboard/resume/t1.json`;
	const saved = { terminal: "t1", tab: "tab", space: "sp", sessionFile: "/s/work.jsonl", cwd: "/work", sessionId: "s1" };
	h.files.set(resume, JSON.stringify({ ...saved, updatedAt: now - 120_000 }));
	const view = PANELS[0]!.start(h) as any;
	const draw = async () => { view.pick(h.cx); await flush(); return view.pick(h.cx); };
	await flush();
	await draw();
	expect((await draw()).job.state).toBe("completed");
	h.pane.program = { key: "omo", shell: false };
	h.pane.app = "omo";
	h.pane.status = "working";
	expect((await draw()).hud.sessionId).toBe("s1");
	h.files.set(resume, JSON.stringify({ ...saved, updatedAt: now }));
	h.open(`${ROOT}/dashboard`)[0]?.resolve([resume]);
	await flush();
	h.pane.program = { key: "shell", shell: true };
	h.pane.app = h.pane.status = "";
	expect((await draw()).resume.sessionFile).toBe(saved.sessionFile);
});

test("the session builds model rows only when the picker is expanded", async () => {
	const { h, view } = await started(PANELS[0]!);
	const v = view as any;
	const found = v.pick(h.cx);
	found.plugins.models = Array.from({ length: 200 }, (_, i) => ({ provider: "test", id: `model-${i}` }));
	found.plugins.current = { provider: "test" };
	const draw = () => {
		h.drawn.length = 0;
		v.render(h.cx);
		return h.drawn.filter(s => s.startsWith("model-")).length;
	};
	expect(draw()).toBe(0);
	v.togglePicker();
	expect(draw()).toBe(150);
});

// A stranded host read leaves the sidebar's key loading; it is read again once LOAD_MS has passed.
test("omo-sidebar-agents reads a hud again when an earlier read never answered", async () => {
	const panel = PANELS.find((p) => p.file === "omo-sidebar-agents/main.js");
	if (!panel) throw new Error("no sidebar");
	const { h, view } = await started(panel);
	const hud = `${ROOT}/dashboard/hud/t2.json`;
	h.files.set(hud, h.files.get(`${ROOT}/dashboard/hud/t1.json`) ?? "");
	const count = () => h.reads.filter((path) => path === hud).length;
	const original = (view as any).readData.bind(view);
	let dropped = false;
	(view as any).readData = (rel: string, on: string | null) => {
		if (!dropped && rel.endsWith("/t2.json")) { dropped = true; h.reads.push(hud); return new Promise(() => {}); }
		return original(rel, on);
	};
	(view as any).readHud("t2", h.cx);
	await flush();
	expect(count()).toBe(1);
	expect((view as any).readHud("t2", h.cx)).toBeNull();
	h.advance(LOAD_MS + 1);
	(view as any).readHud("t2", h.cx);
	await flush();
	expect(count()).toBe(2);
	expect((view as any).readHud("t2", h.cx)?.sessionId).toBe("s1");
});

// The live panel kept "copied ✓" on Session ID after the tab's OmO started a new session.
test("omo-session's copied mark belongs to the value copied, not the field", async () => {
	const panel = PANELS[0];
	if (!panel) throw new Error("no omo-session");
	const { h, view } = await started(panel);
	const v = view as any;
	const draw = () => { h.drawn.length = 0; v.render(h.cx); return h.drawn; };
	v.copied = "Session ID\ns1";
	expect(draw()).toContain("copied ✓");
	v.copied = "Session ID\nan-earlier-session";
	expect(draw()).not.toContain("copied ✓");
	expect(draw()).toContain("Session ID");
});

// ~/.omo/agent holds every session's files, so root batches can come often there; each pins read runs the CLI.
test("omo-quota reads pins again for a root batch of the OmO folder at most once per 15 s", async () => {
	const panel = PANELS.find((p) => p.file === "omo-quota/main.js");
	if (!panel) throw new Error("no quota");
	const { h } = await started(panel, { paths: { cliPath: "/omo-mods.js", bunPath: "/bun" } });
	const pins = () => h.commands.filter((command) => command === "/bun").length;
	const agent = `${ROOT}/..`;
	const atStart = pins();
	expect(atStart).toBe(1);
	h.open(agent)[0]?.resolve([agent]);
	await flush();
	expect(pins()).toBe(atStart);
	h.advance(QUIET_MS);
	h.open(agent)[0]?.resolve([agent]);
	await flush();
	expect(pins()).toBe(atStart + 1);
	h.open(agent)[0]?.resolve([`${HOME}/.omo/agent/auth.json`]);
	await flush();
	expect(pins()).toBe(atStart + 2);
});
