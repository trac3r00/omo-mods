import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEntry } from "@code-yeongyu/senpi";
import { learningCommand } from "../src/modules/learning/index.ts";
import { LearningStore } from "../src/modules/learning/store.ts";

function fixture() {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-ext-learn-"));
	const entries: SessionEntry[] = [];
	const notices: Array<{ message: string; level: string }> = [];
	let sessionId = "session-one";
	const ctx = {
		agentDir,
		cwd: "/project/one",
		sessionManager: { getSessionId: () => sessionId, getBranch: () => entries },
		ui: { notify: (message: string, level: "info" | "error") => notices.push({ message, level }) },
	};
	const store = new LearningStore(join(agentDir, "omo-extension", "learning", "proposals.json"));
	const result = (id: string, text: string, isError = false, exitCode = 0): void => {
		entries.push({
			type: "message", id, parentId: null, timestamp: "2026-09-30T00:00:00Z",
			message: {
				role: "toolResult", toolName: "bash", toolCallId: `call-${id}`,
				content: [{ type: "text", text }], isError,
				...(exitCode === undefined ? {} : { details: { exitCode } }), timestamp: 0,
			},
		});
	};
	return {
		ctx, store, notices, entries, result,
		session: (id: string) => { sessionId = id; },
		[Symbol.dispose]: () => rmSync(agentDir, { recursive: true, force: true }),
	};
}

const record = (entry: string, task = "Fix auth", lesson = "Run the auth integration test before release"): string =>
	`record pass ${entry} | 12 tests pass | ${task} | ${lesson}`;

test.each([
	[0, false, "pass", 1],
	[1, false, "fail", 1],
	[1, false, "pass", 0],
	[0, true, "pass", 0],
	[undefined, false, "pass", 0],
])("native shell evidence requires matching completed status (%s, %s, %s)", async (exitCode, cancelled, outcome, count) => {
	// Given
	using h = fixture();
	h.entries.push({
		type: "message", id: "shell-entry", parentId: null, timestamp: "2026-09-30T00:00:00Z",
		message: { role: "bashExecution", command: "bun test", output: "12 tests pass", exitCode, cancelled, truncated: false, timestamp: 0 },
	});
	// When
	await learningCommand(`outcome ${outcome} shell-entry | 12 tests pass | Fix auth | Check exact execution status`, h.ctx);
	// Then
	const proposals = await h.store.read();
	expect(proposals).toHaveLength(count);
	if (count) expect(proposals[0]?.observations[0]).toMatchObject({ entryId: "shell-entry", tool: "bash" });
});

test("records a passing outcome with the exact tool-result source", async () => {
	// Given
	using h = fixture();
	h.result("entry-1", "12 tests pass\nexit 0");
	// When
	await learningCommand(record("entry-1"), h.ctx);
	// Then
	const proposals = await h.store.read();
	expect(h.notices.at(-1)?.level).toBe("info");
	expect(proposals).toHaveLength(1);
	expect(proposals[0]).toMatchObject({
		cwd: "/project/one", outcome: "pass", status: "pending", lesson: "Run the auth integration test before release",
		observations: [{ sessionId: "session-one", entryId: "entry-1", tool: "bash", excerpt: "12 tests pass" }],
	});
});

test("does not infer a passing shell outcome when the tool result omits execution status", async () => {
	// Given
	using h = fixture();
	h.entries.push({
		type: "message", id: "entry-1", parentId: null, timestamp: "2026-09-30T00:00:00Z",
		message: { role: "toolResult", toolName: "bash", toolCallId: "call-1", content: [{ type: "text", text: "12 tests pass" }], isError: false, timestamp: 0 },
	});
	// When
	await learningCommand(record("entry-1"), h.ctx);
	// Then
	expect(h.notices.at(-1)?.level).toBe("error");
	expect(await h.store.read()).toEqual([]);
});

test("/learn outcome records the same attributable proposal as /learn record", async () => {
	// Given
	using h = fixture();
	h.result("entry-1", "12 tests pass\nexit 0");
	// When
	await learningCommand(record("entry-1").replace(/^record /, "outcome "), h.ctx);
	// Then
	expect((await h.store.read())[0]).toMatchObject({
		task: "Fix auth", outcome: "pass", status: "pending",
		observations: [{ sessionId: "session-one", entryId: "entry-1", excerpt: "12 tests pass" }],
	});
});

