import { describe, expect, test } from "bun:test";
import { taskFromRecord } from "../src/modules/activity/collect.ts";
import { ControlRoom, taskRequest } from "../src/modules/activity/control-room.ts";
import { liveFromLog, statsFromRecord } from "../src/modules/activity/detail.ts";
import { taskDetail } from "../src/modules/activity/render.ts";

const strip = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, "");

function record(status: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		task_id: "st_1",
		name: "audit",
		task_summary: "Audit the thing",
		status,
		updated_at: new Date().toISOString(),
		host_pid: 4242,
		child_session_id: "child-1",
		resolved_model: { provider: "openrouter", model_id: "qwen/qwen3.8-flash", display: "qwen3.8-flash" },
		run_stats: { cost_usd: 0.0421, total_tokens: 128_400, tool_calls: 34, turns: 9, tokens_per_second: 57.2, runtime_ms: 91_000 },
		...extra,
	};
}

describe("task records", () => {
	test("run stats, owner process, child session and model key are carried onto the task", () => {
		const task = taskFromRecord(record("running"), Date.now(), Date.now());
		expect(task).toMatchObject({ hostPid: 4242, childSessionId: "child-1", modelKey: "openrouter/qwen/qwen3.8-flash", stats: { costUsd: 0.0421, toolCalls: 34, turns: 9 } });
		expect(statsFromRecord(undefined)).toBeUndefined();
	});
});

describe("live view of a child session", () => {
	const line = (message: Record<string, unknown>): string => JSON.stringify({ type: "message", message });
	test("a tool call without its result is the current tool; context is the latest prompt size", () => {
		const log = [
			line({ role: "assistant", usage: { input: 1_000, cacheRead: 9_000, cacheWrite: 0 }, content: [{ type: "toolCall", name: "read" }] }),
			line({ role: "toolResult", content: [] }),
			line({ role: "assistant", usage: { input: 2_000, cacheRead: 48_000, cacheWrite: 0 }, content: [{ type: "text" }, { type: "toolCall", name: "bash" }] }),
			"{ partial",
		].join("\n");
		expect(liveFromLog(log, 200_000)).toEqual({ tool: "bash", contextTokens: 50_000, contextPercent: 25 });
		expect(liveFromLog([line({ role: "assistant", usage: { input: 5 }, content: [{ type: "toolCall", name: "read" }] }), line({ role: "toolResult" })].join("\n"))).toEqual({ contextTokens: 5 });
	});

	test("the detail line shows cost, tokens, tools, speed, context and the running tool", () => {
		const task = { ...taskFromRecord(record("running"), Date.now(), Date.now())!, live: { tool: "bash", contextTokens: 50_000, contextPercent: 25 } };
		expect(strip(taskDetail(task))).toBe("$0.042 · 128k tok · 34 tools · 57 tok/s · ctx 25% ▸ bash");
	});
});

describe("control room task mode", () => {
	test("t switches modes; stop is offered for running tasks and resume only for finished ones", () => {
		const room = new ControlRoom();
		const running = taskFromRecord(record("running"), Date.now(), Date.now())!;
		const failed = taskFromRecord(record("failed", { task_id: "st_2" }), Date.now(), Date.now())!;
		expect(room.key("t", [])).toBeUndefined();
		expect(room.mode).toBe("tasks");
		expect(room.keyInTasks("r", [running, failed])).toBeUndefined();
		expect(room.keyInTasks("x", [running, failed])).toEqual({ kind: "task-stop", task: running });
		room.keyInTasks("j", [running, failed]);
		expect(room.keyInTasks("x", [running, failed])).toBeUndefined();
		expect(room.keyInTasks("r", [running, failed])).toEqual({ kind: "task-resume", task: failed });
		room.keyInTasks("t", []);
		expect(room.mode).toBe("agents");
	});

	test("requests name the task and the tool the owning session should use", () => {
		const task = taskFromRecord(record("running"), Date.now(), Date.now())!;
		expect(taskRequest("task-stop", task)).toContain("task_cancel");
		expect(taskRequest("task-resume", task)).toContain("task_send");
		expect(taskRequest("task-stop", task)).toContain("st_1");
	});
});
