import { createHash } from "node:crypto";
import type { AssistantMessage, AssistantMessageEvent, Context, ImageContent, JsonObject, JsonValue, Message, StopReason, TextContent, Tool, ToolCall, Usage } from "@earendil-works/pi-ai";
import { isRecord } from "../../shared/data.ts";

/**
 * The OpenAI chat-completions dialect Aside speaks to a custom provider (Aside runs pi's
 * `openai-completions` client), translated to and from the engine's own message model.
 */

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

export interface OpenAIToolCall {
	id: string;
	type?: "function";
	function: { name: string; arguments: string };
}

export interface OpenAIMessage {
	role: "system" | "developer" | "user" | "assistant" | "tool";
	content?: string | Part[] | null;
	tool_calls?: OpenAIToolCall[];
	tool_call_id?: string;
}

export interface OpenAITool {
	type: "function";
	function: { name: string; description?: string; parameters?: unknown };
}

export interface ChatRequest {
	model: string;
	messages: OpenAIMessage[];
	tools: OpenAITool[];
	stream: boolean;
	maxTokens?: number;
}

const ROLES = new Set(["system", "developer", "user", "assistant", "tool"]);

export function parseChatRequest(body: unknown): ChatRequest {
	if (!isRecord(body) || !Array.isArray(body.messages)) throw new Error("messages must be an array");
	const messages = body.messages.map((raw, index): OpenAIMessage => {
		if (!isRecord(raw) || typeof raw.role !== "string" || !ROLES.has(raw.role)) throw new Error(`messages[${index}] has no valid role`);
		return raw as unknown as OpenAIMessage;
	});
	const tools = Array.isArray(body.tools) ? body.tools.filter((t): t is OpenAITool => isRecord(t) && isRecord(t.function) && typeof t.function.name === "string") : [];
	const max = typeof body.max_completion_tokens === "number" ? body.max_completion_tokens : typeof body.max_tokens === "number" ? body.max_tokens : undefined;
	return { model: typeof body.model === "string" ? body.model : "omo", messages, tools, stream: body.stream === true, ...(max ? { maxTokens: max } : {}) };
}

export function textOf(content: OpenAIMessage["content"]): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

function dataUrlImage(url: string): ImageContent | undefined {
	const match = /^data:([^;,]+);base64,(.*)$/s.exec(url);
	return match?.[1] && match[2] !== undefined ? { type: "image", mimeType: match[1], data: match[2] } : undefined;
}

function parts(content: OpenAIMessage["content"]): (TextContent | ImageContent)[] {
	if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
	if (!Array.isArray(content)) return [];
	return content.map((part): TextContent | ImageContent =>
		part.type === "text" ? { type: "text", text: part.text } : (dataUrlImage(part.image_url.url) ?? { type: "text", text: `[image: ${part.image_url.url}]` }),
	);
}

function parseArguments(text: string): JsonObject {
	try {
		const value: JsonValue = JSON.parse(text || "{}");
		return isRecord(value) ? value : {};
	} catch {
		return {};
	}
}

export const ZERO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

function assistantKeyOf(toolCallIds: readonly string[], text: string): string {
	return toolCallIds.length ? `tc:${toolCallIds.join(",")}` : `tx:${createHash("sha256").update(text).digest("hex")}`;
}

/**
 * Aside replays every earlier assistant turn in OpenAI form, which drops what the engine needs to
 * continue a turn faithfully (thinking signatures, the producing model). Each answer this endpoint
 * produces is remembered under the ids and text Aside will echo back, and swapped in on replay.
 */
export class AssistantCache {
	private readonly entries = new Map<string, AssistantMessage>();
	private readonly limit: number;

	constructor(limit = 500) {
		this.limit = limit;
	}

	remember(message: AssistantMessage): void {
		const calls = message.content.filter((c): c is ToolCall => c.type === "toolCall").map((c) => c.id);
		const text = message.content.map((c) => (c.type === "text" ? c.text : "")).join("");
		const key = assistantKeyOf(calls, text);
		this.entries.delete(key);
		this.entries.set(key, message);
		while (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value as string);
	}

	recall(message: OpenAIMessage): AssistantMessage | undefined {
		return this.entries.get(assistantKeyOf((message.tool_calls ?? []).map((c) => c.id), textOf(message.content)));
	}
}

function replayedAssistant(message: OpenAIMessage, now: number): AssistantMessage {
	const text = textOf(message.content);
	const calls = (message.tool_calls ?? []).map((c): ToolCall => ({ type: "toolCall", id: c.id, name: c.function.name, arguments: parseArguments(c.function.arguments) }));
	return {
		role: "assistant",
		content: [...(text ? [{ type: "text" as const, text }] : []), ...calls],
		api: "openai-completions",
		provider: "aside",
		model: "aside-history",
		usage: ZERO_USAGE,
		stopReason: calls.length ? "toolUse" : "stop",
		timestamp: now,
	};
}