test("record and outcome deduplicate the same verified observation", async () => {
	// Given
	using h = fixture();
	h.result("entry-1", "12 tests pass");
	await learningCommand(record("entry-1"), h.ctx);
	// When
	await learningCommand(record("entry-1").replace(/^record /, "outcome "), h.ctx);
	// Then
	expect((await h.store.read())[0]?.observations).toHaveLength(1);
	expect(h.notices.at(-1)?.level).toBe("info");
});

test.each([
	["", "info"],
	["record pass entry-1 | bad | task | lesson", "error"],
	["record pass entry-1 | 12 tests pass | Fix auth", "error"],
	["record pass entry-1 | wrong output | Fix auth | Inspect auth integration", "error"],
	["outcome pass entry-1 | wrong output | Fix auth | Inspect auth integration", "error"],
	["outcome pass entry-1 | 12 tests pass | Fix auth", "error"],
	["record pass missing-entry | 12 tests pass | Fix auth | Inspect auth integration", "error"],
	["record pass entry-2 | 12 tests pass | Fix auth | Inspect auth integration", "error"],
])("empty or malformed input never fabricates outcome evidence: %s", async (input, level) => {
	// Given
	using h = fixture();
	h.result("entry-1", "12 tests pass");
	h.entries.push({ type: "custom", id: "entry-2", parentId: null, timestamp: "2026-09-30T00:00:00Z", customType: "agent_settled" });
	// When
	await learningCommand(input, h.ctx);
	// Then
	expect(h.notices.at(-1)?.level).toBe(level);
	expect(await h.store.read()).toEqual([]);
});

test("does not call a failed tool result a passing outcome", async () => {
	// Given
	using h = fixture();
	h.result("entry-1", "12 tests pass", true, 1);
	// When
	await learningCommand(record("entry-1"), h.ctx);
	// Then
	expect(h.notices.at(-1)?.level).toBe("error");
	expect(await h.store.read()).toEqual([]);
});

test("rejects a self-reported pass without a tool result", async () => {
	// Given
	using h = fixture();
	h.entries.push({
		type: "message", id: "entry-1", parentId: null, timestamp: "2026-09-30T00:00:00Z",
		message: { role: "user", content: "12 tests pass", timestamp: 0 },
	});
	// When
	await learningCommand(record("entry-1"), h.ctx);
	// Then
	expect(h.notices.at(-1)?.level).toBe("error");
	expect(await h.store.read()).toEqual([]);
});

test("rejects a passing claim from a successful read-only result without execution status", async () => {
	// Given
	using h = fixture();
	h.entries.push({
		type: "message", id: "entry-1", parentId: null, timestamp: "2026-09-30T00:00:00Z",
		message: {
			role: "toolResult", toolName: "read", toolCallId: "call-entry-1",
			content: [{ type: "text", text: "12 tests pass" }], isError: false, timestamp: 0,
		},
	});
	// When
	await learningCommand(record("entry-1"), h.ctx);
	// Then
	expect(h.notices.at(-1)?.level).toBe("error");
	expect(await h.store.read()).toEqual([]);
});

test("records a failing outcome only when the tool result shows failure", async () => {
	// Given
	using h = fixture();
	h.result("entry-1", "FAIL auth integration", false, 1);
	// When
	await learningCommand("record fail entry-1 | FAIL auth integration | Fix auth | Check expired token handling", h.ctx);
	// Then
	expect((await h.store.read())[0]).toMatchObject({
		outcome: "fail", observations: [{ sessionId: "session-one", entryId: "entry-1", excerpt: "FAIL auth integration" }],
	});
});

test("outcome failure requires the same failing tool status as record", async () => {
	// Given
	using h = fixture();
	h.result("entry-1", "FAIL auth integration");
	// When
	await learningCommand("outcome fail entry-1 | FAIL auth integration | Fix auth | Check expired token handling", h.ctx);
	// Then
	expect(h.notices.at(-1)?.level).toBe("error");
	expect(await h.store.read()).toEqual([]);
});

