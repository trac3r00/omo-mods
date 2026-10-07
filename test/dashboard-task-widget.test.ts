import { expect, test } from "bun:test";
import type { ExtensionUIContext } from "@code-yeongyu/senpi";
import { nativeTaskWidgetHidden, routeTaskWidget } from "../src/modules/dashboard/task-widget.ts";

test("OmO's subagent widget hides only while the agent column replacing it is on screen", () => {
	const shown = { subagentPane: true, columnOpen: true, zoomed: false, compact: false };
	expect(nativeTaskWidgetHidden(shown)).toBe(true);
	expect(nativeTaskWidgetHidden({ ...shown, subagentPane: false })).toBe(false);
	expect(nativeTaskWidgetHidden({ ...shown, columnOpen: false })).toBe(false);
	expect(nativeTaskWidgetHidden({ ...shown, zoomed: true })).toBe(false);
	expect(nativeTaskWidgetHidden({ ...shown, compact: true })).toBe(false);
});

test("native task redraws stay hidden without clearing unrelated widgets", () => {
	const writes: Array<{ key: string; content: unknown }> = [];
	const ui: Pick<ExtensionUIContext, "setWidget"> = { setWidget: (key, content) => { writes.push({ key, content }); } };
	const original = ui.setWidget;
	const route = routeTaskWidget(ui);
	route.setHidden(true);
	writes.length = 0;
	ui.setWidget("omo-task", ["first"]);
	ui.setWidget("omo-task", ["latest"]);
	ui.setWidget("unrelated", ["keep"]);
	expect(writes).toEqual([{ key: "unrelated", content: ["keep"] }]);
	route.setHidden(false);
	expect(writes.at(-1)).toEqual({ key: "omo-task", content: ["latest"] });
	route.dispose();
	expect(ui.setWidget).toBe(original);
});

test("OmO's DAG / mass-ulw widget leaves the chat with the subagent widget and each comes back with its own latest content", () => {
	const writes: Array<{ key: string; content: unknown }> = [];
	const ui: Pick<ExtensionUIContext, "setWidget"> = { setWidget: (key, content) => { writes.push({ key, content }); } };
	const route = routeTaskWidget(ui);
	ui.setWidget("omo-dag", ["run 1/3"]);
	ui.setWidget("omo-task", ["agent"]);
	route.setHidden(true);
	expect(writes.slice(-2).sort((a, b) => a.key.localeCompare(b.key))).toEqual([{ key: "omo-dag", content: undefined }, { key: "omo-task", content: undefined }]);
	writes.length = 0;
	ui.setWidget("omo-dag", ["run 2/3"]);
	expect(writes).toEqual([]);
	route.setHidden(false);
	expect(writes).toContainEqual({ key: "omo-dag", content: ["run 2/3"] });
	expect(writes).toContainEqual({ key: "omo-task", content: ["agent"] });
	route.setHidden(true);
	writes.length = 0;
	route.dispose();
	expect(writes).toContainEqual({ key: "omo-dag", content: ["run 2/3"] });
});

test("reload cleanup restores the last native write including removal", () => {
	const writes: unknown[] = [];
	const ui: Pick<ExtensionUIContext, "setWidget"> = { setWidget: (_key, content) => { writes.push(content); } };
	const route = routeTaskWidget(ui);
	route.setHidden(true);
	ui.setWidget("omo-task", ["running"]);
	ui.setWidget("omo-task", undefined);
	route.dispose();
	expect(writes).toEqual([undefined, undefined]);
	ui.setWidget("omo-task", ["next session"]);
	expect(writes.at(-1)).toEqual(["next session"]);
});
