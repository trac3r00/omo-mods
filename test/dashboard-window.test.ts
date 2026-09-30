import { expect, test } from "bun:test";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import { ChatWindow } from "../src/modules/dashboard/window.ts";
import { Herdr } from "../src/shared/herdr.ts";
import { AutoSizer, compactViewport, dashboardSize } from "../src/modules/dashboard/autosize.ts";

function fixture() {
	const state = { zoomed: false, focused: "main", width: 200, height: 60, strip: true };
	const calls: string[][] = [];
	const transitions: boolean[] = [];
	const errors: string[] = [];
	const herdr = new Herdr(async (args) => {
		calls.push(args);
		if (args[1] === "zoom") {
			state.zoomed = args[3] === "--on" || (args[3] === "--toggle" && !state.zoomed);
			state.focused = args[2] ?? "";
		}
		return JSON.stringify({ result: { layout: {
			zoomed: state.zoomed, focused_pane_id: state.focused,
			area: { width: state.width, height: state.height },
			panes: [{ pane_id: "main", rect: { width: 140, height: 40 } }, ...(state.strip ? [{ pane_id: "strip", rect: { width: 200, height: 20 } }] : [])],
		} } });
	}, "main");
	const window = new ChatWindow({
		herdr, paneId: "main",
		changed: async () => { transitions.push(window.maximized); },
		error: (message) => errors.push(message), redraw: () => {},
	});
	return { window, state, calls, transitions, errors, herdr };
}

test("main chat maximize and restore follow native and external zoom state", async () => {
	const f = fixture();
	await f.window.action("on");
	expect(f.window.maximized).toBe(true);
	await f.window.action("off");
	expect(f.window.maximized).toBe(false);
	f.state.zoomed = true;
	await f.window.refresh();
	expect(f.transitions).toEqual([true, false, true]);
	f.state.focused = "child";
	await f.window.refresh();
	expect(f.window.maximized).toBe(false);
	expect(f.window.zoomed).toBe(true);
	expect(f.errors).toEqual([]);
});

test("compact viewports focus the chat and expansion restores only automatic zoom", async () => {
	const f = fixture();
	f.state.width = 100;
	f.state.height = 30;
	await f.window.refresh();
	expect(f.window.maximized).toBe(true);
	expect(f.calls.filter((a) => a[1] === "zoom")).toEqual([["pane", "zoom", "main", "--on"]]);
	f.state.width = 200;
	f.state.height = 60;
	await f.window.refresh();
	expect(f.window.maximized).toBe(false);
	expect(f.transitions).toEqual([true, false]);
	await f.window.action("on");
	f.state.width = 100;
	await f.window.refresh();
	f.state.width = 200;
	await f.window.refresh();
	expect(f.window.maximized).toBe(true);
});

test("a compact single-pane start requests dashboard restoration when space returns", async () => {
	const f = fixture();
	f.state.strip = false;
	f.state.width = 94;
	await f.window.refresh();
	expect(f.window.compact).toBe(true);
	expect(f.calls.some((args) => args[1] === "zoom")).toBe(false);
	f.state.width = 200;
	await f.window.refresh();
	expect(f.window.compact).toBe(false);
	expect(f.transitions).toEqual([false, false]);
});

test("manual restore in a compact viewport is not overridden by the next refresh", async () => {
	const f = fixture();
	f.state.width = 100;
	await f.window.refresh();
	await f.window.action("off");
	await f.window.refresh();
	expect(f.window.zoomed).toBe(false);
	expect(f.calls.filter((a) => a[1] === "zoom")).toHaveLength(2);
});

test.each([
	[80, 24, true, 0, 0],
	[100, 30, true, 18, 4],
	[128, 36, false, 40, 8],
	[160, 48, false, 48, 9],
	[322, 85, false, 97, 15],
	[500, 200, false, 110, 20],
])("viewport %i x %i produces precise bounded panel dimensions", (width, height, compact, column, strip) => {
	const area = { width, height };
	expect(compactViewport(area)).toBe(compact);
	expect(dashboardSize(area, "auto", "width")).toBe(column);
	expect(dashboardSize(area, "auto", "height")).toBe(strip);
	if (!compact) {
		expect(width - dashboardSize(area, 160, "width") - 2).toBeGreaterThanOrEqual(80);
		expect(height - dashboardSize(area, 30, "height") - 2).toBeGreaterThanOrEqual(24);
	}
});

test("native mouse controls capture only their own cells", async () => {
	const f = fixture();
	const actions: string[] = [];
	f.window.action = async (mode) => { actions.push(mode); };
	f.window.render(80);
	const event: TuiMouseEvent = { type: "press", button: "left", x: 6, y: 0, screenX: 6, screenY: 30, width: 80, height: 1, shift: false, ctrl: false, alt: false };
	expect(f.window.handleMouse(event)?.handled).toBe(true);
	expect(f.window.handleMouse({ ...event, x: 30 })).toBeUndefined();
	expect(f.window.handleMouse({ ...event, y: 1 })).toBeUndefined();
	expect(f.window.handleMouse({ ...event, button: "right" })).toBeUndefined();
	expect(f.window.handleMouse({ ...event, x: 80, screenX: 80 })).toBeUndefined();
	expect(actions).toEqual(["toggle"]);
	const changed = Promise.withResolvers<void>();
	const window = new ChatWindow({ herdr: f.herdr, paneId: "main", changed: async () => changed.resolve(), redraw: () => {}, error: (message) => changed.reject(new Error(message)) });
	window.render(80);
	window.handleMouse({ ...event, type: "click" });
	await changed.promise;
	expect(f.calls).toContainEqual(["pane", "zoom", "main", "--toggle"]);
	expect(window.maximized).toBe(true);
}, 5_000);

test("native zoom press survives a streamed redraw before release", () => {
	const f = fixture();
	const actions: string[] = [];
	f.window.action = async (mode) => { actions.push(mode); };
	f.window.render(80);
	const press: TuiMouseEvent = { type: "press", button: "left", x: 6, y: 0, screenX: 6, screenY: 30, width: 80, height: 1, shift: false, ctrl: false, alt: false };

	f.window.handleMouse(press);
	f.window.summary = "streamed response";
	f.window.render(80);

	expect(actions).toEqual(["toggle"]);
});

test("native zoom press and synthesized click dispatch only once", () => {
	const f = fixture();
	const actions: string[] = [];
	f.window.action = async (mode) => { actions.push(mode); };
	f.window.render(80);
	const press: TuiMouseEvent = { type: "press", button: "left", x: 6, y: 0, screenX: 6, screenY: 30, width: 80, height: 1, shift: false, ctrl: false, alt: false };

	f.window.handleMouse(press);
	f.window.handleMouse({ ...press, type: "click" });

	expect(actions).toEqual(["toggle"]);
});

test("hidden dashboard sizing leaves the tiled layout alone during zoom", async () => {
	const f = fixture();
	f.state.zoomed = true;
	const sizer = new AutoSizer(f.herdr, "main", "height", 0);
	await sizer.tick(1, () => 10);
	expect(f.calls.some((args) => args[1] === "resize")).toBe(false);
	f.state.zoomed = false;
	await sizer.tick(2, () => 10);
	expect(f.calls.some((args) => args[1] === "resize")).toBe(true);
});
