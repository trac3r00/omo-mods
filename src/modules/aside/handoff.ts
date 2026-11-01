import { createHash } from "node:crypto";
import type { Api, AssistantMessage, AssistantMessageEvent, AssistantMessageEventStream, Context, Model, SimpleStreamOptions, ThinkingLevel, Usage } from "@earendil-works/pi-ai";
import { errorText } from "../usage/util.ts";
import { type AssistantCache, type ChatRequest, cannedEvents, type OpenAIMessage, type OpenAITool, textOf, toContext, ZERO_USAGE } from "./openai.ts";

export const RETURN_TOOL = "return_to_omo";
export const HANDBACK_TEXT = "Done. I handed this back to OmO. Go back to your terminal to continue there.";
export const DISCONNECTED_TEXT = "This Aside chat is not connected to OmO right now. In your OmO terminal, run $browser-aside to connect it again.";

const RETURN_TOOL_DEF: OpenAITool = {
	type: "function",
	function: {
		name: RETURN_TOOL,
		description:
			"Hand the conversation back to the user's OmO terminal session. Call it once, only when the user says they are done here, want to go back to the terminal or CLI, or ask to return to OmO.",
		parameters: {
			type: "object",
			properties: { summary: { type: "string", description: "Everything the terminal session needs: what was done, what was found (with URLs and exact values), and what is left." } },
			required: ["summary"],
		},
	},
};

export interface EngineAccess {
	/** The OmO session's live model; it changes when the user switches models or a fallback takes over. */
	model(): Model<Api> | undefined;
	thinking(): ThinkingLevel | "off";
	candidates(primary: Model<Api>): Model<Api>[];
	stream(model: Model<Api>, context: Context, options: SimpleStreamOptions): AssistantMessageEventStream;
}

export interface HandoffInfo {
	title: string;
	cwd: string;
	brief: string;
	recent: string;
}

export interface TranscriptLine {
	at: number;
	role: "user" | "assistant" | "tool";
	text: string;
}

export type RequestKind = "chat" | "subagent" | "memory" | "dream" | "title" | "other";

export const DREAM_DEFERRED_TEXT = "Aside's memory consolidation is skipped while OmO is connected; the next run outside the handoff covers the same 14-day window.";

/** Half of Aside's 14-day consolidation window: after this long with only skipped runs, one runs through OmO. */
export const DREAM_VALVE_MS = 7 * 24 * 60 * 60_000;

export interface DreamLedger {
	firstDeferredAt?: number;
	lastDeferredAt?: number;
}

/**
 * A skipped consolidation is only harmless while a real one still happens within Aside's 14-day window.
 * Aside records each skip as a run at about the time of the skip, so a `lastDreamAt` well after the last
 * skip means a real run happened elsewhere and the clock restarts.
 */
export function decideDream(ledger: DreamLedger, asideLastDreamAt: number | undefined, now: number): { defer: boolean; ledger: DreamLedger } {
	const ranElsewhere = ledger.lastDeferredAt !== undefined && asideLastDreamAt !== undefined && asideLastDreamAt > ledger.lastDeferredAt + 60_000;
	const first = ranElsewhere || ledger.firstDeferredAt === undefined ? now : ledger.firstDeferredAt;
	if (now - first >= DREAM_VALVE_MS) return { defer: false, ledger: {} };
	return { defer: true, ledger: { firstDeferredAt: first, lastDeferredAt: now } };
}

export interface RequestMetric {
	at: number;
	kind: RequestKind;
	model: string;
	ms: number;
	outcome: "done" | "error" | "aborted" | "returned" | "deferred";
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	/** How the provider continued the conversation, when it reports it (e.g. "incremental" or "cold-seed"). */
	continuity?: string;
	error?: string;
	cost?: number;
}

export interface HandoffStats {
	requests: number;
	byKind: Record<RequestKind, number>;
	errors: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cacheHit: number | undefined;
}

function systemText(request: ChatRequest): string {
	return request.messages
		.filter((m) => m.role === "system" || m.role === "developer")
		.map((m) => textOf(m.content))
		.join("\n")
		.trimStart();
}

export function requestKind(request: ChatRequest): RequestKind {
	const system = systemText(request);
	if (system.startsWith("You are a title generator")) return "title";
	if (system.startsWith("You are Aside's memory dreaming pass")) return "dream";
	if (request.tools.length === 0 || !system.startsWith("You are Aside")) return "other";
	const lastUser = textOf(request.messages.findLast((m) => m.role === "user")?.content).trimStart();
	if (lastUser.startsWith("You are now acting as the memory extraction subagent")) return "memory";
	// Aside's subagents run the same system prompt with a smaller toolset that cannot spawn further subagents.
	return request.tools.some((t) => t.function.name === "subagent") ? "chat" : "subagent";
}

