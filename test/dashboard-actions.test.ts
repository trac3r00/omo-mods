import { describe, expect, test } from "bun:test";
import type { TaskActivity, TaskState } from "../src/modules/activity/collect.ts";
import {
	type ActionItem,
	type ActionView,
	buildActionPrompt,
	collectActions,
	PROMPT_SKILL_TOKEN,
	RESOLVED_LIMIT,
	reconcileActions,
	sanitizeActionText,
	type TrackedAction,
} from "../src/modules/dashboard/actions.ts";
import type { BackgroundJob } from "../src/modules/dashboard/jobs.ts";
import { emptyView } from "../src/modules/dashboard/log.ts";

const task = (id: string, state: TaskState): TaskActivity => ({ id, name: `name-${id}`, summary: `summary-${id}`, state, updatedAt: 1, depth: 0, sessions: [] });
const job = (id: string, extra: Partial<BackgroundJob> = {}): BackgroundJob => ({ id, kind: "background", description: `job-${id}`, startedAt: 1, ...extra });
const viewWith = (extra: Partial<ActionView> = {}): ActionView => ({ ...emptyView(), ...extra });
const item = (id: string, kind: ActionItem["kind"] = "unrun"): ActionItem => ({ id, kind, sourceId: `src-${id}`, title: `t-${id}`, detail: `d-${id}` });

describe("collectActions", () => {
	test("#given mixed sources #when collected #then kinds and ordering follow the contract", () => {
		const view = viewWith({
			questions: { q1: { id: "q1", title: "Which?", detail: "pick" } },
			todos: [{ name: "Build", tasks: [{ content: "write", status: "pending" }, { content: "run", status: "in_progress" }, { content: "old", status: "completed" }, { content: "skip", status: "abandoned" }] }],
		});
		const items = collectActions({
			sessionId: "s1",
			view,
			tasks: [task("t-run", "running"), task("t-done", "done"), task("t-cancel", "cancelled"), task("t-fail", "failed"), task("t-int", "interrupted"), task("t-stale", "stale"), task("t-queued", "queued")],
			jobs: [job("j-ok", { endedAt: 2, ended: "exit", exitCode: 0 }), job("j-bad", { endedAt: 2, ended: "exit", exitCode: 2 }), job("j-paused", { paused: true }), job("j-live")],
			goal: { status: "blocked", reason: "needs key" },
		});
		expect(items.map((i) => [i.kind, i.sourceId])).toEqual([
			["needs-input", "q1"],
			["blocked", "goal"],
			["blocked", "t-fail"],
			["blocked", "t-int"],
			["blocked", "t-stale"],
			["blocked", "job:background:j-bad"],
			["blocked", "job:background:j-paused"],
			["unrun", "t-queued"],
			["unrun", items[8]?.sourceId ?? ""],
		]);
		expect(items).toHaveLength(9);
		expect(items[8]?.kind).toBe("unrun");
	});

	test("#given no questions field and a non-blocked goal #when collected #then nothing opens", () => {
		expect(collectActions({ sessionId: "s", view: viewWith(), tasks: [], jobs: [], goal: { status: "active" } })).toEqual([]);
	});

	test("#given repeated collection #when ids compared #then they are stable and unique", () => {
		const input = { sessionId: "s", view: viewWith({ todos: [{ name: "P", tasks: [{ content: "a", status: "pending" as const }, { content: "a", status: "pending" as const }] }] }), tasks: [task("x", "queued")], jobs: [] };
		const first = collectActions(input);
		const second = collectActions({ ...input, view: viewWith({ todos: [{ name: "Z", tasks: [] }, ...input.view.todos] }) });
		expect(first.map((i) => i.id)).toEqual(second.map((i) => i.id));
		expect(new Set(first.map((i) => i.id)).size).toBe(first.length);
		expect(first).toHaveLength(2);
	});

	test("#given colliding-looking inputs #when collected #then ids stay distinct", () => {
		const view = (phase: string, content: string): ActionView => viewWith({ todos: [{ name: phase, tasks: [{ content, status: "pending" }] }] });
		const todoId = (phase: string, content: string, sessionId = "s"): string | undefined => collectActions({ sessionId, view: view(phase, content), tasks: [], jobs: [] })[0]?.id;
		expect(todoId("a:b", "c")).not.toBe(todoId("a", "b:c"));
		expect(todoId("a", "b")).not.toBe(todoId("a", "b", "other"));
		const same = "x";
		const ids = collectActions({
			sessionId: "s",
			view: viewWith({ questions: { [same]: { id: same, title: "q", detail: "" } }, todos: [{ name: "p", tasks: [{ content: same, status: "pending" }] }] }),
			tasks: [task(same, "queued")],
			jobs: [job(same, { paused: true })],
		}).map((i) => i.id);
		expect(ids).toHaveLength(4);
		expect(new Set(ids).size).toBe(4);
	});

	test("#given todo order changes #when collected #then id does not depend on position", () => {
		const a = { content: "alpha", status: "pending" as const };
		const b = { content: "beta", status: "pending" as const };
		const idOf = (todos: ActionView["todos"], content: string): string | undefined =>
			collectActions({ sessionId: "s", view: viewWith({ todos }), tasks: [], jobs: [] }).find((i) => i.title === content)?.id;
		expect(idOf([{ name: "P", tasks: [a, b] }], "beta")).toBe(idOf([{ name: "P", tasks: [b, a] }], "beta"));
	});

	test("#given hostile text #when collected #then control sequences never reach items", () => {
		const items = collectActions({ sessionId: "s", view: viewWith({ questions: { q: { id: "q", title: "\x1b]0;pwn\x07Ti\x1b[31mtle", detail: "l1\r\nl2\x00" } } }), tasks: [], jobs: [] });
		expect(items[0]?.title).toBe("Title");
		expect(items[0]?.detail).toBe("l1\nl2");
	});
});

