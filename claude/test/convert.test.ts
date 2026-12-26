import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { type Converted, convertBranch } from "../src/convert.ts";
import { isRecord, type Json } from "../src/json.ts";
import type { Entry } from "../src/omo.ts";
import { call, OmoLog, PNG, say } from "./fixture.ts";

function convert(log: OmoLog, contextBudget = Number.POSITIVE_INFINITY): Converted {
	return convertBranch(log.entries as unknown as Entry[], { sessionId: log.id, cwd: log.cwd, version: "2.1.356", gitBranch: "main", contextBudget, toolResultsDir: "/results" });
}

/** What Claude Code sends: messages after the last compaction, minus anything that is only shown. */
function live(converted: Converted): Json[] {
	const start = converted.records.findLastIndex((record) => record.subtype === "compact_boundary");
	return converted.records.slice(Math.max(0, start)).flatMap((record) => (isRecord(record.message) ? [record.message] : []));
}

const contents = (converted: Converted): unknown[] => live(converted).map((message) => message.content);

void test("messages keep their exact text, order and time, linked in one chain", () => {
	const log = new OmoLog("/p");
	const prompt = "고쳐줘:\n\n  `a  b`\t<tag> \u{1F600}";
	log.user([say(prompt)]);
	log.claude([say("  leading and trailing  ")]);
	const { records } = convert(log);
	assert.deepEqual(contents(convert(log)), [prompt, [{ type: "text", text: "  leading and trailing  " }]]);
	assert.deepEqual(records.map((record) => record.timestamp), log.entries.map((entry) => entry.timestamp));
	assert.equal(records[0]?.parentUuid, null);
	assert.equal(records[1]?.parentUuid, records[0]?.uuid);
});

void test("signed Claude reasoning is replayed; reasoning from other models becomes text", () => {
	const log = new OmoLog("/p");
	log.user("q");
	log.claude([{ type: "thinking", thinking: "", thinkingSignature: "sig" }, { type: "thinking", thinking: "x", redacted: true, thinkingSignature: "blob" }, say("a")]);
	log.gpt([{ type: "thinking", thinking: "plan", thinkingSignature: "{\"encrypted\":1}" }, { type: "thinking", thinking: " ", thinkingSignature: "z" }, say("b")]);
	assert.deepEqual(contents(convert(log)).slice(1), [
		[{ type: "thinking", thinking: "", signature: "sig" }, { type: "redacted_thinking", data: "blob" }, { type: "text", text: "a" }],
		[{ type: "text", text: "plan" }, { type: "text", text: "b" }],
	]);
});

void test("each tool call is followed by its own result, with ids Claude's API accepts", () => {
	const long = `call_a|fc_${"0".repeat(400)}`;
	const log = new OmoLog("/p");
	log.user("q");
	log.gpt([call(long, "eval", { code: "1" }), call("call_b", "read", { path: "x" })]);
	log.add("custom_message", { customType: "wake", content: "woke", display: false });
	log.result("call_b", "second");
	log.result(long, [say("first"), { type: "image", data: `data:image/png;base64,${PNG}`, mimeType: "image/png" }], { isError: true });
	log.gpt([call("call_b", "read")]);
	log.result("call_b", "reused id");
	const messages = contents(convert(log));
	const uses = messages.flat().filter(isRecord).filter((block) => block.type === "tool_use");
	const results = messages.flat().filter(isRecord).filter((block) => block.type === "tool_result");
	assert.deepEqual(uses.map((use) => [use.name, use.input]), [["eval", { code: "1" }], ["read", { path: "x" }], ["read", {}]]);
	assert.deepEqual(results.map((result) => result.tool_use_id), uses.map((use) => use.id));
	assert.equal(new Set(uses.map((use) => use.id)).size, 3);
	for (const use of uses) assert.match(String(use.id), /^[a-zA-Z0-9_-]{1,64}$/);
	assert.deepEqual(results[0], { type: "tool_result", tool_use_id: uses[0]?.id, is_error: true, content: [{ type: "text", text: "first" }, { type: "image", source: { type: "base64", media_type: "image/png", data: PNG } }] });
	assert.deepEqual(results[2]?.content, [{ type: "text", text: "reused id" }]);
	assert.equal(messages[4], "woke");
});

void test("a search that ran on the provider's side is shown with its sources, not sent", () => {
	const log = new OmoLog("/p");
	log.user("q");
	log.gpt([{ type: "providerNative", subtype: "web_search_call", raw: { sources: ["https://example.test"] } }, say("found")]);
	const converted = convert(log);
	assert.deepEqual(contents(converted), ["q", [{ type: "text", text: "found" }]]);
	assert.ok(converted.records.some((record) => String(record.content).includes("[web_search_call] {\"sources\":[\"https://example.test\"]}")));
});

