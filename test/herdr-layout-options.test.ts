import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { panelSource } from "./herdr-panel-source.ts";

const layout = JSON.parse(readFileSync(new URL("../herdr-app/layouts/omo-main.json", import.meta.url), "utf8"));
const tabs = ["files", "changes", "git", "omo", "quota", "omo-agents", "runners", "plugins"];
const key = (id: string) => `panel_${id === "omo-agents" ? "agents" : id}`;

test("omo-main exposes valid Look choices followed by one default-on switch per panel child", () => {
	const choices = {
		pane_gaps: ["off", "4", "8", "12"],
		sidebar_button: ["rail", "hide"],
		space_marks: ["color", "letter"],
		unreachable_spaces: ["show", "hide"],
		helpers: ["show", "folded"],
	};
	// omo-spaces always drew letter marks, so omo-main keeps that look by default; the rest follow stock Herdr.
	const defaults: Record<string, string> = {
		pane_gaps: "off",
		sidebar_button: "rail",
		space_marks: "letter",
		unreachable_spaces: "show",
		helpers: "show",
	};
	type Node = { id: string; children?: Node[] };
	function childrenOfPanel(node: Node): string[] {
		return node.id === "panel-body" ? (node.children ?? []).map(child => child.id) : (node.children ?? []).flatMap(childrenOfPanel);
	}
	expect(childrenOfPanel(layout)).toEqual(tabs);
	expect(Object.keys(layout.options)).toEqual([...Object.keys(choices), ...tabs.map(key)]);
	for (const [name, values] of Object.entries(choices)) {
		const opt = layout.options[name];
		expect(opt.kind).toBe("choice");
		expect(opt.default).toBe(defaults[name]);
		expect(opt.choices.map(({ value }: { value: string }) => value)).toEqual(values);
		for (const choice of opt.choices) expect(choice.label).toMatch(/\S/);
	}
	for (const id of tabs) expect(layout.options[key(id)]).toMatchObject({ kind: "switch", default: true });
	for (const name of Object.keys(layout.options)) {
		expect(name).toMatch(/^[a-z_][a-z0-9_]*$/);
		expect(layout.options[name].label).toMatch(/\S/);
		expect(layout.options[name].description).toMatch(/\S/);
		if (name !== "pane_gaps") expect(layout.options[name].set).toBeUndefined();
	}
});

// Drive real mod renders with a synchronous GPUI builder and explicit host snapshots.
function host() {
	const options: Record<string, boolean | string> = {};
	const storage = new Map<string, string>();
	const shared = new Map<string, unknown>();
	const commands: unknown[][] = [];
	const clicks = new Map<string, () => void>();
	const text: string[] = [];
	const sidebar = { id: "sidebar", hidden: false, size: { px: 310 } };
	const body = { id: "panel-body", active: "changes" };
	const panel = { id: "panel", hidden: false, children: [body] };
	const space = { id: "s", name: "delta", active: true, tabs: [{ id: "t", name: "Shell" }] };
	const panes: { pane: string; tab: string; app?: string; program?: { key: string } }[] = [];
	const helper = { address: "child", parent: "parent", state: "live", status: "idle" };
	const cx = { spawn() {}, timer: { after() {}, every() {} }, stop_propagation() {}, notify() {} };
	function element() {
		let id = "";
		const chain: object = new Proxy({}, {
			get: (_, method) => (arg: unknown, fn: unknown) => {
				if (method === "when" && arg && typeof fn === "function") fn(chain);
				if (method === "id") id = String(arg);
				if (method === "on_click" && typeof arg === "function") clicks.set(id, () => arg({}, cx));
				if (method === "child" && typeof arg === "string") text.push(arg);
				return chain;
			},
		});
		return chain;
	}
	function view(mod: string, name: string) {
		const instance = runInNewContext(`${panelSource(`omo-${mod}/main.js`)}\nnew ${name}()`, {
			View: class {}, div: element, h_flex: element, v_flex: element, svg: element, image: element,
			theme: () => ({ ansi6: "#22a99a" }), props: () => ({}), window: () => ({ platform: "macos" }), home: () => "/home/test",
			Date: class extends Date { static now() { return Date.UTC(2026, 11, 13); } },
			layout: () => ({ children: [sidebar, panel] }), layoutOptions: () => options,
			spaces: () => [space], panes: () => panes, focused: () => null, machines: () => [], checking: () => true,
			agents: () => [{ address: "parent", status: "idle", space: "s" }], terminals: () => [helper], setAgentOrder() {},
			shared: shared.get.bind(shared), setShared: shared.set.bind(shared), run: (...args: unknown[]) => commands.push(args),
			localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
			InputState: { new: () => ({ on() {} }) },
		});
		instance.init({}, cx);
		return () => {
			clicks.clear();
			commands.length = text.length = 0;
			instance.render(cx);
			return [...clicks.keys()].filter(id => id.startsWith("panel-"));
		};
	}
	function click(id: string) {
		const action = clicks.get(id);
		if (!action) throw new Error(`No click handler for ${id}`);
		action();
	}
	return { view, click, clicks, options, commands, body, panel, sidebar, storage, panes, helper, text };
}

