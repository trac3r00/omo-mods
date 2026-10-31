import { afterEach, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AssistantMessage, AssistantMessageEvent } from "@earendil-works/pi-ai";
import { ASIDE_MARKERS, scanDaemon } from "../src/modules/aside/compat.ts";
import { conversationKey, decideDream, DREAM_VALVE_MS, requestKind } from "../src/modules/aside/handoff.ts";
import { handleMcp, within, writeMcpConfig, type McpDeps } from "../src/modules/aside/mcp.ts";
import { AssistantCache, collectCompletion, encodeStream, parseChatRequest, toContext, ZERO_USAGE } from "../src/modules/aside/openai.ts";
import { lastPage, readTranscript } from "../src/modules/chat/bridge.ts";
import { Inbox, PresenceBoard } from "../src/modules/chat/presence.ts";
import { imageFromDataUrl, projectCommands, projectEvent, projectMessage } from "../src/modules/chat/project.ts";
import { RemoteStore } from "../src/modules/remote/store.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function box(): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "ui-protocols-")));
	dirs.push(dir);
	return dir;
}
const answer: AssistantMessage = {
	role: "assistant", api: "openai-completions", provider: "fixture", model: "model", stopReason: "toolUse", timestamp: 0,
	usage: { ...ZERO_USAGE, input: 10, cacheRead: 20, cacheWrite: 5, output: 7, totalTokens: 42 },
	content: [{ type: "thinking", thinking: "private", thinkingSignature: "signature" }, { type: "text", text: "fixture-text" }, { type: "toolCall", id: "call1", name: "read", arguments: { path: "a.ts" } }],
};

test("OpenAI input parsing rejects invalid roles and translates image and tool history", () => {
	for (const body of [{}, { messages: [{ role: "robot" }] }]) expect(() => parseChatRequest(body)).toThrow();
	const request = parseChatRequest({ max_completion_tokens: 96, max_tokens: 12, tools: [{ type: "function", function: { name: "read", parameters: { type: "object", properties: {} } } }], messages: [
		{ role: "system", content: "system-fixture" }, { role: "developer", content: "developer-fixture" },
		{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } }] },
		{ role: "assistant", tool_calls: [{ id: "call1", function: { name: "read", arguments: '{"path":"a.ts"}' } }] },
		{ role: "tool", tool_call_id: "call1", content: "tool-data" },
	] });
	const context = toContext(request, new AssistantCache(), 42);
	expect(request.maxTokens).toBe(96);
	expect(context.systemPrompt).toBe("system-fixture\n\ndeveloper-fixture");
	expect(context.messages[0]).toMatchObject({ role: "user", timestamp: 42, content: [{ type: "image", mimeType: "image/png", data: "QUJD" }] });
	expect(context.messages[1]).toMatchObject({ role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", id: "call1", arguments: { path: "a.ts" } }] });
	expect(context.messages[2]).toMatchObject({ role: "toolResult", toolCallId: "call1", toolName: "read" });
	expect(context.tools?.[0]?.name).toBe("read");
});

test("assistant replay retains signatures, uses tool ids, and evicts bounded history", () => {
	const cache = new AssistantCache(1);
	cache.remember(answer);
	const echoed = { role: "assistant" as const, content: "changed-text", tool_calls: [{ id: "call1", function: { name: "read", arguments: "{}" } }] };
	expect(toContext(parseChatRequest({ messages: [echoed] }), cache).messages[0]).toBe(answer);
	cache.remember({ ...answer, content: [{ type: "text", text: "new-text" }] });
	expect(cache.recall(echoed)).toBeUndefined();
	expect(cache.recall({ role: "assistant", content: "new-text" })?.content).toEqual([{ type: "text", text: "new-text" }]);
});

