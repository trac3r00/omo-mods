import { expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { panelSource } from "./herdr-panel-source.ts";

const THEME = {
	chrome: "#121419",
	canvas: "#0d0f13",
	surface: "#1b1e25",
	popover: "#20242c",
	raised: "#282d37",
	hover: "#ffffff10",
	selected: "#3f7fe82e",
	border: "#ffffff1c",
	input: "#ffffff30",
	foreground: "#eef0f4",
	muted: "#a3a8b3",
	dim: "#6e7482",
	accent: "#3f7fe8",
	accent_foreground: "#ffffff",
	working: "#f5b544",
	blocked: "#ff5a4f",
	done: "#2fd27a",
	idle: "#6e7482",
	unknown: "#8b93a5",
	ansi1: "#dc8c95",
	ansi2: "#a6bd91",
	ansi3: "#d8be87",
	ansi4: "#96b2d7",
	ansi5: "#b5a2ce",
	ansi6: "#8cbdc3",
};

interface RecordedNode {
	id: string;
	role?: string;
	label?: string;
	ariaSelected?: boolean;
	setPosition?: [number, number];
	tabIndex?: number;
	tooltip?: string;
	text: string[];
	onClick?: (event: unknown, cx: unknown) => void;
	onKeyDown?: (event: unknown, cx: unknown) => void;
	onMouseDown?: Map<string, (event: unknown, cx: unknown) => void>;
	onMouseMove?: (event: unknown, cx: unknown) => void;
	onMouseUp?: Map<string, (event: unknown, cx: unknown) => void>;
	onHover?: (hovered: boolean, cx: unknown) => void;
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function createSidebarHost() {
	let now = Date.UTC(2026, 11, 20, 12, 0, 0);
	const storage = new Map<string, string>();
	const shared = new Map<string, unknown>();
	const options: Record<string, boolean | string> = { space_marks: "letter", unreachable_spaces: "show", helpers: "show" };
	const files = new Map<string, string>();
	const commands: Array<[string, Record<string, unknown>?]> = [];
	const overlays: Array<{ closed?: string; opened?: Record<string, unknown> }> = [];
	const badges: Array<string | null> = [];
	let sidebarWidth = 310;
	let spacesData: Array<Record<string, unknown>> = [];
	let machinesData: Array<{ name: string | null; layout: "loading" | "ready" | "unavailable" }> = [{ name: null, layout: "ready" }];
	let polledMachines: Array<Record<string, unknown>> = [];
	let panesData: Array<Record<string, unknown>> = [];
	let agentsData: Array<Record<string, unknown>> = [];
	let terminalsData: Array<Record<string, unknown>> = [];
	let focusedData: Record<string, unknown> | null = null;
	let propsData: Record<string, unknown> = {};
	let hcCalls = 0;

	const nodes = new Map<string, RecordedNode>();
	let elementIndex = 0;
	let regionId = "";
	const allText: string[] = [];
	let notified = 0;
	const timers: Array<{ ms: number; handler: (cx: unknown) => void }> = [];
	const deadlines: Array<() => void> = [];
	const spawned: Promise<unknown>[] = [];
	const execHosts: string[] = [];
	const hostnameArgs: string[][] = [];
	let platform = "macos";

	const cx = {
		spawn(fn: (context: unknown) => unknown) {
			spawned.push(Promise.resolve(fn(cx)));
		},
		notify() {
			notified++;
		},
		sleep: () => new Promise<void>(resolve => deadlines.push(resolve)),
		stop_propagation() {},
		focus_handle: () => ({ focus() {}, is_focused: () => false }),
		write_to_clipboard() {},
		timer: {
			every(ms: number, handler: (context: unknown) => void) {
				timers.push({ ms, handler });
			},
			after() {},
		},
	};

	function makeElement() {
		const record: RecordedNode = { id: `gpui-shell:${elementIndex++}`, text: [] };
		const chain: object = new Proxy(
			{},
			{
				get: (_target, method) => {
					if (method === "then") return undefined;
					return (...args: unknown[]) => {
						if (method === "when") {
							if (args[0] && typeof args[1] === "function") (args[1] as (el: unknown) => unknown)(chain);
							return chain;
						}
						if (method === "id") {
							record.id = String(args[0]);
							nodes.set(record.id, record);
						} else if (method === "role") {
							record.role = String(args[0]);
							if (record.role === "region") regionId = record.id;
						} else if (method === "accessibility_label") {
							record.label = String(args[0]);
						} else if (method === "aria_selected") {
							record.ariaSelected = Boolean(args[0]);
						} else if (method === "set_position") {
							record.setPosition = [Number(args[0]), Number(args[1])];
						} else if (method === "tab_index") {
							record.tabIndex = Number(args[0]);
						} else if (method === "tooltip") {
							record.tooltip = String(args[0]);
						} else if (method === "on_click" && typeof args[0] === "function") {
							record.onClick = args[0] as (e: unknown, c: unknown) => void;
						} else if (method === "on_key_down" && typeof args[0] === "function") {
							record.onKeyDown = args[0] as (e: unknown, c: unknown) => void;
						} else if (method === "on_mouse_down" && typeof args[1] === "function") {
							record.onMouseDown ??= new Map();
							record.onMouseDown.set(String(args[0]), args[1] as (e: unknown, c: unknown) => void);
						} else if (method === "on_mouse_move" && typeof args[0] === "function") {
							record.onMouseMove = args[0] as (e: unknown, c: unknown) => void;
						} else if (method === "on_mouse_up" && typeof args[1] === "function") {
							record.onMouseUp ??= new Map();
							record.onMouseUp.set(String(args[0]), args[1] as (e: unknown, c: unknown) => void);
						} else if (method === "on_hover" && typeof args[0] === "function") {
							record.onHover = args[0] as (h: boolean, c: unknown) => void;
						} else if (method === "child" && typeof args[0] === "string") {
							record.text.push(args[0]);
							allText.push(args[0]);
						}
						return chain;
					};
				},
			},
		);
		return chain;
	}

	const env = () => ({
		View: class {},
		div: makeElement,
		h_flex: makeElement,
		v_flex: makeElement,
		svg: makeElement,
		image: makeElement,
		theme: () => THEME,
		props: () => propsData,
		window: () => ({ platform, visible: true, active: true }),
		home: () => "/home/test",
		appHome: () => "/home/test/.config/herdr-app",
		layout: () => ({ children: [{ id: "sidebar", size: { px: sidebarWidth } }] }),
		layoutOptions: () => options,
		spaces: () => spacesData,
		machines: () => machinesData,
		panes: () => panesData,
		agents: () => agentsData,
		terminals: () => terminalsData,
		focused: () => focusedData,
		checking: () => false,
		shared: (key: string) => shared.get(key),
		setShared: (key: string, value: unknown) => {
			shared.set(key, value);
			return null;
		},
		setAgentOrder: () => null,
		setBadge: (text: string | null) => {
			badges.push(text);
			return null;
		},
		openOverlay: (spec: Record<string, unknown>) => {
			overlays.push({ opened: spec });
			return "ov-1";
		},
		closeOverlay: (id: string) => {
			overlays.push({ closed: id });
			return null;
		},
		run: (name: string, args?: Record<string, unknown>) => {
			commands.push([name, args]);
			return null;
		},
		hc: async (args: string[]) => {
			hcCalls++;
			if (args[0] === "machine" && args[1] === "ls") {
				return { code: 0, stdout: JSON.stringify({ machines: polledMachines }), stderr: "" };
			}
			return { code: 1, stdout: "", stderr: "unsupported" };
		},
		exec: async (cmd: string, args: string[], opts?: { on?: string }) => {
			if (cmd === "hostname") hostnameArgs.push(args);
			if (opts?.on) execHosts.push(opts.on);
			return { code: 1, stdout: "", stderr: "not a git repository" };
		},
		watchFolder: () => Object.assign(new Promise<string[]>(() => {}), { cancel() {} }),
		readTextFile: async (path: string) => {
			if (path.endsWith("/paths.json")) return JSON.stringify({ dataDir: "/data" });
			const hit = files.get(path);
			if (hit === undefined) throw new Error("missing");
			return hit;
		},
		localStorage: {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => {
				storage.set(key, String(value));
			},
		},
		Date: class extends Date {
			static override now() {
				return now;
			}
		},
	});

	function loadSpaces() {
		const mod = runInNewContext(
			`${panelSource("omo-spaces/main.js")}\n({ OmoSpaces, machineReachability, spaceReachability, spaceWorkSummary, resolveHideUnreachablePref, layoutUnreachableChoice, spaceAccessibleLabel })`,
			env(),
		);
		const view = new mod.OmoSpaces();
		view.init({}, cx);
		return {
			mod,
			view,
			render() {
				elementIndex = 0;
				regionId = "";
				nodes.clear();
				allText.length = 0;
				view.render(cx);
				return [regionId, nodes.get("spaces-scroll")?.id];
			},
		};
	}

	function loadAgents() {
		const mod = runInNewContext(
			`${panelSource("omo-sidebar-agents/main.js")}\n({ Agents, splitAddress, isSshTerminal, canUseOmoDashboard, isHostReachable, kidStatus, resolveAgentState, agentAccessibleLabel })`,
			env(),
		);
		const view = new mod.Agents();
		view.init({}, cx);
		return {
			mod,
			view,
			render() {
				elementIndex = 0;
				regionId = "";
				nodes.clear();
				allText.length = 0;
				view.render(cx);
				return [regionId, nodes.get("ag-list")?.id];
			},
		};
	}

	return {
		cx,
		storage,
		shared,
		options,
		files,
		commands,
		overlays,
		badges,
		nodes,
		allText,
		timers,
		execHosts,
		hostnameArgs,
		setPlatform: (value: string) => { platform = value; },
		async waitIdle() {
			while (spawned.length) await Promise.all(spawned.splice(0));
			for (const expire of deadlines.splice(0)) expire();
		},
		get now() {
			return now;
		},
		advance(ms: number) {
			now += ms;
		},
		get notified() {
			return notified;
		},
		get hcCalls() {
			return hcCalls;
		},
		setSidebarWidth(px: number) {
			sidebarWidth = px;
		},
		setSpaces(next: Array<Record<string, unknown>>) {
			spacesData = next;
		},
		setMachines(next: Array<{ name: string | null; layout: "loading" | "ready" | "unavailable" }>) {
			machinesData = next;
		},
		setPolledMachines(next: Array<Record<string, unknown>>) {
			polledMachines = next;
		},
		setPanes(next: Array<Record<string, unknown>>) {
			panesData = next;
		},
		setAgents(next: Array<Record<string, unknown>>) {
			agentsData = next;
		},
		setTerminals(next: Array<Record<string, unknown>>) {
			terminalsData = next;
		},
		setFocused(next: Record<string, unknown> | null) {
			focusedData = next;
		},
		setProps(next: Record<string, unknown>) {
			propsData = next;
		},
		loadSpaces,
		loadAgents,
	};
}

test("offline machines get no Git work and stale polling cannot hide a loading layout", async () => {
	const h = createSidebarHost();
	h.setSpaces([{ id: "m/s", machine: "m", name: "project", folder: "/project", tabs: [] }]);
	h.setMachines([{ name: "m", layout: "unavailable" }]);
	h.setPolledMachines([{ name: "m", state: "unreachable" }]);
	h.options.unreachable_spaces = "hide";
	const sp = h.loadSpaces();
	await h.waitIdle();
	sp.view.checkNew(h.cx);
	await h.waitIdle();
	expect(h.execHosts).toEqual([]);
	h.setMachines([{ name: "m", layout: "loading" }]);
	sp.render();
	expect(h.nodes.get("machine-m")?.label).toContain("loading");
	h.setMachines([{ name: "m", layout: "ready" }]);
	sp.view.checkNew(h.cx);
	await h.waitIdle();
	expect(h.execHosts).toEqual(["m"]);
	const calls = h.hcCalls;
	sp.view.checkNew(h.cx);
	expect(h.hcCalls).toBe(calls);
});

test("a saved repair cannot turn a replacement host into a rebuilt machine", async () => {
	const h = createSidebarHost();
	h.storage.set("machines.reconnecting", JSON.stringify({ m: { machine: { name: "m", target: "old" }, removed: true } }));
	h.setMachines([{ name: "m", layout: "unavailable" }]);
	h.setPolledMachines([{ name: "m", target: "new", state: "needs_login" }]);
	const sp = h.loadSpaces();
	await h.waitIdle();
	sp.render();
	expect(h.nodes.has("machine-connect-m")).toBe(false);
	expect(h.nodes.get("machine-m")?.label).toContain("needs login");
});

test("an older cross-window event does not overwrite the local unreachable choice", () => {
	const h = createSidebarHost();
	const sp = h.loadSpaces();
	sp.view.setHideUnreachable(true, h.cx);
	h.shared.set("omo-spaces.hideUnreachable", { hide: false, baseLayout: "show", at: h.now - 1 });
	sp.render();
	expect(sp.view.hideUnreachable).toBe(true);
});

test("offline parents never expose stale helper actions or a working child", () => {
	const h = createSidebarHost();
	h.setMachines([{ name: "m", layout: "unavailable" }]);
	h.setAgents([{ address: "m/a", space: "m/s", status: "working" }]);
	h.setTerminals([{ address: "m/b", parent: "m/a", state: "live", status: "blocked" }]);
	h.loadAgents().render();
	expect(h.nodes.get("ag-m/a")?.label).toContain("Unreachable");
	expect(h.nodes.has("sub-m/b")).toBe(false);
	expect(h.nodes.has("ag-attention-strip")).toBe(false);
});

test("Spaces keeps the scroll path when a space is added", () => {
	const h = createSidebarHost();
	const panel = h.loadSpaces();
	const rows = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, name: `Space ${i}`, tabs: [] }));
	h.setSpaces(rows);
	const before = panel.render();
	h.setSpaces([...rows, { id: "extra", name: "Extra", tabs: [] }]);
	const after = panel.render();
	expect(h.nodes.has("space-extra")).toBe(true);
	expect(after).toEqual(before);
});