describe("sanitizeActionText", () => {
	test("#given ANSI and controls #when sanitized #then newlines and Unicode survive", () => {
		expect(sanitizeActionText("\x1b[1;31m안녕\x1b[0m\n🙂\tok\x07\x1b[2J\x7f")).toBe("안녕\n🙂\tok");
		expect(sanitizeActionText("a\x1b]8;;http://x\x1b\\link\x1b]8;;\x1b\\b")).toBe("alinkb");
		expect(sanitizeActionText("\x1bPdevice\x1b\\z\x9b31mq")).toBe("zq");
	});
});

describe("reconcileActions", () => {
	test("#given a new item #when reconciled #then it opens with first and last seen", () => {
		expect(reconcileActions([], [item("a")], 10)).toEqual([{ ...item("a"), firstSeen: 10, lastSeen: 10 }]);
	});

	test("#given an edited draft #when reseen with new text #then draft and firstSeen persist", () => {
		const prev: TrackedAction[] = [{ ...item("a"), firstSeen: 1, lastSeen: 2, draft: "mine" }];
		const next = reconcileActions(prev, [{ ...item("a"), detail: "newer" }], 9);
		expect(next[0]).toMatchObject({ id: "a", firstSeen: 1, lastSeen: 9, draft: "mine", detail: "newer" });
		expect(next[0]?.resolvedAt).toBeUndefined();
	});

	test("#given a vanished item #when reconciled #then it resolves once and keeps its draft", () => {
		const prev: TrackedAction[] = [{ ...item("a"), firstSeen: 1, lastSeen: 2, draft: "keep" }];
		const resolved = reconcileActions(prev, [], 5);
		expect(resolved[0]).toMatchObject({ id: "a", resolvedAt: 5, draft: "keep" });
		expect(reconcileActions(resolved, [], 99)[0]?.resolvedAt).toBe(5);
	});

	test("#given a resolved id #when it recurs #then it reopens without duplicating", () => {
		const prev: TrackedAction[] = [{ ...item("a"), firstSeen: 1, lastSeen: 2, resolvedAt: 5, draft: "d" }];
		const next = reconcileActions(prev, [item("a")], 20);
		expect(next).toHaveLength(1);
		expect(next[0]).toMatchObject({ id: "a", firstSeen: 1, lastSeen: 20, draft: "d" });
		expect(next[0]?.resolvedAt).toBeUndefined();
	});

	test("#given duplicate live ids #when reconciled #then one entry remains", () => {
		expect(reconcileActions([], [item("a"), item("a")], 1)).toHaveLength(1);
	});

	test("#given many resolved items #when reconciled #then only the newest 50 stay and open items all stay", () => {
		const resolved: TrackedAction[] = Array.from({ length: 70 }, (_, n) => ({ ...item(`r${n}`), firstSeen: 0, lastSeen: 0, resolvedAt: n + 1 }));
		const open = Array.from({ length: 60 }, (_, n) => item(`o${n}`));
		const next = reconcileActions(resolved, open, 1000);
		const stillResolved = next.filter((i) => i.resolvedAt !== undefined);
		expect(next.filter((i) => i.resolvedAt === undefined)).toHaveLength(60);
		expect(stillResolved).toHaveLength(RESOLVED_LIMIT);
		expect(stillResolved[0]?.id).toBe("r69");
		expect(stillResolved.at(-1)?.id).toBe("r20");
	});
});

describe("buildActionPrompt", () => {
	test("#given an item #when built #then routing token and source fields are structural", () => {
		const it: ActionItem = { id: "s:question:q", kind: "needs-input", sourceId: "q-123", title: "Pick one", detail: "line1\nline2" };
		const lines = buildActionPrompt(it).split("\n");
		expect(lines[0]).toBe(`${PROMPT_SKILL_TOKEN} Pick one`);
		expect(lines).toContain("source: q-123");
		expect(lines).toContain("kind: needs-input");
		expect(lines).toContain("detail: line1");
		expect(lines).toContain("line2");
		expect(lines.some((l) => l.startsWith("outcome:"))).toBe(true);
		expect(lines.some((l) => l.startsWith("verify:"))).toBe(true);
	});

	test("#given hostile fields #when built #then no control characters remain", () => {
		const out = buildActionPrompt({ ...item("a"), title: "x\x1b[31my", detail: "\x07d" });
		expect(out.split("\n")[0]).toBe(`${PROMPT_SKILL_TOKEN} xy`);
		expect(out.includes("\x1b")).toBe(false);
		expect(out.includes("\x07")).toBe(false);
	});
});