export function toContext(request: ChatRequest, cache: AssistantCache, now = Date.now()): Context {
	const system: string[] = [];
	const messages: Message[] = [];
	const toolNames = new Map<string, string>();
	for (const message of request.messages) {
		if (message.role === "system" || message.role === "developer") system.push(textOf(message.content));
		else if (message.role === "user") messages.push({ role: "user", content: typeof message.content === "string" ? message.content : parts(message.content), timestamp: now });
		else if (message.role === "assistant") {
			for (const call of message.tool_calls ?? []) toolNames.set(call.id, call.function.name);
			messages.push(cache.recall(message) ?? replayedAssistant(message, now));
		} else {
			const id = message.tool_call_id ?? "";
			messages.push({ role: "toolResult", toolCallId: id, toolName: toolNames.get(id) ?? "tool", content: parts(message.content), isError: false, timestamp: now });
		}
	}
	const tools = request.tools.map(
		(t): Tool => ({ name: t.function.name, description: t.function.description ?? "", parameters: (t.function.parameters ?? { type: "object", properties: {} }) as Tool["parameters"] }),
	);
	return { ...(system.length ? { systemPrompt: system.join("\n\n") } : {}), messages, ...(tools.length ? { tools } : {}) };
}

function finishReason(reason: StopReason): "stop" | "length" | "tool_calls" {
	return reason === "toolUse" ? "tool_calls" : reason === "length" ? "length" : "stop";
}

function openaiUsage(usage: Usage): Record<string, unknown> {
	const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
	return { prompt_tokens: prompt, completion_tokens: usage.output, total_tokens: prompt + usage.output, prompt_tokens_details: { cached_tokens: usage.cacheRead } };
}

export class CompletionError extends Error {}

export async function* encodeStream(events: AsyncIterable<AssistantMessageEvent>, model: string, id = `chatcmpl-${Date.now().toString(36)}`): AsyncGenerator<string> {
	const created = Math.floor(Date.now() / 1000);
	const chunk = (delta: Record<string, unknown>, finish: string | null = null, extra: Record<string, unknown> = {}): string =>
		`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`;
	let calls = 0;
	yield chunk({ role: "assistant", content: "" });
	for await (const event of events) {
		if (event.type === "text_delta") yield chunk({ content: event.delta });
		else if (event.type === "thinking_delta") yield chunk({ reasoning_content: event.delta });
		else if (event.type === "toolcall_end") {
			const call = event.toolCall;
			yield chunk({ tool_calls: [{ index: calls++, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] });
		} else if (event.type === "done") {
			yield chunk({}, finishReason(event.reason));
			yield `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [], usage: openaiUsage(event.message.usage) })}\n\n`;
		} else if (event.type === "error") {
			yield `data: ${JSON.stringify({ error: { message: event.error.errorMessage ?? "the model request failed", type: event.reason === "aborted" ? "aborted" : "server_error" } })}\n\n`;
		}
	}
	yield "data: [DONE]\n\n";
}

export async function collectCompletion(events: AsyncIterable<AssistantMessageEvent>, model: string): Promise<Record<string, unknown>> {
	for await (const event of events) {
		if (event.type === "error") throw new CompletionError(event.error.errorMessage ?? "the model request failed");
		if (event.type !== "done") continue;
		const message = event.message;
		const text = message.content.map((c) => (c.type === "text" ? c.text : "")).join("");
		const reasoning = message.content.map((c) => (c.type === "thinking" ? c.thinking : "")).join("");
		const calls = message.content
			.filter((c): c is ToolCall => c.type === "toolCall")
			.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.arguments) } }));
		return {
			id: `chatcmpl-${Date.now().toString(36)}`,
			object: "chat.completion",
			created: Math.floor(Date.now() / 1000),
			model,
			choices: [{ index: 0, message: { role: "assistant", content: text || null, ...(reasoning ? { reasoning_content: reasoning } : {}), ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: finishReason(event.reason) }],
			usage: openaiUsage(message.usage),
		};
	}
	throw new CompletionError("the model stream ended without a result");
}

export async function* cannedEvents(text: string, model = "omo"): AsyncGenerator<AssistantMessageEvent> {
	const message: AssistantMessage = { role: "assistant", content: [{ type: "text", text }], api: "openai-completions", provider: "omo", model, usage: ZERO_USAGE, stopReason: "stop", timestamp: Date.now() };
	yield { type: "start", partial: message };
	yield { type: "text_start", contentIndex: 0, partial: message };
	yield { type: "text_delta", contentIndex: 0, delta: text, partial: message };
	yield { type: "text_end", contentIndex: 0, content: text, partial: message };
	yield { type: "done", reason: "stop", message };
}