test("Agents keeps the scroll path when a new agent arrives", () => {
	const h = createSidebarHost();
	const panel = h.loadAgents();
	const rows = Array.from({ length: 30 }, (_, i) => ({ address: `a${i}`, space: "s", status: "working", seq: i }));
	h.setAgents(rows);
	const before = panel.render();
	h.setAgents([...rows, { address: "extra", space: "s", status: "blocked", seq: 30 }]);
	const after = panel.render();
	expect(h.nodes.has("ag-extra")).toBe(true);
	expect(after).toEqual(before);
});

test("Spaces honors a live blocked transition before the sidebar republishes", () => {
	const h = createSidebarHost();
	h.setSpaces([{ id: "s", name: "work", tabs: [] }]);
	h.setAgents([{ address: "a", space: "s", status: "working", seq: 1 }]);
	h.loadAgents().render();
	h.setAgents([{ address: "a", space: "s", status: "blocked", seq: 2 }]);
	h.loadSpaces().render();
	expect(h.nodes.get("space-s")?.label).toContain("1 agent needs you");
});

test("a blocked kept helper counts once and modified activation leaves focus alone", () => {
	const h = createSidebarHost();
	h.setAgents([{ address: "a", space: "s", status: "working" }, { address: "b", space: "s", status: "blocked" }]);
	h.setTerminals([{ address: "b", parent: "a", state: "live", status: "blocked" }]);
	const ag = h.loadAgents();
	ag.render();
	h.nodes.get("ag-attention-strip")?.onKeyDown?.({ key: "enter", modifiers: { platform: true } }, h.cx);
	expect(h.commands).toEqual([]);
	ag.view.updateBadge();
	expect(h.badges.at(-1)).toBe("1");
});

