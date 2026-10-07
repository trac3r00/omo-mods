import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyEntry, emptyView, SessionLogFollower } from "../src/modules/dashboard/log.ts";
import type { SessionView } from "../src/modules/dashboard/log.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const claudeArgs = { questions: [{ header: "Scope", question: "Which packages should the migration touch?", options: [{ label: "core" }, { label: "cli" }] }] };
const codexArgs = { questions: [{ id: "q1", header: "Mode", question: "Pick a mode", options: ["fast", "safe"] }] };

const call = (id: string, name: string, args: unknown) => ({
	type: "message",
	message: { role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] },
});
const result = (id: string, name: string, details: unknown, isError = false) => ({
	type: "message",
	message: { role: "toolResult", toolCallId: id, toolName: name, isError, content: [{ type: "text", text: "x" }], details },
});
const asked = (requestId: string, headers: string[]) => ({ type: "custom", customType: "ask-user:question", data: { requestId, headers } });
const settled = (requestId: string, status: string) => ({ type: "custom", customType: "ask-user:settlement", data: { requestId, status } });
const user = (text: string) => ({ type: "message", message: { role: "user", content: [{ type: "text", text }] } });
const fold = (entries: unknown[], view: SessionView = emptyView()): SessionView => {
	for (const entry of entries) applyEntry(view, entry);
	return view;
};
const open = (view: SessionView): string[] => Object.keys(view.questions ?? {});

describe("durable question folding", () => {
	test("#given a blocking call #when no result yet #then it is unresolved with full text, and a terminal result resolves it", () => {
		const view = fold([call("b1", "ask_user_question", claudeArgs)]);
		expect(open(view)).toEqual(["b1"]);
		expect(view.questions?.b1?.detail).toContain("Which packages should the migration touch?");
		expect(view.questions?.b1?.detail).toContain("core");
		applyEntry(view, result("b1", "ask_user_question", { status: "answered" }));
		expect(open(view)).toEqual([]);
	});

	test("#given a nonblocking accepted result #when folded #then it stays pending until the answer frame", () => {
		const view = fold([
			call("n1", "request_user_input", codexArgs),
			asked("n1", ["Mode"]),
			result("n1", "request_user_input", { accepted: true, requestId: "n1", status: "pending" }),
		]);
		expect(open(view)).toEqual(["n1"]);
		applyEntry(view, user("[Answer to question n1]\nMode: fast"));
		expect(open(view)).toEqual([]);
	});

	test("#given a nonblocking question #when a settlement arrives #then it resolves, including cancel", () => {
		const view = fold([call("n2", "request_user_input", codexArgs), asked("n2", ["Mode"])]);
		applyEntry(view, settled("n2", "cancelled"));
		expect(open(view)).toEqual([]);
	});

	test("#given an error or cancel tool result #when folded #then it resolves", () => {
		const view = fold([call("e1", "ask_user_question", claudeArgs), call("e2", "ask_user_question", claudeArgs)]);
		applyEntry(view, result("e1", "ask_user_question", { status: "cancelled" }));
		applyEntry(view, result("e2", "ask_user_question", undefined, true));
		expect(open(view)).toEqual([]);
	});

	test("#given settlement before the call #when the call is replayed #then it is not resurrected", () => {
		const view = fold([settled("r1", "answered"), call("r1", "request_user_input", codexArgs), asked("r1", ["Mode"])]);
		expect(open(view)).toEqual([]);
		const accepted = fold([
			result("r2", "request_user_input", { accepted: true, requestId: "r2", status: "pending" }),
			call("r2", "request_user_input", codexArgs),
			user("[Answer to question r2]\nok"),
			call("r2", "request_user_input", codexArgs),
		]);
		expect(open(accepted)).toEqual([]);
	});

	test("#given the question entry before the call #when both fold #then the fuller call text is kept once", () => {
		const view = fold([asked("o1", ["Scope"]), call("o1", "ask_user_question", claudeArgs)]);
		expect(open(view)).toEqual(["o1"]);
		expect(view.questions?.o1?.detail).toContain("migration");
	});

	test("#given a malformed call or entries #when folded #then nothing is opened and nothing throws", () => {
		const view = fold([
			call("m1", "ask_user_question", { questions: "nope" }),
			call("m2", "ask_user_question", { questions: [{ header: 3 }, null] }),
			call("", "ask_user_question", claudeArgs),
			{ type: "custom", customType: "ask-user:question", data: { requestId: 7, headers: [] } },
			{ type: "custom", customType: "ask-user:settlement", data: null },
		]);
		expect(open(view)).toEqual([]);
	});

	test("#given an oversized question #when folded #then text is bounded", () => {
		const view = fold([call("big", "ask_user_question", { questions: [{ header: "H".repeat(1000), question: "Q".repeat(10_000) }] })]);
		expect(view.questions?.big?.title.length).toBeLessThanOrEqual(160);
		expect(view.questions?.big?.detail.length).toBeLessThanOrEqual(2000);
	});

	test("#given more calls than FEED_LIMIT #when folded #then open questions survive feed trimming", () => {
		const view = fold([call("keep", "ask_user_question", claudeArgs)]);
		for (let i = 0; i < 500; i++) applyEntry(view, call(`t${i}`, "bash", { command: "ls" }));
		expect(open(view)).toEqual(["keep"]);
	});

	test("#given a real log file #when replayed by a fresh follower #then the unresolved set is identical", () => {
		const dir = mkdtempSync(join(tmpdir(), "dash-questions-"));
		dirs.push(dir);
		const path = join(dir, "session.jsonl");
		const lines = [
			call("f1", "ask_user_question", claudeArgs),
			call("f2", "request_user_input", codexArgs),
			asked("f2", ["Mode"]),
			result("f2", "request_user_input", { accepted: true, requestId: "f2", status: "pending" }),
			call("f3", "request_user_input", codexArgs),
			settled("f3", "answered"),
		].map((entry) => JSON.stringify(entry));
		writeFileSync(path, `${lines.join("\n")}\n`);
		const live = new SessionLogFollower(path);
		expect(open(live.refresh()).sort()).toEqual(["f1", "f2"]);
		appendFileSync(path, `${JSON.stringify(result("f1", "ask_user_question", { status: "answered" }))}\n`);
		expect(open(live.refresh())).toEqual(["f2"]);
		expect(open(new SessionLogFollower(path).refresh())).toEqual(["f2"]);
	});

	test("#given a view from emptyView #when inspected #then questions starts empty and legacy views still fold", () => {
		expect(emptyView().questions).toEqual({});
		const { questions: _omitted, ...legacy } = emptyView();
		const view: SessionView = legacy;
		applyEntry(view, call("l1", "ask_user_question", claudeArgs));
		expect(open(view)).toEqual(["l1"]);
	});
});