async function* events(): AsyncGenerator<AssistantMessageEvent> {
	yield { type: "thinking_delta", contentIndex: 0, delta: "private", partial: answer };
	yield { type: "text_delta", contentIndex: 1, delta: "fixture-text", partial: answer };
	yield { type: "toolcall_end", contentIndex: 2, toolCall: { type: "toolCall", id: "call1", name: "read", arguments: { path: "a.ts" } }, partial: answer };
	yield { type: "done", reason: "toolUse", message: answer };
}
test("completion streaming preserves deltas, tool-call JSON, cache usage, and the terminal sentinel", async () => {
	const frames: string[] = [];
	for await (const frame of encodeStream(events(), "model", "completion1")) frames.push(frame);
	expect(frames.pop()).toBe("data: [DONE]\n\n");
	const chunks: Array<{ choices: Array<{ delta: unknown; finish_reason?: string }>; usage?: unknown; id: string }> = frames.map(frame => JSON.parse(frame.slice(6)));
	expect(chunks.every(chunk => chunk.id === "completion1")).toBe(true);
	expect(chunks.flatMap(chunk => chunk.choices.map(choice => choice.delta))).toContainEqual({ reasoning_content: "private" });
	expect(chunks.flatMap(chunk => chunk.choices.map(choice => choice.delta))).toContainEqual({ tool_calls: [{ index: 0, id: "call1", type: "function", function: { name: "read", arguments: '{"path":"a.ts"}' } }] });
	expect(chunks.flatMap(chunk => chunk.choices.map(choice => choice.finish_reason))).toContain("tool_calls");
	expect(chunks.at(-1)?.usage).toMatchObject({ prompt_tokens: 35, completion_tokens: 7, total_tokens: 42, prompt_tokens_details: { cached_tokens: 20 } });
	expect(await collectCompletion(events(), "model")).toMatchObject({ choices: [{ finish_reason: "tool_calls" }], usage: { total_tokens: 42 } });
});

test("completion collection refuses failed and unterminated streams", async () => {
	async function* failed(): AsyncGenerator<AssistantMessageEvent> {
		yield { type: "error", reason: "error", error: { ...answer, stopReason: "error", errorMessage: "fixture-denied" } };
	}
	async function* incomplete(): AsyncGenerator<AssistantMessageEvent> {
		yield { type: "text_delta", contentIndex: 0, delta: "partial", partial: answer };
	}
	await expect(collectCompletion(failed(), "model")).rejects.toThrow("fixture-denied");
	await expect(collectCompletion(incomplete(), "model")).rejects.toThrow();
});

test("Aside request classification and affinity separate chats while ignoring injected context", () => {
	const tools = [{ type: "function", function: { name: "subagent" } }];
	const request = (first: string, injected = "context-a") => parseChatRequest({ tools, messages: [
		{ role: "system", content: "You are Aside, fixture" }, { role: "user", content: `<system_message>${injected}` }, { role: "user", content: first },
	] });
	expect(requestKind(request("one"))).toBe("chat");
	expect(conversationKey(request("one"))).toBe(conversationKey(request("one", "context-b")));
	expect(conversationKey(request("one"))).not.toBe(conversationKey(request("two")));
	expect(requestKind(parseChatRequest({ messages: [{ role: "system", content: "You are a title generator" }] }))).toBe("title");
	const first = decideDream({}, undefined, 100);
	expect(first).toEqual({ defer: true, ledger: { firstDeferredAt: 100, lastDeferredAt: 100 } });
	expect(decideDream(first.ledger, undefined, 100 + DREAM_VALVE_MS)).toEqual({ defer: false, ledger: {} });
	expect(decideDream(first.ledger, 100_000, 200_000).ledger.firstDeferredAt).toBe(200_000);
});