test("machines() shape ({ name, layout: loading | ready | unavailable }) drives immediate hide and automatic reappearance", async () => {
	const h = createSidebarHost();
	h.setSpaces([
		{ id: "local-1", name: "main", machine: null, active: true, folder: "/work", tabs: [] },
		{ id: "imac/s1", name: "imac-api", machine: "imac", active: false, folder: "/api", tabs: [] },
		{ id: "vps/s1", name: "vps-job", machine: "vps", active: false, folder: "/job", tabs: [] },
		{ id: "boot/s1", name: "booting", machine: "boot", active: false, folder: "/boot", tabs: [] },
	]);
	h.setMachines([
		{ name: null, layout: "ready" },
		{ name: "imac", layout: "unavailable" },
		{ name: "vps", layout: "unavailable" },
		{ name: "boot", layout: "loading" },
	]);
	h.setPolledMachines([
		{ name: "imac", state: "unreachable" },
		{ name: "vps", state: "asleep" },
	]);
	h.options.unreachable_spaces = "hide";

	const sp = h.loadSpaces();
	await flush();
	sp.render();

	expect(h.nodes.has("space-local-1")).toBe(true);
	expect(h.nodes.has("space-boot/s1")).toBe(true);
	expect(h.nodes.has("space-imac/s1")).toBe(false);
	expect(h.nodes.has("machine-imac")).toBe(false);
	expect(h.nodes.has("space-vps/s1")).toBe(false);
	expect(h.nodes.has("machine-vps")).toBe(false);
	expect(h.nodes.get("spaces-toggle-unreachable")?.role).toBe("switch");
	expect(h.nodes.get("spaces-toggle-unreachable")?.ariaSelected).toBe(true);
	expect(h.nodes.get("spaces-toggle-unreachable")?.text).toContain("2 hidden");

	const beforeHc = h.hcCalls;
	h.setMachines([
		{ name: null, layout: "ready" },
		{ name: "imac", layout: "ready" },
		{ name: "vps", layout: "unavailable" },
		{ name: "boot", layout: "unavailable" },
	]);
	sp.view.checkNew(h.cx);
	expect(h.hcCalls).toBeGreaterThan(beforeHc);

	sp.render();
	expect(h.nodes.has("space-imac/s1")).toBe(true);
	expect(h.nodes.has("machine-imac")).toBe(true);
	expect(h.nodes.has("space-vps/s1")).toBe(false);
	expect(h.nodes.has("space-boot/s1")).toBe(false);
	expect(h.nodes.get("spaces-toggle-unreachable")?.text).toContain("2 hidden");
});