void test("todo results reach the model as the receipt OMO sent it, and stay whole when the receipt does not match", () => {
	const shown = "Now: a\n\nRemaining items (9)";
	const sourceHash = createHash("sha256").update(shown).digest("base64url");
	const log = new OmoLog("/p");
	log.user("q");
	log.claude([call("a", "todo"), call("b", "todo")]);
	log.result("a", `${shown}\n+hook`, { toolName: "todo", details: { op: "done", todoReceipt: { sourceHash, sourceLength: shown.length, text: "NOW: a" } } });
	log.result("b", "other text", { toolName: "todo", details: { op: "done", todoReceipt: { sourceHash, sourceLength: 5, text: "NOW: a" } } });
	const sent = contents(convert(log)).slice(2).flat().filter(isRecord).map((block) => block.content);
	assert.deepEqual(sent, [[{ type: "text", text: "NOW: a\n+hook" }], [{ type: "text", text: "other text" }]]);
});

void test("a call that never finished gets OMO's own placeholder, so the session still opens", () => {
	const log = new OmoLog("/p");
	log.user("q");
	log.claude([call("a")]);
	assert.deepEqual(contents(convert(log)).at(-1), [{ type: "tool_result", tool_use_id: "a", content: [{ type: "text", text: "No result provided" }], is_error: true }]);
});