test("rejects an unsupported failure assertion with no failing tool status", async () => {
	// Given
	using h = fixture();
	h.result("entry-1", "FAIL auth integration");
	// When
	await learningCommand("record fail entry-1 | FAIL auth integration | Fix auth | Check expired token handling", h.ctx);
	// Then
	expect(h.notices.at(-1)?.level).toBe("error");
	expect(await h.store.read()).toEqual([]);
});

test("deduplicates a repeated observation without discarding a second source", async () => {
	// Given
	using h = fixture();
	h.result("entry-1", "12 tests pass");
	h.result("entry-2", "12 tests pass");
	await learningCommand(record("entry-1"), h.ctx);
	await learningCommand(record("entry-1"), h.ctx);
	h.session("session-two");
	// When
	await learningCommand(record("entry-2", " FIX  auth "), h.ctx);
	// Then
	const proposals = await h.store.read();
	expect(proposals).toHaveLength(1);
	expect(proposals[0]?.observations.map((item) => [item.sessionId, item.entryId])).toEqual([
		["session-one", "entry-1"], ["session-two", "entry-2"],
	]);
});

test("reviews at most ten attributable pending proposals", async () => {
	// Given
	using h = fixture();
	h.result("entry-1", "12 tests pass");
	for (let n = 0; n < 12; n++) await learningCommand(record("entry-1", `Task number ${n}`), h.ctx);
	const proposals = await h.store.read();
	expect(proposals).toHaveLength(12);
	const ids = new Map(proposals.map((proposal) => [proposal.task, proposal.id]));
	// When
	await learningCommand("review", h.ctx);
	// Then
	const message = h.notices.at(-1)?.message ?? "";
	const expected = Array.from({ length: 10 }, (_, index) => {
		const id = ids.get(`Task number ${11 - index}`);
		if (!id) throw new Error("Missing stored proposal");
		return id;
	});
	expect([...(message.match(/\b[a-f0-9]{16}\b/g) ?? [])]).toEqual(expected);
	for (const value of ["session-one", "entry-1", "12 tests pass"]) {
		expect(message.split(value).length - 1).toBe(10);
	}
});

test.each(["acknowledge", "dismiss"])("%s removes a proposal from review without touching native memory", async (action) => {
	// Given
	using h = fixture();
	h.result("entry-1", "12 tests pass");
	await learningCommand(record("entry-1"), h.ctx);
	const id = (await h.store.read())[0]?.id;
	if (!id) throw new Error("Missing proposal");
	// When
	await learningCommand(`${action} ${id}`, h.ctx);
	// Then
	expect((await h.store.read())[0]?.status).toBe(action === "acknowledge" ? "acknowledged" : "dismissed");
	expect(h.notices.at(-1)?.level).toBe("info");
});

test("a decided proposal does not reopen on repeated evidence", async () => {
	// Given
	using h = fixture();
	h.result("entry-1", "12 tests pass");
	h.result("entry-2", "12 tests pass");
	await learningCommand(record("entry-1"), h.ctx);
	const id = (await h.store.read())[0]?.id;
	if (!id) throw new Error("Missing proposal");
	await learningCommand(`dismiss ${id}`, h.ctx);
	// When
	await learningCommand(record("entry-2"), h.ctx);
	// Then
	expect((await h.store.read())[0]).toMatchObject({ status: "dismissed", observations: [{ entryId: "entry-1" }, { entryId: "entry-2" }] });
});

test("malformed queue data fails closed without overwriting the file", async () => {
	// Given
	using h = fixture();
	h.result("entry-1", "12 tests pass");
	const path = join(h.ctx.agentDir, "omo-extension", "learning", "proposals.json");
	mkdirSync(join(h.ctx.agentDir, "omo-extension", "learning"), { recursive: true });
	writeFileSync(path, '{"unexpected":true}');
	// When
	await learningCommand(record("entry-1"), h.ctx);
	// Then
	expect(h.notices.at(-1)?.level).toBe("error");
	expect(readFileSync(path, "utf8")).toBe('{"unexpected":true}');
});