test("reconciles layoutOptions, shared, and localStorage cleanly and tolerates corrupt storage", () => {
	const h = createSidebarHost();
	const { mod } = h.loadSpaces();

	expect(mod.resolveHideUnreachablePref({ layoutChoice: "show", localPref: null, sharedPref: null })).toBe(false);
	expect(mod.resolveHideUnreachablePref({ layoutChoice: "hide", localPref: null, sharedPref: null })).toBe(true);
	expect(
		mod.resolveHideUnreachablePref({
			layoutChoice: "show",
			localPref: { hide: true, baseLayout: "show", at: 10 },
			sharedPref: null,
		}),
	).toBe(true);
	expect(
		mod.resolveHideUnreachablePref({
			layoutChoice: "hide",
			localPref: { hide: false, baseLayout: "show", at: 10 },
			sharedPref: null,
		}),
	).toBe(true);
	expect(
		mod.resolveHideUnreachablePref({
			layoutChoice: "show",
			localPref: { hide: false, baseLayout: "show", at: 10 },
			sharedPref: { hide: true, baseLayout: "show", at: 20 },
		}),
	).toBe(true);
	expect(mod.layoutUnreachableChoice({ unreachable_spaces: "bogus" })).toBeNull();

	h.storage.set("spaces.hideUnreachable", "{not-json");
	h.storage.set("machines.folded", "{bad");
	h.storage.set("machines.reconnecting", "[1,2,3]");
	h.options.unreachable_spaces = "hide";
	const sp = h.loadSpaces();
	expect(sp.view.hideUnreachable).toBe(true);
	expect(sp.view.folded.size).toBe(0);
	expect(sp.view.reconnecting).toEqual({});

	h.setSpaces([
		{ id: "local-1", name: "main", machine: null, active: true, tabs: [] },
		{ id: "imac/s1", name: "imac-api", machine: "imac", active: false, tabs: [] },
	]);
	h.setMachines([
		{ name: null, layout: "ready" },
		{ name: "imac", layout: "unavailable" },
	]);
	sp.render();
	expect(h.nodes.has("space-imac/s1")).toBe(false);

	h.shared.set("omo-spaces.hideUnreachable", { hide: false, baseLayout: "hide", at: h.now + 100 });
	sp.render();
	expect(sp.view.hideUnreachable).toBe(false);
	expect(h.nodes.has("space-imac/s1")).toBe(true);
});

