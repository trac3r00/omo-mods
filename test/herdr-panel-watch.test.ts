import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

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

function host(options: { strandPaths?: boolean; props?: Record<string, unknown>; paths?: Record<string, unknown> } = {}) {
	let now = Date.UTC(2026, 11, 9);
	const files = new Map<string, string>();
	const reads: string[] = [];
	const watches: Watch[] = [];
	const sleeps: Sleep[] = [];
	const timers: ((cx: unknown) => void)[] = [];
	let notified = 0;
	const commands: string[] = [];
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
		focused: () => ({ space: "sp", tab: "tab", terminal: "t1", pane: "p1" }), panes: () => [{ terminal: "t1", tab: "tab", pane: "p1" }],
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
		timer: { every: (_ms: number, handler: (context: unknown) => void) => { timers.push(handler); }, after: () => {} },
		write_to_clipboard: () => {},
	};
	return {
		files, reads, watches, sleeps, drawn, cx, commands,
		get notified() { return notified; },
		advance(ms: number) { now += ms; },
		tick() { for (const handler of timers) handler(cx); },
		load<T>(file: string, name: string): T {
			const source = readFileSync(new URL(`../herdr-app/mods/${file}`, import.meta.url), "utf8")
				.replace(/^import [\s\S]*? from .*;\n/gm, "").replace(/^export (default )?/gm, "");
			return runInNewContext(`${source}\n${name}`, { ...stubs }) as T;
		},
		open: (folder: string) => watches.filter((w) => w.folder === folder && !w.settled),
	};
}

type Host = ReturnType<typeof host>;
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