test("each switch removes just its button; hiding the active tab selects the first visible tab or closes the panel", () => {
	const h = host();
	const render = h.view("tabs", "Tabs");
	expect(render()).toEqual(tabs.map(id => `panel-${id}`));
	for (const id of tabs) {
		h.options[key(id)] = false;
		expect(render()).toEqual(tabs.filter(other => other !== id).map(other => `panel-${other}`));
		if (id === "changes") {
			expect(h.commands).toContainEqual(["layout.select", { stack: "panel-body", child: "files" }]);
			h.body.active = "files";
			render();
			expect(h.commands).toEqual([]);
		}
		h.options[key(id)] = true;
	}
	for (const id of tabs) h.options[key(id)] = false;
	expect(render()).toEqual([]);
	expect(h.commands).toContainEqual(["layout.hide", { id: "panel" }]);
	h.panel.hidden = true;
	h.options.panel_git = true;
	expect(render()).toEqual(["panel-git"]);
	expect(h.commands).toEqual([]);
	h.click("panel-git");
	expect(h.commands).toEqual([["layout.select", { stack: "panel-body", child: "git" }], ["layout.show", { id: "panel" }]]);
});

test("starting OmO or Claude Code opens the HUD once, also when Claude starts in a pane that ran OmO", () => {
	const h = host();
	h.panel.hidden = true;
	const render = h.view("tabs", "Tabs");
	const opened = () => { render(); return h.commands.some(([name, args]) => name === "layout.select" && (args as { child: string }).child === "omo"); };
	expect(opened()).toBe(false);
	expect(h.text).toContain("HUD");
	h.panes.push({ pane: "p", tab: "t", app: "omo" });
	expect(opened()).toBe(true);
	expect(opened()).toBe(false);
	h.panes[0] = { pane: "p", tab: "t", program: { key: "claude" } };
	expect(opened()).toBe(true);
	expect(opened()).toBe(false);
});

test("a saved OmO panel and a new OmO pane cannot reopen a disabled tab", () => {
	const h = host();
	h.panel.hidden = true;
	h.storage.set("panels", JSON.stringify({ s: "omo" }));
	h.panes.push({ pane: "p", tab: "t", app: "omo" });
	h.options.panel_omo = false;
	h.view("tabs", "Tabs")();
	expect(h.commands).toEqual([]);
});

test("the sidebar button folds to a macOS rail by default and a hidden sidebar can be restored from tabs", () => {
	const h = host();
	const chrome = h.view("chrome", "OmoChrome");
	chrome();
	h.click("sidebar-toggle");
	expect(h.commands).toContainEqual(["layout.resize", { id: "sidebar", px: 76 }]);
	h.options.sidebar_button = "hide";
	chrome();
	h.click("sidebar-toggle");
	expect(h.commands).toContainEqual(["layout.hide", { id: "sidebar" }]);
	h.sidebar.hidden = true;
	h.view("tabs", "Tabs")();
	h.click("restore-sidebar");
	expect(h.commands).toContainEqual(["layout.show", { id: "sidebar" }]);
});

test("changing the fold mode while folded keeps the expanded width", () => {
	const h = host();
	const render = h.view("tabs", "Tabs");
	h.options.sidebar_button = "hide";
	h.sidebar.hidden = true;
	render();
	h.options.sidebar_button = "rail";
	render();
	expect(h.commands).toContainEqual(["layout.show", { id: "sidebar" }]);
	expect(h.commands).toContainEqual(["layout.resize", { id: "sidebar", px: 76 }]);
	h.sidebar.hidden = false;
	h.sidebar.size.px = 76;
	h.options.sidebar_button = "hide";
	render();
	expect(h.commands).toContainEqual(["layout.hide", { id: "sidebar" }]);
	expect(h.commands).toContainEqual(["layout.resize", { id: "sidebar", px: 310 }]);
});