test("hiding unreachable Spaces preserves the currently selected unreachable Space and space.colors without stealing focus", () => {
	const h = createSidebarHost();
	h.setSpaces([
		{ id: "local-1", name: "main", machine: null, active: false, tabs: [] },
		{ id: "imac/s1", name: "active-remote", machine: "imac", active: true, status: "working", tabs: [] },
		{ id: "imac/s2", name: "other-remote", machine: "imac", active: false, status: "working", tabs: [] },
	]);
	h.setMachines([
		{ name: null, layout: "ready" },
		{ name: "imac", layout: "unavailable" },
	]);
	h.shared.set("space.colors", { "local-1": "ansi6", "imac/s1": "ansi3", "imac/s2": "ansi4" });
	h.options.unreachable_spaces = "hide";

	const sp = h.loadSpaces();
	sp.render();

	expect(h.nodes.has("space-imac/s1")).toBe(true);
	expect(h.nodes.has("space-imac/s2")).toBe(false);
	expect(h.commands.filter(([cmd]) => cmd === "space.select")).toEqual([]);
	expect(h.shared.get("space.colors")).toEqual({ "local-1": "ansi6", "imac/s1": "ansi3", "imac/s2": "ansi4" });
	const activeNode = h.nodes.get("space-imac/s1")!;
	expect(activeNode.ariaSelected).toBe(true);
	expect(activeNode.label).toContain("kept visible because selected");
	expect(h.allText).toContain("Offline");
	expect(h.allText).not.toContain("1 active");

	h.setSpaces([
		{ id: "local-1", name: "main", machine: null, active: true, tabs: [] },
		{ id: "imac/s1", name: "active-remote", machine: "imac", active: false, status: "working", tabs: [] },
		{ id: "imac/s2", name: "other-remote", machine: "imac", active: false, status: "working", tabs: [] },
	]);
	sp.render();
	expect(h.nodes.has("space-imac/s1")).toBe(false);
	expect(h.nodes.has("space-imac/s2")).toBe(false);
	expect(h.nodes.has("machine-imac")).toBe(false);
});

test("filtering hidden unreachable Spaces offers an actionable Show unreachable recovery control", () => {
	const h = createSidebarHost();
	h.setSpaces([
		{ id: "local-1", name: "main", machine: null, active: true, tabs: [] },
		{ id: "imac/s1", name: "studio-render", machine: "imac", active: false, tabs: [] },
	]);
	h.setMachines([
		{ name: null, layout: "ready" },
		{ name: "imac", layout: "unavailable" },
	]);
	h.options.unreachable_spaces = "hide";
	h.shared.set("omo-sidebar.filter", "studio");

	const sp = h.loadSpaces();
	sp.render();
	expect(h.nodes.has("space-imac/s1")).toBe(false);
	const showBtn = h.nodes.get("spaces-show-unreachable");
	expect(showBtn).toBeDefined();
	expect(showBtn?.role).toBe("button");
	expect(showBtn?.tabIndex).toBe(0);

	showBtn?.onKeyDown?.({ key: "enter" }, h.cx);
	sp.render();
	expect(sp.view.hideUnreachable).toBe(false);
	expect(h.nodes.has("space-imac/s1")).toBe(true);
});

