import { afterEach, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentActivity, TaskActivity, TaskState } from "../src/modules/activity/collect.ts";
import { ControlRoom } from "../src/modules/activity/control-room.ts";
import { deliver, deliveryTarget, inboxDir, pendingMessages, postMessage, takeReceipt, writeReceipt } from "../src/modules/dashboard/agent-inbox.ts";
import { applyEntry, emptyView, SessionLogFollower } from "../src/modules/dashboard/log.ts";
import todoModule from "../src/modules/todo/index.ts";
import { fixTodoInput, latestTodos, resolveReference } from "../src/modules/todo/resolve.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function box(): string {
	const dir = mkdtempSync(join(tmpdir(), "ui-actions-"));
	dirs.push(dir);
	return dir;
}
const task = (id: string, state: TaskState): TaskActivity => ({ id, name: id, summary: id, state, updatedAt: 1, depth: 0, sessions: [] });
const call = (id: string) => ({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name: "request_user_input", arguments: {
	questions: [{ header: "fixture-header", question: "fixture-question", options: ["a", "b"] }],
} }] } });
const result = (id: string, details: unknown, isError = false) => ({ type: "message", message: { role: "toolResult", toolCallId: id, toolName: "request_user_input", details, isError } });
const settled = (id: string) => ({ type: "custom", customType: "ask-user:settlement", data: { requestId: id, status: "answered" } });

test.each(["answer", "settlement", "error", "cancel"] as const)("pending question resolves via %s and cannot resurrect on replay", terminal => {
	const view = emptyView();
	applyEntry(view, call("q1"));
	applyEntry(view, result("q1", { accepted: true, status: "pending" }));
	expect(Object.keys(view.questions ?? {})).toEqual(["q1"]);
	expect(view.questions?.q1?.detail).toContain("fixture-question");
	const entry = terminal === "answer"
		? { type: "message", message: { role: "user", content: "[Answer to question q1]\na" } }
		: terminal === "settlement" ? settled("q1") : result("q1", { status: "cancelled" }, terminal === "error");
	applyEntry(view, entry);
	applyEntry(view, call("q1"));
	expect(view.questions).toEqual({});
});

test("question settlement order, malformed calls, and feed trimming do not corrupt unresolved state", () => {
	const view = emptyView();
	applyEntry(view, settled("finished"));
	applyEntry(view, call("finished"));
	applyEntry(view, call("open"));
	applyEntry(view, { type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "bad", name: "ask_user_question", arguments: { questions: "invalid" } }] } });
	for (let i = 0; i < 405; i++) applyEntry(view, { type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: `t${i}`, name: "read" }] } });
	expect(Object.keys(view.questions ?? {})).toEqual(["open"]);
	const path = join(box(), "session.jsonl");
	writeFileSync(path, [call("q1"), call("q2"), settled("q1")].map(entry => JSON.stringify(entry)).join("\n") + "\n");
	const follower = new SessionLogFollower(path);
	expect(Object.keys(follower.refresh().questions ?? {})).toEqual(["q2"]);
	appendFileSync(path, JSON.stringify(settled("q2")) + "\n");
	expect(follower.refresh().questions).toEqual(new SessionLogFollower(path).refresh().questions);
});

test("inbox receipts retire a message once and task lookup rejects traversal", () => {
	const root = box();
	const dir = inboxDir(root, "p1");
	const id = postMessage(dir, "st_1", "fixture", 5);
	expect(pendingMessages(dir)).toMatchObject([{ id, taskId: "st_1", text: "fixture" }]);
	writeReceipt(dir, { id, ok: true, via: "agent", at: 6 });
	expect(pendingMessages(dir)).toEqual([]);
	expect(takeReceipt(dir, id)).toEqual({ id, ok: true, via: "agent", at: 6 });
	expect(takeReceipt(dir, id)).toBeUndefined();
	const tasks = join(root, "tasks");
	mkdirSync(tasks);
	writeFileSync(join(tasks, "st_1.json"), JSON.stringify({ task_id: "st_1", status: "running", run_start_epoch: 3, name: "parser" }));
	expect(deliveryTarget([tasks], "st_1")).toEqual({ name: "parser", live: true, runEpoch: 3 });
	expect(deliveryTarget([tasks], "../st_1")).toBeUndefined();
});

test.each(["eval_handle_stale", "eval_handle_forbidden"] as const)("agent delivery handles %s without silently retrying forbidden access", async code => {
	const relayed: string[] = [];
	const receipt = await deliver({ id: "m1", taskId: "st_1", text: "fixture", at: 1 }, {
		sender: { send: async () => { throw Object.assign(new Error(code), { code }); } },
		ownerSessionId: "owner", task: () => ({ name: "parser", live: true, runEpoch: 3 }), now: () => 9,
		viaSession: async text => { relayed.push(text); },
	});
	expect(receipt.ok).toBe(code === "eval_handle_stale");
	expect(relayed).toHaveLength(code === "eval_handle_stale" ? 1 : 0);
	if (code === "eval_handle_stale") {
		expect(relayed[0]).toContain("task_send");
		expect(relayed[0]).toContain("st_1");
	} else expect(receipt.error).toContain(code);
});