test("space marks change between dots and initials both expanded and on the rail", () => {
	const h = host();
	const render = h.view("spaces", "OmoSpaces");
	for (const px of [310, 76]) {
		h.sidebar.size.px = px;
		h.options.space_marks = "color";
		render();
		expect(h.text).not.toContain("D");
		h.options.space_marks = "letter";
		render();
		expect(h.text).toContain("D");
	}
});

test("explicit helper choices survive new defaults and reloads, but blocked helpers stay visible", () => {
	const h = host();
	h.options.helpers = "folded";
	const render = h.view("sidebar-agents", "Agents");
	render();
	expect(h.clicks.has("sub-child")).toBe(false);
	h.click("fold-parent");
	render();
	expect(h.clicks.has("sub-child")).toBe(true);
	h.click("agent-fold-parent");
	h.options.helpers = "show";
	const reload = h.view("sidebar-agents", "Agents");
	reload();
	expect(h.clicks.has("sub-child")).toBe(false);
	h.helper.status = "blocked";
	reload();
	expect(h.clicks.has("sub-child")).toBe(true);
});

test("unreachable_spaces Look choice hides unreachable spaces live and reconciles with in-panel toggles", () => {
	const h = host();
	const remoteSpace = { id: "imac/s2", name: "remote-work", machine: "imac", active: false, tabs: [{ id: "imac/t2", name: "Shell" }] };
	let machineList = [{ name: null as string | null, layout: "ready" }, { name: "imac", layout: "unavailable" }];
	const spacesList = [{ id: "s", name: "delta", machine: null as string | null, active: true, tabs: [{ id: "t", name: "Shell" }] }, remoteSpace];
	const options = h.options;
	const storage = h.storage;
	const shared = new Map<string, unknown>();
	const clicks = new Map<string, () => void>();
	const ids = new Set<string>();
	const cx = { spawn() {}, timer: { after() {}, every() {} }, stop_propagation() {}, notify() {} };
	function element() {
		let id = "";
		const chain: object = new Proxy({}, {
			get: (_, method) => (arg: unknown, fn: unknown) => {
				if (method === "when" && arg && typeof fn === "function") fn(chain);
				if (method === "id") { id = String(arg); ids.add(id); }
				if (method === "on_click" && typeof arg === "function") clicks.set(id, () => arg({}, cx));
				return chain;
			},
		});
		return chain;
	}
	function mount() {
		const view = runInNewContext(`${panelSource("omo-spaces/main.js")}\nnew OmoSpaces()`, {
			View: class {}, div: element, h_flex: element, v_flex: element, svg: element,
			theme: () => ({ ansi6: "#22a99a", accent: "#3f7fe8", accent_foreground: "#ffffff", blocked: "#ff5a4f", done: "#2fd27a", working: "#f5b544", dim: "#6e7482", muted: "#a3a8b3", foreground: "#eef0f4", raised: "#282d37", hover: "#ffffff10", selected: "#3f7fe82e", chrome: "#121419" }),
			props: () => ({}), window: () => ({ platform: "macos", visible: true }),
			layout: () => ({ children: [{ id: "sidebar", size: { px: 310 } }] }),
			layoutOptions: () => options,
			spaces: () => spacesList, panes: () => [], agents: () => [], terminals: () => [],
			machines: () => machineList, checking: () => true,
			shared: shared.get.bind(shared), setShared: shared.set.bind(shared), run() {},
			localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
		});
		view.init({}, cx);
		return () => {
			ids.clear();
			clicks.clear();
			view.render(cx);
			return new Set(ids);
		};
	}

	options.unreachable_spaces = "show";
	const render = mount();
	expect(render().has("space-imac/s2")).toBe(true);

	options.unreachable_spaces = "hide";
	expect(render().has("space-imac/s2")).toBe(false);

	machineList = [{ name: null, layout: "ready" }, { name: "imac", layout: "ready" }];
	expect(render().has("space-imac/s2")).toBe(true);

	machineList = [{ name: null, layout: "ready" }, { name: "imac", layout: "unavailable" }];
	expect(render().has("space-imac/s2")).toBe(false);

	clicks.get("spaces-toggle-unreachable")!();
	expect(render().has("space-imac/s2")).toBe(true);
	const reloaded = mount();
	expect(reloaded().has("space-imac/s2")).toBe(true);

	options.unreachable_spaces = "show";
	expect(reloaded().has("space-imac/s2")).toBe(true);
	options.unreachable_spaces = "hide";
	expect(reloaded().has("space-imac/s2")).toBe(false);
});