test("drag reorder uses stable space identity across concurrent list mutations and blocks cross-machine drops", () => {
	const h = createSidebarHost();
	const sA = { id: "s-a", name: "alpha", machine: null, active: true, tabs: [] };
	const sB = { id: "s-b", name: "beta", machine: null, active: false, tabs: [] };
	const sNew = { id: "s-new", name: "inserted", machine: null, active: false, tabs: [] };
	const sRemote = { id: "imac/s1", name: "remote", machine: "imac", active: false, tabs: [] };
	h.setSpaces([sA, sB, sRemote]);
	h.setMachines([
		{ name: null, layout: "ready" },
		{ name: "imac", layout: "ready" },
	]);

	const sp = h.loadSpaces();
	sp.render();

	h.nodes.get("space-s-a")?.onMouseDown?.get("left")?.({}, h.cx);
	h.setSpaces([sNew, sA, sB, sRemote]);
	sp.render();
	h.nodes.get("space-s-b")?.onMouseMove?.({}, h.cx);
	h.nodes.get("space-s-b")?.onMouseUp?.get("left")?.({}, h.cx);
	expect(h.commands).toEqual([["space.move", { id: "s-a", index: 3 }]]);

	h.commands.length = 0;
	sp.render();
	h.nodes.get("space-s-a")?.onMouseDown?.get("left")?.({}, h.cx);
	h.nodes.get("space-imac/s1")?.onMouseMove?.({}, h.cx);
	h.nodes.get("space-imac/s1")?.onMouseUp?.get("left")?.({}, h.cx);
	expect(h.commands).toEqual([]);

	h.nodes.get("space-s-a")?.onMouseDown?.get("left")?.({}, h.cx);
	h.setSpaces([sNew, sB, sRemote]);
	sp.render();
	h.nodes.get("space-s-b")?.onMouseUp?.get("left")?.({}, h.cx);
	expect(h.commands).toEqual([]);
});

test("Agents and Spaces agree on accurate work/session states (your turn, goal active, paused, waiting, helper blocked, unreachable)", async () => {
	const h = createSidebarHost();
	const fresh = h.now - 1000;
	h.files.set(
		"/data/dashboard/hud/t-turn.json",
		JSON.stringify({ sessionId: "s-turn", now: "idle - your turn · 2 subagents · 1 background job", updatedAt: fresh }),
	);
	h.files.set(
		"/data/dashboard/hud/t-goal.json",
		JSON.stringify({ sessionId: "s-goal", now: "idle - your turn · 1 background job", goal: { objective: "Ship", status: "active" }, updatedAt: fresh }),
	);
	h.files.set(
		"/data/dashboard/hud/t-paused.json",
		JSON.stringify({ sessionId: "s-paused", now: "paused · 1 background job", updatedAt: fresh }),
	);
	h.files.set(
		"/data/dashboard/hud/t-wait.json",
		JSON.stringify({ sessionId: "s-wait", now: "waiting for your answer", updatedAt: fresh }),
	);

	h.setSpaces([
		{ id: "sp-turn", name: "turn-space", machine: null, active: true, status: "working", tabs: [{ id: "tab-turn", name: "OmO" }] },
		{ id: "sp-goal", name: "goal-space", machine: null, active: false, status: "working", tabs: [{ id: "tab-goal", name: "OmO" }] },
		{ id: "sp-paused", name: "paused-space", machine: null, active: false, status: "working", tabs: [{ id: "tab-paused", name: "OmO" }] },
		{ id: "sp-wait", name: "wait-space", machine: null, active: false, status: "working", tabs: [{ id: "tab-wait", name: "OmO" }] },
		{ id: "sp-helper", name: "helper-space", machine: null, active: false, status: "working", tabs: [{ id: "tab-helper", name: "OmO" }] },
		{ id: "imac/sp-off", name: "off-space", machine: "imac", active: false, status: "working", tabs: [{ id: "imac/tab-off", name: "OmO" }] },
	]);
	h.setMachines([
		{ name: null, layout: "ready" },
		{ name: "imac", layout: "unavailable" },
	]);
	h.setAgents([
		{ address: "t-turn", pane: "p-turn", space: "sp-turn", space_name: "turn-space", tab: "tab-turn", status: "working", app: "omo", seq: 1 },
		{ address: "t-goal", pane: "p-goal", space: "sp-goal", space_name: "goal-space", tab: "tab-goal", status: "working", app: "omo", seq: 2 },
		{ address: "t-paused", pane: "p-paused", space: "sp-paused", space_name: "paused-space", tab: "tab-paused", status: "working", app: "omo", seq: 3 },
		{ address: "t-wait", pane: "p-wait", space: "sp-wait", space_name: "wait-space", tab: "tab-wait", status: "working", app: "omo", seq: 4 },
		{ address: "t-helper", pane: "p-helper", space: "sp-helper", space_name: "helper-space", tab: "tab-helper", status: "working", app: "omo", seq: 5 },
		{ address: "imac/t-off", pane: "imac/p-off", space: "imac/sp-off", space_name: "off-space", tab: "imac/tab-off", status: "working", app: "omo", seq: 6 },
	]);
	h.setTerminals([
		{ address: "t-helper", state: "live", status: "working" },
		{ address: "t-child-err", parent: "t-helper", state: "live", status: "error", name: "worker-err" },
	]);

	const ag = h.loadAgents();
	await flush();
	ag.render();
	await flush();
	ag.render();

	expect(h.nodes.get("ag-t-turn")?.label).toContain("Your turn");
	expect(h.nodes.get("ag-t-turn")?.label).toContain("2 subagents · 1 bg");
	expect(h.nodes.get("ag-t-goal")?.label).toContain("Goal active");
	expect(h.nodes.get("ag-t-paused")?.label).toContain("Paused");
	expect(h.nodes.get("ag-t-wait")?.label).toContain("Needs answer");
	expect(h.nodes.get("ag-t-helper")?.label).toContain("Helper blocked");
	expect(h.nodes.get("ag-imac/t-off")?.label).toContain("Unreachable");

	ag.view.updateBadge();
	expect(h.badges.at(-1)).toBe("2");

	const sp = h.loadSpaces();
	sp.render();
	expect(h.nodes.get("space-sp-turn")?.label).toContain("your turn");
	expect(h.nodes.get("space-sp-turn")?.label).not.toContain("working");
	expect(h.nodes.get("space-sp-goal")?.label).toContain("1 working");
	expect(h.nodes.get("space-sp-paused")?.label).toContain("paused");
	expect(h.nodes.get("space-sp-paused")?.label).not.toContain("working");
	expect(h.nodes.get("space-sp-wait")?.label).toContain("1 agent needs you");
	expect(h.nodes.get("space-sp-helper")?.label).toContain("1 agent needs you");
	expect(h.nodes.get("space-imac/sp-off")?.label).toContain("host unreachable");
	expect(h.nodes.get("space-imac/sp-off")?.label).not.toContain("working");
});