test("control room navigation clamps selection and draft input cannot trigger commands", () => {
	const agents: AgentActivity[] = ["p1", "p2"].map(paneId => ({ paneId, agent: "pi", status: "working", title: paneId, focused: false }));
	const room = new ControlRoom();
	for (const key of ["j", "j", "j"]) room.key(key, agents);
	expect(room.key("\r", agents)).toEqual({ kind: "focus", paneId: "p2" });
	room.key("s", agents);
	room.key("q", agents);
	expect(room.key("\r", agents)).toEqual({ kind: "prompt", paneId: "p2", text: "q" });
	expect(room.key("x", [])).toBeUndefined();
	const running = task("live", "running");
	const failed = task("failed", "failed");
	const tasks = [running, failed];
	expect(room.keyInTasks("r", tasks)).toBeUndefined();
	expect(room.keyInTasks("x", tasks)).toEqual({ kind: "task-stop", task: running });
	room.keyInTasks("j", tasks);
	expect(room.keyInTasks("r", tasks)).toEqual({ kind: "task-resume", task: failed });
});

test("a failed todo update cannot erase the dashboard or the reference resolver's list", () => {
	const phases = [{ name: "Ship", tasks: [{ content: "Run checks", status: "pending" as const }] }];
	const entries = [
		{ type: "custom", customType: "senpi.todo-state", data: { phases } },
		{ type: "message", message: { role: "toolResult", toolName: "todo", isError: true, details: { phases: [] } } },
	];
	const view = emptyView();
	for (const entry of entries) applyEntry(view, entry);
	expect([view.todos, latestTodos(entries)]).toEqual([phases, phases]);
	const clear = { type: "message", message: { role: "toolResult", toolName: "todowrite", details: { phases: [] } } };
	applyEntry(view, clear);
	expect([view.todos, latestTodos([...entries, clear])]).toEqual([[], []]);
});

test("the activity feed and events agree on nonzero exits and cancellation", () => {
	const view = emptyView();
	for (const [id, details] of [["a", { exitCode: 9 }], ["b", { cancelled: true, exitCode: 0 }], ["c", { exitCode: 0 }]] as const) {
		applyEntry(view, { type: "message", message: { role: "assistant", content: [{ type: "toolCall", name: "bash", id }] } });
		applyEntry(view, { type: "message", message: { role: "toolResult", toolCallId: id, toolName: "bash", isError: false, details } });
	}
	expect(view.feed.map(item => item.kind === "tool" && item.status)).toEqual(["error", "error", "ok"]);
	expect(view.events?.map(item => item.status)).toEqual(["error", "error", "ok"]);
});

test("out-of-order and duplicate results preserve the remaining parallel tool", () => {
	const view = emptyView();
	applyEntry(view, { type: "message", message: { role: "assistant", content: [
		{ type: "toolCall", id: "a", name: "read" }, { type: "toolCall", id: "b", name: "bash" },
	] } });
	for (const id of ["b", "b", "unrelated", "a"]) {
		applyEntry(view, { type: "message", message: { role: "toolResult", toolCallId: id } });
		expect(view.tool).toBe(id === "a" ? undefined : "read");
	}
});

test("todo resolution repairs unique near matches but refuses ambiguity and exact references", () => {
	expect(resolveReference("Run full check.", ["Run full check", "Run full check after layout"])).toBe("Run full check");
	expect(resolveReference("Run full check", ["Run full check after sizing", "Run full check after layout"])).toBeUndefined();
	expect(resolveReference("Exact task", ["Exact task"])).toBeUndefined();
	const phases = latestTodos([{ type: "custom", customType: "senpi.todo-state", data: { phases: [{ name: "Old", tasks: [] }] } },
		{ type: "message", message: { role: "toolResult", toolName: "todo", details: { phases: [{ name: "Verification", tasks: [{ content: "Run full check after layout changes", status: "pending" }] }] } } }]);
	const input: Record<string, unknown> = { op: "done", task: "run full check after layout changes and sizing", phase: "verification phase" };
	expect(fixTodoInput(input, phases).map(change => change.field)).toEqual(["task", "phase"]);
	expect(input).toMatchObject({ task: "Run full check after layout changes", phase: "Verification" });
});

test("todo near-miss repair reads the engine's async session branch", async () => {
	let onToolCall: ((event: unknown, ctx: unknown) => Promise<unknown>) | undefined;
	const pi = { on: (name: string, handler: typeof onToolCall) => { if (name === "tool_call") onToolCall = handler; } };
	todoModule(pi as never, undefined as never);
	const branch = [{ type: "custom", customType: "senpi.todo-state", data: { phases: [{ name: "Build", tasks: [{ content: "Fix engine entry discovery", status: "pending" }] }] } }];
	const ctx = { sessionManager: { getBranch: async () => branch }, ui: { notify: () => undefined } };
	const input: Record<string, unknown> = { op: "done", task: "fix engine entry discovery." };
	await onToolCall?.({ toolName: "todo", input }, ctx);
	expect(input.task).toBe("Fix engine entry discovery");
});