void test("the live context after compaction is the summary, the kept range and what followed", () => {
	const log = new OmoLog("/p");
	log.user("first request");
	log.claude([say("old")]);
	const keptByFirst = log.user("kept by the first");
	log.claude([say("r1")]);
	log.compact("S1", keptByFirst);
	const keptBySecond = log.user("kept by the second");
	log.claude([say("r2")]);
	log.compact("S2", keptBySecond, { firstUserMessage: { entryId: "e0", message: { role: "user", content: "first request" } }, userLanguage: "Korean" });
	log.user("after");
	const converted = convert(log);
	const [summary, ...rest] = contents(converted);
	assert.ok(Array.isArray(summary));
	assert.deepEqual(summary[0], { type: "text", text: "first request" });
	assert.match(String(summary[1].text), /compacted into the following summary:\n\n<summary>\nS2\n<\/summary>\n\nReply language: Korean \(the language of the user's messages\)/);
	assert.deepEqual(rest, ["kept by the second", [{ type: "text", text: "r2" }], "after"]);
	assert.equal(converted.stats.compactions, 2);
	const shown = converted.records.map((record) => (isRecord(record.message) ? record.message.content : record.subtype));
	assert.deepEqual(shown.slice(0, 3), ["first request", [{ type: "text", text: "old" }], "compact_boundary"]);
});

void test("a kept range that reaches back over an earlier compaction keeps every message in it once", () => {
	const log = new OmoLog("/p");
	log.user("gone");
	const a = log.user("a");
	const b = log.user("b");
	log.compact("S1", a);
	log.user("c");
	log.compact("S2", b);
	log.user("d");
	assert.deepEqual(contents(convert(log)).slice(1), ["b", "c", "d"]);
});

void test("a later compaction that keeps more than the one before it still decides what is live", () => {
	const log = new OmoLog("/p");
	log.user("gone");
	const b = log.user("b");
	const c = log.user("c");
	log.compact("S1", c);
	log.compact("S2", b);
	const [summary, ...rest] = contents(convert(log));
	assert.match(String(summary), /S2/);
	assert.deepEqual(rest, ["b", "c"]);
});

void test("a second result for the same call does not replace the first", () => {
	const log = new OmoLog("/p");
	log.user("q");
	log.claude([call("a")]);
	log.result("a", "real");
	log.result("a", "late duplicate");
	const [, , result, extra] = contents(convert(log));
	assert.deepEqual(result, [{ type: "tool_result", tool_use_id: "a", content: [{ type: "text", text: "real" }] }]);
	assert.equal(extra, "[Result of eval]\nlate duplicate");
});

void test("a compaction that kept nothing starts from its summary", () => {
	const log = new OmoLog("/p");
	log.user("gone");
	log.add("compaction", { summary: "S", firstKeptEntryId: "self", tokensBefore: 1 }, "self");
	log.user("after");
	const sent = contents(convert(log));
	assert.equal(sent.length, 2);
	assert.equal(sent[1], "after");
});

void test("what OMO keeps out of the model's context is shown but not sent", () => {
	const log = new OmoLog("/p");
	log.user("q");
	log.claude([say("half a rep"), call("dead")], { stopReason: "aborted" });
	log.result("dead", "late output");
	log.add("message", { message: { role: "bashExecution", command: "secret", output: "private", excludeFromContext: true } });
	log.add("message", { message: { role: "bashExecution", command: "ls", output: "", exitCode: 2 } });
	const edited = log.user("remove me");
	log.add("context_edit", { targetId: edited, replacement: null });
	const replaced = log.user("before");
	log.add("context_edit", { targetId: replaced, replacement: { content: "after" } });
	const converted = convert(log);
	assert.deepEqual(contents(converted), ["q", "Ran `ls`\n(no output)\n\nCommand exited with code 2", "after"]);
	const shown = converted.records.filter((record) => record.subtype === "informational").map((record) => String(record.content));
	assert.equal(shown.length, 4);
	for (const [index, part] of ["half a rep", "late output", "private", "remove me"].entries()) assert.match(shown[index] ?? "", new RegExp(part));
});

void test("an exchange the provider refused stays out of context, as in OMO", () => {
	const log = new OmoLog("/p");
	log.user("ok");
	log.claude([say("fine")]);
	log.user("refused prompt");
	log.claude([say("partial")], { stopReason: "error", stopDetails: { type: "refusal" } });
	log.user("next");
	assert.deepEqual(contents(convert(log)), ["ok", [{ type: "text", text: "fine" }], "next"]);
});

void test("words typed while a tool ran follow that tool's result", () => {
	const log = new OmoLog("/p");
	log.user("q");
	log.claude([call("a")]);
	log.result("a", "out", { details: { userWords: [{ label: "User", text: "stop at 3" }] } });
	assert.deepEqual(contents(convert(log)).at(-1), [{ type: "text", text: "[User]" }, { type: "text", text: "stop at 3" }]);
});

void test("over the budget, the oldest large outputs move to files in full and recent ones stay inline", () => {
	const log = new OmoLog("/p");
	log.user("q");
	const outputs = ["a", "b", "c"].map((name) => name.repeat(70_000));
	for (const [index, output] of outputs.entries()) {
		log.claude([call(`t${index}`)]);
		log.result(`t${index}`, output);
	}
	const { files, stats, records } = convert(log, 45_000);
	assert.deepEqual(files, [{ name: "omo-t0.txt", content: outputs[0] }]);
	assert.ok(stats.contextTokens <= 45_000);
	const sent = JSON.stringify(records);
	assert.match(sent, /Full output saved to: \/results\/omo-t0\.txt/);
	assert.ok(sent.includes(outputs[1] ?? "missing") && sent.includes(outputs[2] ?? "missing"));
	assert.equal(convert(log).files.length, 0);
});

void test("in generated sessions every call has its result next and no id repeats", () => {
	let seed = 20261224;
	const random = (below: number): number => {
		seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
		return (seed >>> 8) % below;
	};
	for (let round = 0; round < 400; round++) {
		const log = new OmoLog("/p");
		log.user("start");
		const open: string[] = [];
		for (let step = 0; step < 30; step++) {
			const ids = log.entries.map((entry) => String(entry.id));
			switch (random(7)) {
				case 0:
					log.user(`u${step}`);
					break;
				case 1:
				case 2: {
					const id = `c|${random(6)}`;
					open.push(id);
					log.gpt([say(`t${step}`), call(id)], random(5) === 0 ? { stopReason: "error" } : {});
					break;
				}
				case 3:
				case 4:
					log.result(open.length ? (open.splice(random(open.length), 1)[0] ?? "x") : "unknown", `r${step}`);
					break;
				case 5:
					log.compact(`s${step}`, ids[random(ids.length)] ?? "none");
					break;
				case 6:
					log.add("custom_message", { customType: "n", content: `n${step}`, display: random(2) === 0 });
					break;
			}
		}
		const converted = convert(log);
		const pending: unknown[] = [];
		const seen = new Set<unknown>();
		for (const message of live(converted)) {
			for (const block of Array.isArray(message.content) ? message.content : []) {
				if (block.type === "tool_result") assert.equal(block.tool_use_id, pending.shift(), `round ${round}`);
				if (block.type !== "tool_use") continue;
				assert.ok(!seen.has(block.id), `round ${round}: id used twice`);
				seen.add(block.id);
				pending.push(block.id);
			}
			if (message.role === "assistant" || typeof message.content === "string") {
				const own = Array.isArray(message.content) ? message.content.filter((block) => block.type === "tool_use").length : 0;
				assert.equal(pending.length, own, `round ${round}: a call was left without a result`);
			}
		}
		assert.equal(pending.length, 0, `round ${round}`);
		assert.equal(new Set(converted.records.map((record) => record.uuid)).size, converted.records.length, `round ${round}: uuid used twice`);
	}
});