test("identity safety: rejects stale OmO HUD/roster for non-OmO agents, SSH children, mismatched sessionId, cyclic trees, and tampered shared state", async () => {
	const h = createSidebarHost();
	const fresh = h.now - 1000;
	h.files.set("/data/dashboard/hud/t-claude.json", JSON.stringify({ sessionId: "old-omo", now: "idle - your turn", updatedAt: fresh }));
	h.files.set(
		"/data/dashboard/roster/t-claude.json",
		JSON.stringify({ sessionId: "old-omo", updatedAt: fresh, subagents: [{ id: "st_1", state: "running" }] }),
	);
	h.files.set("/data/dashboard/hud/t-ssh.json", JSON.stringify({ sessionId: "launcher-omo", now: "paused", updatedAt: fresh }));
	h.files.set(
		"/data/dashboard/roster/t-ssh.json",
		JSON.stringify({ sessionId: "launcher-omo", updatedAt: fresh, subagents: [{ id: "st_2", state: "running" }] }),
	);
	h.files.set("/data/dashboard/hud/t-mismatch.json", JSON.stringify({ sessionId: "session-new", now: "thinking", updatedAt: fresh }));
	h.files.set(
		"/data/dashboard/roster/t-mismatch.json",
		JSON.stringify({ sessionId: "session-old", updatedAt: fresh, subagents: [{ id: "st_3", state: "running" }] }),
	);

	h.setSpaces([{ id: "sp1", name: "work", machine: null, active: true, tabs: [{ id: "tab1", name: "Shell" }] }]);
	h.setAgents([
		{ address: "t-claude", pane: "p1", space: "sp1", space_name: "work", tab: "tab1", status: "working", app: "claude-code", program: { key: "claude", name: "Claude Code" }, seq: 1 },
		{ address: "t-ssh", pane: "p2", space: "sp1", space_name: "work", tab: "tab1", status: "working", app: "omo", program: { key: "omo", name: "OmO" }, seq: 2 },
		{ address: "t-mismatch", pane: "p3", space: "sp1", space_name: "work", tab: "tab1", status: "working", app: "omo", program: { key: "omo", name: "OmO" }, seq: 3 },
	]);
	h.setTerminals([
		{ address: "t-claude", state: "live", status: "working", report: { app: "claude-code" } },
		{ address: "t-ssh", state: "live", status: "working", foreground: { argv: ["ssh", "-tt", "worker", "omo --session /x.jsonl"] }, report: { app: "omo" } },
		{ address: "t-mismatch", state: "live", status: "working", parent: "cyc-b" },
		{ address: "cyc-a", state: "live", status: "idle", parent: "t-mismatch" },
		{ address: "cyc-b", state: "live", status: "idle", parent: "cyc-a" },
	]);

	const ag = h.loadAgents();
	await flush();
	ag.render();
	await flush();
	ag.render();

	expect(h.nodes.get("ag-t-claude")?.label).toContain("Working");
	expect(h.nodes.get("ag-t-claude")?.label).not.toContain("Your turn");
	expect(h.nodes.get("ag-t-claude")?.label).not.toContain("subagents");

	expect(h.nodes.get("ag-t-ssh")?.label).toContain("Working");
	expect(h.nodes.get("ag-t-ssh")?.label).not.toContain("Paused");
	expect(h.nodes.get("ag-t-ssh")?.label).not.toContain("subagents");

	expect(h.nodes.get("ag-t-mismatch")?.label).toContain("Working");
	expect(h.nodes.get("ag-t-mismatch")?.label).not.toContain("subagents");
	expect(h.nodes.has("sub-cyc-a")).toBe(true);
	expect(h.nodes.has("sub-cyc-b")).toBe(true);

	const { mod } = h.loadSpaces();
	const space = { id: "sp1", name: "work", machine: null, status: "working" };
	const liveAgents = [{ address: "t-1", space: "sp1", status: "working" }];
	const wrongSpace = mod.spaceWorkSummary(
		space,
		liveAgents,
		[],
		{ "t-1": { address: "t-1", space: "sp-other", machine: null, status: "idle", yourTurn: true, updatedAt: fresh } },
		true,
		h.now,
	);
	expect(wrongSpace.status).toBe("working");
	const stalePub = mod.spaceWorkSummary(
		space,
		liveAgents,
		[],
		{ "t-1": { address: "t-1", space: "sp1", machine: null, status: "idle", yourTurn: true, updatedAt: h.now - 300_000 } },
		true,
		h.now,
	);
	expect(stalePub.status).toBe("working");
});