const INJECTED = "<system_message>";

export function isMainTurn(request: ChatRequest): boolean {
	return requestKind(request) === "chat";
}

/**
 * Stable per Aside chat and distinct between chats: Aside's system prompt carries the chat's own session
 * paths, and the first real user message never changes, so provider-side session affinity holds across
 * turns without two chats (or a chat and its subagent) sharing one resident session.
 */
export function conversationKey(request: ChatRequest): string {
	const first = request.messages.map((m) => (m.role === "user" ? textOf(m.content) : "")).find((t) => t && !t.trimStart().startsWith(INJECTED)) ?? "";
	return `aside-${createHash("sha256").update(systemText(request)).update("\u0000").update(first).digest("hex").slice(0, 24)}`;
}

export function handoffAddendum(info: HandoffInfo): string {
	return [
		"# Connected to OmO",
		`This Aside chat is connected to OmO, the user's terminal coding agent. You are the model of OmO's terminal session "${info.title}" (working directory ${info.cwd}), continuing it here in Aside. Use Aside's tools as usual.`,
		"",
		"What the user handed over from the terminal:",
		info.brief,
		"",
		"Recent terminal conversation, oldest first:",
		info.recent || "(none)",
		"",
		`When the user says they are done, wants to go back to the terminal or CLI, or asks to return to OmO, call the \`${RETURN_TOOL}\` tool once with a complete summary. Do not call it for any other reason.`,
	].join("\n");
}

function withAddendum(messages: readonly OpenAIMessage[], addendum: string): OpenAIMessage[] {
	const index = messages.findIndex((m) => m.role === "system" || m.role === "developer");
	if (index === -1) return [{ role: "system", content: addendum }, ...messages];
	return messages.map((m, i) => (i === index ? { ...m, content: `${textOf(m.content)}\n\n${addendum}` } : m));
}

function withoutImages(context: Context): Context {
	return {
		...context,
		messages: context.messages.map((m) =>
			(m.role === "user" || m.role === "toolResult") && Array.isArray(m.content)
				? { ...m, content: m.content.map((c) => (c.type === "image" ? { type: "text" as const, text: "[image omitted: this model does not read images]" } : c)) }
				: m,
		) as Context["messages"],
	};
}

function failure(text: string): AssistantMessage {
	return { role: "assistant", content: [], api: "openai-completions", provider: "omo", model: "omo", usage: ZERO_USAGE, stopReason: "error", errorMessage: text, timestamp: Date.now() };
}

/**
 * Streams one completion on the session's model. A candidate that fails before producing any
 * output is replaced by the next configured fallback; once output has reached Aside the stream
 * is committed to that model.
 */
export async function* modelEvents(
	engine: EngineAccess,
	context: Context,
	request: ChatRequest,
	signal: AbortSignal,
	options: { reason: boolean; sessionId?: string; streamKind?: "main" | "auxiliary" },
): AsyncGenerator<AssistantMessageEvent> {
	const primary = engine.model();
	if (!primary) {
		yield { type: "error", reason: "error", error: failure("the OmO session has no model selected") };
		return;
	}
	const level = engine.thinking();
	let lastError = "the model request failed";
	for (const model of [primary, ...engine.candidates(primary)]) {
		if (signal.aborted) break;
		const streamOptions: SimpleStreamOptions = {
			signal,
			...(options.sessionId ? { sessionId: options.sessionId } : {}),
			...(options.streamKind ? { streamKind: options.streamKind } : {}),
			...(request.maxTokens ? { maxTokens: request.maxTokens } : {}),
			...(options.reason && model.reasoning && level !== "off" ? { reasoning: level } : {}),
		};
		const pending: AssistantMessageEvent[] = [];
		let started = false;
		try {
			for await (const event of engine.stream(model, model.input.includes("image") ? context : withoutImages(context), streamOptions)) {
				if (started) {
					yield event;
					continue;
				}
				if (event.type === "error") {
					lastError = event.error.errorMessage ?? lastError;
					break;
				}
				pending.push(event);
				if (event.type === "start") continue;
				started = true;
				yield* pending;
			}
		} catch (error) {
			if (started) throw error;
			lastError = errorText(error);
		}
		if (started) return;
	}
	yield { type: "error", reason: signal.aborted ? "aborted" : "error", error: failure(lastError) };
}

const MAX_LINE = 1_500;
const clip = (text: string, max = MAX_LINE): string => (text.length > max ? `${text.slice(0, max)}...` : text);
const GUARD_LINE = /^\s*(\[(BEGIN|END)_UNTRUSTED_TOOL_OUTPUT[^\]]*\]|IMPORTANT: YOU ARE A LOWER-CAPABILITY MODEL\..*|PROMPT INJECTION DETECTED\..*)\s*$/gm;

