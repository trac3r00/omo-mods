import { describe, expect, test } from "bun:test";
import type { AgentActivity } from "../src/modules/activity/collect.ts";
import { ControlRoom } from "../src/modules/activity/control-room.ts";
import { renderActivity } from "../src/modules/activity/render.ts";
import { Herdr } from "../src/shared/herdr.ts";

const agents: AgentActivity[] = ["w1:p1", "w1:p2", "w1:p3"].map((paneId, i) => ({ paneId, agent: "omo", status: i === 0 ? "working" : "idle", title: `agent ${i + 1}`, focused: false }));
const UP = "\x1b[A";
const DOWN = "\x1b[B";

describe("ControlRoom keys", () => {
	test("arrows and j/k move the selection within bounds; enter jumps to it", () => {
		const room = new ControlRoom();
		room.key(UP, agents);
		expect(room.selectedAgent(agents)?.paneId).toBe("w1:p1");
		room.key(DOWN, agents);
		room.key("j", agents);
		room.key("j", agents);
		expect(room.key("\r", agents)).toEqual({ kind: "focus", paneId: "w1:p3" });
		room.key("k", agents);
		expect(room.key("f", agents)).toEqual({ kind: "focus", paneId: "w1:p2" });
	});

	test("s opens a steer draft: typing, backspace, enter sends; q is text while typing", () => {
		const room = new ControlRoom();
		room.key("s", agents);
		for (const ch of ["f", "i", "x", "q"]) expect(room.key(ch, agents)).toBeUndefined();
		room.key("\x7f", agents);
		expect(room.hint()).toContain("fix");
		expect(room.key("\r", agents)).toEqual({ kind: "prompt", paneId: "w1:p1", text: "fix" });
		expect(room.draft).toBeUndefined();
	});

	test("escape cancels a draft, x interrupts, q quits, and nothing fires without agents", () => {
		const room = new ControlRoom();
		room.key("s", agents);
		room.key("a", agents);
		expect(room.key("\x1b", agents)).toBeUndefined();
		expect(room.draft).toBeUndefined();
		expect(room.key("x", agents)).toEqual({ kind: "interrupt", paneId: "w1:p1" });
		expect(room.key("\r", [])).toBeUndefined();
		expect(room.key("q", agents)).toEqual({ kind: "quit" });
	});
});

describe("control room wiring", () => {
	test("actions map to the herdr agent CLI", async () => {
		const calls: string[][] = [];
		const herdr = new Herdr(async (args) => {
			calls.push(args);
			return "{}";
		}, "w1:p9");
		await herdr.focusAgent("w1:p2");
		await herdr.promptAgent("w1:p2", "run the tests");
		await herdr.interruptAgent("w1:p2");
		expect(calls).toEqual([
			["agent", "focus", "w1:p2"],
			["agent", "prompt", "w1:p2", "run the tests"],
			["agent", "send-keys", "w1:p2", "esc"],
		]);
	});

	test("the pane marks the selected agent and shows quota lines", () => {
		const plain = renderActivity({ at: 0, tasks: [], agents, herdr: true }, 100, 0, [], { selectedPane: "w1:p2", quota: ["Claude: acct-1 40% left"] })
			.map((line) => line.replace(/\x1b\[[0-9;]*m/g, ""));
		expect(plain.find((line) => line.includes("agent 2"))?.startsWith("›")).toBe(true);
		expect(plain.find((line) => line.includes("agent 1"))?.startsWith("›")).toBe(false);
		expect(plain.some((line) => line.includes("Claude: acct-1 40% left"))).toBe(true);
	});
});