test("kept sub-agents deduplicate cleanly, attention strip jumps to blocked child, and keyboard actions respect modifiers", async () => {
	const h = createSidebarHost();
	h.setSpaces([{ id: "sp1", name: "app", machine: null, active: true, tabs: [{ id: "tab1", name: "OmO" }] }]);
	h.setAgents([
		{ address: "parent", pane: "p-parent", space: "sp1", space_name: "app", tab: "tab1", status: "working", app: "omo", seq: 1, focused: true },
		{ address: "kept-kid", pane: "p-kid", space: "sp1", space_name: "app", tab: "tab1", status: "blocked", app: "omo", seq: 2, focused: false },
	]);
	h.setTerminals([
		{ address: "parent", state: "live", status: "working" },
		{ address: "kept-kid", parent: "parent", state: "live", status: "blocked", name: "reviewer" },
	]);

	const ag = h.loadAgents();
	await flush();
	ag.render();

	expect(h.nodes.has("ag-parent")).toBe(true);
	expect(h.nodes.has("ag-kept-kid")).toBe(false);
	expect(h.nodes.has("sub-kept-kid")).toBe(true);
	expect(h.nodes.get("sub-kept-kid")?.role).toBe("tree_item");

	const strip = h.nodes.get("ag-attention-strip")!;
	expect(strip.role).toBe("button");
	strip.onKeyDown?.({ key: "enter" }, h.cx);
	expect(h.commands).toEqual([["agent.focus", { terminal: "kept-kid" }]]);

	h.commands.length = 0;
	h.nodes.get("sub-kept-kid")?.onKeyDown?.({ key: " " }, h.cx);
	expect(h.commands).toEqual([["pane.focus", { terminal: "kept-kid" }]]);

	h.commands.length = 0;
	const parentRow = h.nodes.get("ag-parent")!;
	expect(parentRow.role).toBe("list_item");
	expect(parentRow.ariaSelected).toBe(true);
	expect(parentRow.setPosition).toEqual([1, 1]);
	parentRow.onKeyDown?.({ key: "p", keystroke: "cmd-p", modifiers: { platform: true } }, h.cx);
	expect(h.commands).toEqual([]);

	parentRow.onKeyDown?.({ key: "p", keystroke: "p", modifiers: {} }, h.cx);
	expect(h.commands).toEqual([["terminal.pin", { terminal: "parent", pinned: true }]]);

	h.setProps({ sortMenu: true, overlay: "ov-sort" });
	ag.render();
	expect(h.nodes.get("sort-priority")?.role).toBe("menu_item_radio");
	expect(h.nodes.get("sort-priority")?.ariaSelected).toBe(true);
	h.nodes.get("sort-host")?.onKeyDown?.({ key: "enter" }, h.cx);
	expect(h.shared.get("agents.sort")).toBe("host");
	expect(h.overlays.at(-1)).toEqual({ closed: "ov-sort" });
});

test.each([["windows", []], ["linux", ["-s"]], ["macos", ["-s"]]])("the agent list asks %s for its host name in a form that system accepts", (platform, args) => {
	const h = createSidebarHost();
	h.setPlatform(platform);
	h.loadAgents();
	expect(h.hostnameArgs).toEqual([args]);
});