/** Aside's untrusted-output wrapper is for the model; the record handed to the terminal keeps only the tool's data. */
export function withoutGuard(text: string): string {
	return text.replace(GUARD_LINE, "").trim();
}

function continuityOf(message: AssistantMessage | undefined): string | undefined {
	for (const diagnostic of message?.diagnostics ?? []) {
		const details = (diagnostic as { type?: string; details?: { kind?: unknown } }).details;
		if ((diagnostic as { type?: string }).type === "claude_sdk_oauth_session_continuity" && typeof details?.kind === "string") return details.kind;
	}
	return undefined;
}

function metricFrom(kind: RequestKind, startedAt: number, outcome: RequestMetric["outcome"], message: AssistantMessage | undefined): RequestMetric {
	const usage: Usage = message?.usage ?? ZERO_USAGE;
	const continuity = continuityOf(message);
	return {
		...(continuity ? { continuity } : {}),
		...(outcome === "error" && message?.errorMessage ? { error: message.errorMessage.slice(0, 500) } : {}),
		...(usage.cost.total > 0 ? { cost: usage.cost.total } : {}),
		at: startedAt,
		kind,
		model: message ? `${message.provider}/${message.model}` : "none",
		ms: Date.now() - startedAt,
		outcome,
		input: usage.input,
		output: usage.output,
		cacheRead: usage.cacheRead,
		cacheWrite: usage.cacheWrite,
	};
}

export class HandoffSession {
	readonly transcript: TranscriptLine[] = [];
	readonly metrics: RequestMetric[] = [];
	ended = false;
	private readonly lastUser = new Map<string, string>();
	private readonly addendum: string;
	private readonly engine: EngineAccess;
	private readonly cache: AssistantCache;
	private readonly onLine: (line: TranscriptLine) => void;
	private readonly onMetric: (metric: RequestMetric) => void;
	private readonly onReturn: (summary: string) => void;
	private readonly deferDream: () => boolean;
	private readonly resident: boolean;

	constructor(
		info: HandoffInfo,
		engine: EngineAccess,
		cache: AssistantCache,
		hooks: {
			onLine: (line: TranscriptLine) => void;
			onMetric: (metric: RequestMetric) => void;
			onReturn: (summary: string) => void;
			deferDream?: () => boolean;
			resident?: boolean;
		},
	) {
		this.addendum = handoffAddendum(info);
		this.engine = engine;
		this.cache = cache;
		this.onLine = hooks.onLine;
		this.onMetric = hooks.onMetric;
		this.onReturn = hooks.onReturn;
		this.deferDream = hooks.deferDream ?? (() => true);
		this.resident = hooks.resident ?? true;
	}

	readonly respond = (request: ChatRequest, signal: AbortSignal): AsyncIterable<AssistantMessageEvent> => this.run(request, signal);