test("compatibility scanning detects missing protocol markers and parses capability ids", () => {
	const text = ASIDE_MARKERS.filter(marker => marker.id !== "capability-list").map(marker => marker.needle).join("\n") +
		"\nHIGH_CAPABILITY_UNTRUSTED_OUTPUT_MODEL_IDS=/* @__PURE__ */ new Set(`model-a,model-b`.split(`,`))";
	expect(scanDaemon(Buffer.from(text), "1.2.3", 10)).toMatchObject({ checkedAt: 10, missing: [], highCapabilityModels: ["model-a", "model-b"] });
	const marker = ASIDE_MARKERS.find(marker => marker.id === "dream-prompt");
	if (!marker) throw new Error("Missing protocol marker");
	expect(scanDaemon(Buffer.from(text.replace(marker.needle, "")), "1.2.3", 10).missing.map(marker => marker.id)).toContain("dream-prompt");
});

function mcpFixture() {
	const root = box();
	const shared = join(root, "app");
	const sibling = join(root, "app-secrets");
	mkdirSync(shared);
	mkdirSync(sibling);
	symlinkSync(sibling, join(shared, "escape"));
	const deps: McpDeps = { dataDir: join(root, "data"), sessionsRoot: join(root, "sessions"), alive: () => false, now: () => 0 };
	function session(cwd: string, id: string) {
		const dir = join(deps.sessionsRoot, `--${cwd.replace(/\//g, "-")}--`);
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, `2026_${id}.jsonl`), [
			{ type: "session", version: 3, id, cwd },
			{ type: "message", message: { role: "user", content: "USER_SENTINEL" } },
			{ type: "message", message: { role: "assistant", content: [{ type: "thinking", thinking: "PRIVATE_SENTINEL" }, { type: "text", text: "ANSWER_SENTINEL" }, { type: "toolCall", name: "bash", arguments: { command: "COMMAND_SECRET" } }] } },
			{ type: "message", message: { role: "toolResult", content: "TOOL_SECRET" } },
		].map(entry => JSON.stringify(entry)).join("\n") + "\n");
	}
	session(shared, "11111111-shared");
	session(sibling, "22222222-secret");
	return { deps, shared, sibling };
}
function mcpCall(deps: McpDeps, name: string, args: Record<string, unknown> = {}) {
	return handleMcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, deps);
}
test("MCP handshake advertises read-only tools and shares nothing by default", () => {
	const { deps } = mcpFixture();
	expect(handleMcp({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, deps)).toMatchObject({ result: { protocolVersion: "2025-06-18", capabilities: { tools: {} } } });
	expect(handleMcp({ id: 2, method: "tools/list" }, deps)).toMatchObject({ result: { tools: [
		{ name: "omo_folders", annotations: { readOnlyHint: true } }, { name: "omo_sessions", annotations: { readOnlyHint: true } }, { name: "omo_session_read", annotations: { readOnlyHint: true } },
	] } });
	expect(mcpCall(deps, "omo_sessions")).toMatchObject({ result: { isError: true } });
	expect(handleMcp({ method: "notifications/initialized" }, deps)).toBeUndefined();
	expect(handleMcp({ id: 3, method: "unknown" }, deps)).toMatchObject({ error: { code: -32601 } });
});

test("MCP enforces real-path sharing and omits thinking, tool arguments, and outputs", () => {
	const { deps, shared, sibling } = mcpFixture();
	writeMcpConfig(deps.dataDir, { folders: [shared] });
	expect(within(shared, sibling)).toBe(false);
	expect(within(shared, join(shared, "escape"))).toBe(false);
	const list = JSON.stringify(mcpCall(deps, "omo_sessions"));
	expect(list).toContain("11111111-shared");
	expect(list).not.toContain("22222222-secret");
	expect(mcpCall(deps, "omo_session_read", { session: "22222222" })).toMatchObject({ result: { isError: true } });
	expect(mcpCall(deps, "omo_sessions", { folder: sibling })).toMatchObject({ result: { isError: true } });
	const read = JSON.stringify(mcpCall(deps, "omo_session_read", { session: "11111111" }));
	for (const sentinel of ["USER_SENTINEL", "ANSWER_SENTINEL", "bash"]) expect(read).toContain(sentinel);
	for (const sentinel of ["PRIVATE_SENTINEL", "COMMAND_SECRET", "TOOL_SECRET"]) expect(read).not.toContain(sentinel);
});

test("chat projections retain protocol data, clip tool results, and reject remote image URLs", () => {
	expect(projectMessage(answer)).toMatchObject({ role: "assistant", text: "fixture-text", thinking: "private", model: "fixture/model", tools: [{ name: "read", summary: "a.ts" }] });
	expect(projectMessage({ role: "toolResult", content: "x".repeat(2000), isError: true })?.text.length).toBeLessThan(1600);
	expect(projectMessage({ customType: "hidden", display: false, content: "secret" })).toBeUndefined();
	expect(projectEvent({ type: "tool_execution_end", toolCallId: "c1", toolName: "read", isError: true, result: { content: "fixture" } })).toEqual({ type: "tool-end", id: "c1", name: "read", isError: true, text: "fixture" });
	expect(projectEvent({ type: "queue_update", ordered: [1, 2] })).toEqual({ type: "queue", count: 2 });
	expect(projectCommands([{ name: "skill:review", source: "skill" }, { name: "usage" }]).map(command => command.insert)).toEqual(["$skill:review ", "/usage "]);
	expect(imageFromDataUrl("data:image/png;base64,QUJD")).toEqual({ type: "image", mimeType: "image/png", data: "QUJD" });
	expect(imageFromDataUrl("https://example.invalid/image.png")).toBeUndefined();
});

test("chat inbox consumption and transcript continuation are exactly once", () => {
	const root = box();
	const inbox = new Inbox(join(root, "inbox"));
	inbox.push(7, { kind: "prompt", text: "fixture", at: 1 });
	expect(inbox.take(8)).toEqual([]);
	expect(inbox.take(7)).toEqual([{ kind: "prompt", text: "fixture", at: 1 }]);
	expect(inbox.take(7)).toEqual([]);
	const path = join(root, "session.jsonl");
	const entry = JSON.stringify({ type: "message", message: { role: "user", content: "fixture" } });
	writeFileSync(path, entry);
	expect(readTranscript(path).messages).toEqual([]);
	appendFileSync(path, "\n");
	const first = readTranscript(path);
	expect(first.messages).toMatchObject([{ role: "user", text: "fixture" }]);
	expect(readTranscript(path, first.offset).messages).toEqual([]);
	const all = Array.from({ length: 400 }, (_, i) => i);
	expect(lastPage(all, 250)).toEqual({ messages: all.slice(100, 250), earlier: 100 });
});

test("presence requires both a recent heartbeat and a living owner", () => {
	const board = new PresenceBoard(box());
	for (const [pid, beat] of [[1, 100_000], [2, 0], [3, 100_000]] as const) board.write({ pid, beat, sessionId: `s${pid}`, cwd: "/fixture", busy: false });
	expect(board.live(100_000, pid => pid !== 3).map(presence => presence.pid)).toEqual([1]);
	expect(board.live(200_000, () => true)).toEqual([]);
});

test("remote pairing is one-use, expires, persists device credentials, and revokes them", () => {
	const root = box();
	const path = join(root, "remote.json");
	const store = new RemoteStore(path);
	const pairing = store.newPairingCode(1000);
	expect(store.checkSecret(pairing, 1001)).toBe(true);
	expect(store.checkSecret(pairing, 1002)).toBe(false);
	const device = store.addDevice("phone", 1001);
	expect(new RemoteStore(path).checkDevice(device, 1002)).toBe(true);
	expect(store.revoke("all")).toBe(1);
	expect(store.checkDevice(device, 1003)).toBe(false);
	const expired = store.newPairingCode(0);
	expect(store.checkSecret(expired, 1_000_000_000)).toBe(false);
});
