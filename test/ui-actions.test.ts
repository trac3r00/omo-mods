import { afterEach, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentActivity, TaskActivity, TaskState } from "../src/modules/activity/collect.ts";
import { ControlRoom } from "../src/modules/activity/control-room.ts";
import { buildActionPrompt, collectActions, reconcileActions, RESOLVED_LIMIT, sanitizeActionText, type ActionItem, type TrackedAction } from "../src/modules/dashboard/actions.ts";
import { actionsPaneRenderer } from "../src/modules/dashboard/actions-pane.ts";
import { writeOwner } from "../src/modules/dashboard/config.ts";
import { deliver, deliveryTarget, inboxDir, pendingMessages, postMessage, takeReceipt, writeReceipt } from "../src/modules/dashboard/agent-inbox.ts";
import { applyEntry, emptyView, SessionLogFollower } from "../src/modules/dashboard/log.ts";
import { fixTodoInput, latestTodos, resolveReference } from "../src/modules/todo/resolve.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function box(): string {
	const dir = mkdtempSync(join(tmpdir(), "ui-actions-"));
	dirs.push(dir);
	return dir;
}
const task = (id: string, state: TaskState): TaskActivity => ({ id, name: id, summary: id, state, updatedAt: 1, depth: 0, sessions: [] });
const item = (id: string): ActionItem => ({ id, kind: "unrun", sourceId: id, title: id, detail: id });
const call = (id: string) => ({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name: "request_user_input", arguments: {
	questions: [{ header: "fixture-header", question: "fixture-question", options: ["a", "b"] }],
} }] } });
const result = (id: string, details: unknown, isError = false) => ({ type: "message", message: { role: "toolResult", toolCallId: id, toolName: "request_user_input", details, isError } });
const settled = (id: string) => ({ type: "custom", customType: "ask-user:settlement", data: { requestId: id, status: "answered" } });

test("actions retain only actionable states in source priority order with stable unique ids", () => {
	const view = { ...emptyView(), questions: { q1: { id: "q1", title: "q", detail: "" } }, todos: [{ name: "Build", tasks: [{ content: "todo", status: "pending" as const }] }] };
	const input = { sessionId: "s1", view, tasks: [task("live", "running"), task("done", "done"), task("failed", "failed"), task("queued", "queued")],
		jobs: [{ id: "j1", kind: "background" as const, description: "job", startedAt: 0, endedAt: 1, ended: "exit", exitCode: 2 }], goal: { status: "blocked" } };
	const actions = collectActions(input);
	expect(actions.map(action => [action.kind, action.sourceId])).toEqual([
		["needs-input", "q1"], ["blocked", "goal"], ["blocked", "failed"], ["blocked", "job:background:j1"], ["unrun", "queued"], ["unrun", "todo:Build/todo"],
	]);
	expect(collectActions(input).map(action => action.id)).toEqual(actions.map(action => action.id));
	expect(new Set(actions.map(action => action.id)).size).toBe(6);
	expect(collectActions({ ...input, sessionId: "s2" }).map(action => action.id)).not.toEqual(actions.map(action => action.id));
});

test("action reconciliation preserves drafts through resolution and reopening and bounds history", () => {
	const previous: TrackedAction[] = [{ ...item("a"), firstSeen: 1, lastSeen: 2, draft: "user-draft" }];
	const resolved = reconcileActions(previous, [], 3);
	expect(resolved[0]).toMatchObject({ resolvedAt: 3, draft: "user-draft" });
	expect(reconcileActions(resolved, [], 4)[0]?.resolvedAt).toBe(3);
	const reopened = reconcileActions(resolved, [item("a"), item("a")], 5);
	expect(reopened).toHaveLength(1);
	expect(reopened[0]).toMatchObject({ firstSeen: 1, lastSeen: 5, draft: "user-draft" });
	expect(reopened[0]?.resolvedAt).toBeUndefined();
	const history = Array.from({ length: 70 }, (_, i) => ({ ...item(`r${i}`), firstSeen: 0, lastSeen: 0, resolvedAt: i + 1 }));
	const bounded = reconcileActions(history, [item("live")], 100);
	expect(bounded).toHaveLength(RESOLVED_LIMIT + 1);
	expect(bounded.at(-1)?.id).toBe("r20");
});

test("action context strips terminal control sequences and preserves dispatch fields", () => {
	expect(sanitizeActionText("\x1b]0;pwn\x07a\x1b[31mb\r\n한글\x00")).toBe("ab\n한글");
	expect(sanitizeActionText("a\x1b]8;;http://x\x1b\\link\x1b]8;;\x1b\\b")).toBe("alinkb");
	const prompt = buildActionPrompt({ ...item("id"), sourceId: "source-1", kind: "blocked", title: "fixture\x1b[31m", detail: "detail\x07" });
	expect(prompt.split(/\s/, 1)).toEqual(["$prompt-builder"]);
	expect(prompt.split("\n")).toContain("source: source-1");
	expect(prompt.split("\n")).toContain("kind: blocked");
	expect(prompt).not.toMatch(/[\x00-\x08\x1b]/);
});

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

test("draft edits persist across pane recreation without sending agent input", () => {
	const root = box();
	const dataDir = join(root, "data");
	const sessionsDir = join(root, "sessions");
	const taskDir = join(root, "tasks");
	mkdirSync(sessionsDir);
	mkdirSync(taskDir);
	const sessionFile = join(sessionsDir, "2026_owner.jsonl");
	writeFileSync(sessionFile, JSON.stringify(call("q1")) + "\n");
	writeOwner(dataDir, "p1", { sessionId: "owner", pid: process.pid, sessionFile, updatedAt: 100 });
	const commands: string[][] = [];
	const options = { dataDir, ownerPane: "p1", sessionsDir, taskDir, now: () => 100, rows: () => 30,
		quota: () => ({ providers: [], api: [] }), run: async (args: string[]) => { commands.push(args); return "{}"; } };
	const pane = actionsPaneRenderer(options);
	pane.render(80, 0);
	for (const key of ["\r", "e", "ab", "\x1b[D", "\x7f", "X", "\x1b"]) pane.onKey(key);
	const path = join(dataDir, "dashboard", "actions", "p1.json");
	const state: { items: Array<{ id: string; draft?: string }> } = JSON.parse(readFileSync(path, "utf8"));
	expect(state.items[0]?.draft?.endsWith("Xb")).toBe(true);
	const replacement = actionsPaneRenderer(options);
	replacement.render(80, 0);
	replacement.onKey("\r");
	expect(replacement.render(80, 0).join("\n")).toContain("Xb");
	expect(commands.some(args => args[0] === "agent" || ["run", "send-text", "send-keys"].includes(args[1] ?? ""))).toBe(false);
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