	/**
	 * Aside's memory consolidation reads a 14-day window in one 70k-480k token run on the finished chat's
	 * model. Refused, Aside records it as an empty successful run and restarts its schedule; the next real
	 * run covers the same window, so a skip loses nothing while `decideDream` bounds how long skips last.
	 */
	readonly admit = (request: ChatRequest): { status: number; message: string } | undefined => {
		const kind = requestKind(request);
		// After the handoff only the user-facing chat gets the "not connected" text; a background call
		// answered with it would be saved as a real result (a dream "succeeds", a chat gets that title).
		if (this.ended) return kind === "chat" ? undefined : { status: 409, message: DISCONNECTED_TEXT };
		if (kind !== "dream" || !this.deferDream()) return undefined;
		this.measure({ at: Date.now(), kind: "dream", model: "none", ms: 0, outcome: "deferred", input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
		return { status: 409, message: DREAM_DEFERRED_TEXT };
	};

	private record(role: TranscriptLine["role"], text: string): void {
		const line = { at: Date.now(), role, text };
		this.transcript.push(line);
		this.onLine(line);
	}

	private recordIncoming(key: string, messages: readonly OpenAIMessage[]): void {
		const lastAssistant = messages.findLastIndex((m) => m.role === "assistant");
		for (const message of messages.slice(lastAssistant + 1)) {
			if (message.role === "user") {
				const text = textOf(message.content).trim();
				if (text.startsWith(INJECTED)) continue;
				if (text && text !== this.lastUser.get(key)) this.record("user", text);
				if (text) this.lastUser.set(key, text);
			} else if (message.role === "tool") this.record("tool", withoutGuard(textOf(message.content)));
		}
	}

	private recordAnswer(message: AssistantMessage): void {
		const text = message.content.map((c) => (c.type === "text" ? c.text : "")).join("").trim();
		const calls = message.content.flatMap((c) => (c.type === "toolCall" && c.name !== RETURN_TOOL ? [`-> ${c.name}(${JSON.stringify(c.arguments)})`] : []));
		if (text || calls.length) this.record("assistant", [text, ...calls].filter(Boolean).join("\n"));
	}

	private measure(metric: RequestMetric): void {
		this.metrics.push(metric);
		this.onMetric(metric);
	}

	private async *run(original: ChatRequest, signal: AbortSignal): AsyncGenerator<AssistantMessageEvent> {
		if (this.ended) {
			yield* cannedEvents(DISCONNECTED_TEXT);
			return;
		}
		const startedAt = Date.now();
		const kind = requestKind(original);
		const key = conversationKey(original);
		const shared = kind === "chat" || kind === "memory";
		const request = shared ? { ...original, messages: withAddendum(original.messages, this.addendum), tools: [...original.tools, RETURN_TOOL_DEF] } : original;
		if (kind === "chat") this.recordIncoming(key, original.messages);
		let summary: string | undefined;
		let wroteText = false;
		let final: AssistantMessage | undefined;
		let outcome: RequestMetric["outcome"] = "done";
		try {
			// A chat is one growing conversation, so it runs as a "main" stream: providers that keep a
			// resident session per sessionId (the Claude subscription lane) then send only the new
			// messages. Side calls end in a different prompt each time and stay auxiliary one-shots.
			const conversation = kind === "chat" || kind === "subagent";
			const streamKind = conversation && this.resident ? "main" : "auxiliary";
			for await (const event of modelEvents(this.engine, toContext(request, this.cache), request, signal, { reason: conversation, sessionId: key, streamKind })) {
				if (event.type === "toolcall_end" && event.toolCall.name === RETURN_TOOL) {
					if (kind === "chat") summary = String(event.toolCall.arguments.summary ?? "");
					continue;
				}
				if (event.type === "text_delta" && event.delta) wroteText = true;
				if (event.type === "error") {
					final = event.error;
					outcome = event.reason === "aborted" ? "aborted" : "error";
				}
				if (event.type === "done") {
					final = event.message;
					if (kind === "chat") this.recordAnswer(event.message);
					if (summary !== undefined) {
						const message: AssistantMessage = { ...event.message, content: [{ type: "text", text: HANDBACK_TEXT }], stopReason: "stop" };
						yield { type: "text_delta", contentIndex: 0, delta: wroteText ? `\n\n${HANDBACK_TEXT}` : HANDBACK_TEXT, partial: message };
						yield { type: "done", reason: "stop", message };
						outcome = "returned";
						this.ended = true;
						this.onReturn(summary);
						return;
					}
					const kept = event.message.content.filter((c) => !(c.type === "toolCall" && c.name === RETURN_TOOL));
					if (kept.length !== event.message.content.length) {
						const message: AssistantMessage = { ...event.message, content: kept, stopReason: kept.some((c) => c.type === "toolCall") ? "toolUse" : "stop" };
						final = message;
						this.cache.remember(message);
						yield { type: "done", reason: message.stopReason === "toolUse" ? "toolUse" : "stop", message };
						return;
					}
					this.cache.remember(event.message);
				}
				yield event;
			}
		} finally {
			const settled = signal.aborted && outcome === "done" && !final ? "aborted" : outcome;
			if (kind === "chat" && settled === "aborted") this.record("assistant", "[stopped by the user in Aside before finishing; treat this request as cancelled]");
			if (kind === "chat" && settled === "error") this.record("assistant", `[the model call failed: ${final?.errorMessage ?? "unknown error"}]`);
			this.measure(metricFrom(kind, startedAt, settled, final));
		}
	}

	stats(): HandoffStats {
		const byKind: Record<RequestKind, number> = { chat: 0, subagent: 0, memory: 0, dream: 0, title: 0, other: 0 };
		let input = 0;
		let output = 0;
		let cacheRead = 0;
		let cacheWrite = 0;
		let errors = 0;
		for (const m of this.metrics) {
			byKind[m.kind]++;
			input += m.input;
			output += m.output;
			cacheRead += m.cacheRead;
			cacheWrite += m.cacheWrite;
			if (m.outcome === "error") errors++;
		}
		const prompt = input + cacheRead + cacheWrite;
		return { requests: this.metrics.length, byKind, errors, input, output, cacheRead, cacheWrite, cacheHit: prompt ? cacheRead / prompt : undefined };
	}

	digest(maxChars = 16_000): string {
		const lines = this.transcript.map((l) => `[${l.role}] ${clip(l.text)}`);
		let text = lines.join("\n\n");
		while (text.length > maxChars && lines.length > 1) {
			lines.shift();
			text = `(earlier lines omitted)\n\n${lines.join("\n\n")}`;
		}
		return text;
	}
}
