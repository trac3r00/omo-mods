/**
 * Turns the active branch of an OMO session into Claude Code transcript records.
 *
 * The rule throughout: what OMO would send to the model next is what Claude Code sends next, word for word.
 * Anything OMO shows but keeps out of the model's context stays visible and out of context here too.
 */
import { createHash } from "node:crypto";
import { count, isRecord, type Json, text } from "./json.ts";
import { type Entry, messageText } from "./omo.ts";

export interface ConvertOptions {
	sessionId: string;
	cwd: string;
	version: string;
	gitBranch: string;
	/** Set for a subagent transcript, which Claude Code stores as a sidechain of its parent. */
	agentId?: string;
	/** Keeps record, message and call ids apart when one file holds the conversation more than once; Claude Code merges equal ones. */
	generation?: number;
	/** Estimated tokens the live context may hold before old tool output moves to files. */
	contextBudget: number;
	/** Folder that receives moved tool output. */
	toolResultsDir: string;
}

export interface ConvertStats {
	userMessages: number;
	assistantMessages: number;
	toolCalls: number;
	images: number;
	compactions: number;
	outOfContext: number;
	movedToolResults: number;
	contextTokens: number;
}

export interface Converted {
	records: Json[];
	files: { name: string; content: string }[];
	stats: ConvertStats;
}

interface Block extends Json {
	type: string;
}

type Item =
	| { kind: "boundary"; entry: Entry }
	| { kind: "user"; entry: Entry; content: Block[]; hidden: boolean }
	| { kind: "assistant"; entry: Entry; message: Json; content: Block[] }
	| { kind: "result"; entry: Entry; message: Json }
	| { kind: "aside"; entry: Entry; content: string };

const COMPACTION_PREFIX = "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
const COMPACTION_SUFFIX = "\n</summary>";
const BRANCH_PREFIX = "The following is a summary of a branch that this conversation came back from:\n\n<summary>\n";
const BRANCH_SUFFIX = "</summary>";
const NO_RESULT = "No result provided";
const CHARS_PER_TOKEN = 3.5;
const TOKENS_PER_IMAGE = 1600;
const PREVIEW_CHARS = 2000;
const MAX_CALL_ID = 64;

export function stableUuid(...parts: string[]): string {
	const hex = createHash("sha256").update(parts.join("\0")).digest("hex");
	const variant = ((Number.parseInt(hex.charAt(16), 16) & 3) | 8).toString(16);
	return [hex.slice(0, 8), hex.slice(8, 12), `5${hex.slice(13, 16)}`, `${variant}${hex.slice(17, 20)}`, hex.slice(20, 32)].join("-");
}

function blocksOf(content: unknown): Block[] {
	if (typeof content === "string") return [{ type: "text", text: content }];
	if (!Array.isArray(content)) return [];
	return content.flatMap((block): Block[] => {
		if (typeof block === "string") return [{ type: "text", text: block }];
		return isRecord(block) && typeof block.type === "string" ? [{ ...block, type: block.type }] : [];
	});
}

function toClaudeContent(content: unknown): Block[] {
	return blocksOf(content).flatMap((block): Block[] => {
		if (block.type === "text") {
			const value = text(block.text) ?? "";
			return value.trim() ? [{ type: "text", text: value }] : [];
		}
		if (block.type !== "image" || typeof block.data !== "string") return [];
		const mediaType = text(block.mimeType) ?? "image/png";
		const dataUrl = `data:${mediaType};base64,`;
		const data = block.data.startsWith(dataUrl) ? block.data.slice(dataUrl.length) : block.data;
		return [{ type: "image", source: { type: "base64", media_type: mediaType, data } }];
	});
}

function isClaudeReply(message: Json): boolean {
	return message.api === "anthropic-messages" && (text(message.model) ?? "").startsWith("claude-");
}

/** Signed Claude reasoning is replayed as is; other models' reasoning becomes text, as OMO does on a model switch. */
function thinkingBlocks(block: Block, message: Json): Block[] {
	const thinking = text(block.thinking) ?? "";
	const signature = (text(block.thinkingSignature) ?? "").trim();
	const signedByClaude = isClaudeReply(message) && signature !== "";
	if (block.redacted === true) return signedByClaude ? [{ type: "redacted_thinking", data: signature }] : [];
	if (signedByClaude) return [{ type: "thinking", thinking, signature }];
	return thinking.trim() ? [{ type: "text", text: thinking }] : [];
}

function bashText(message: Json): string {
	const output = text(message.output);
	const parts = [`Ran \`${text(message.command) ?? ""}\`\n${output ? `\`\`\`\n${output}\n\`\`\`` : "(no output)"}`];
	if (message.cancelled === true) parts.push("(command cancelled)");
	else if (typeof message.exitCode === "number" && message.exitCode !== 0) parts.push(`Command exited with code ${message.exitCode}`);
	if (message.truncated === true && message.fullOutputPath) parts.push(`[Output truncated. Full output: ${String(message.fullOutputPath)}]`);
	return parts.join("\n\n");
}

function failed(message: Json): boolean {
	return message.stopReason === "error" || message.stopReason === "aborted";
}

function describe(content: Block[]): string {
	return content
		.map((block) => {
			if (block.type === "toolCall") return `[${String(block.name)}] ${JSON.stringify(block.arguments ?? {})}`;
			return text(block.text) ?? text(block.thinking) ?? `[${block.type}]`;
		})
		.filter((part) => part.trim())
		.join("\n");
}

function itemsOf(entry: Entry, content: unknown): Item[] {
	if (entry.type === "custom_message") return [{ kind: "user", entry, content: toClaudeContent(content), hidden: entry.display !== true }];
	if (entry.type === "branch_summary" && entry.summary) {
		return [{ kind: "user", entry, content: [{ type: "text", text: BRANCH_PREFIX + String(entry.summary) + BRANCH_SUFFIX }], hidden: true }];
	}
	if (entry.type !== "message" || !isRecord(entry.message)) return [];
	const message = entry.message;
	switch (message.role) {
		case "user":
			return [{ kind: "user", entry, content: toClaudeContent(content), hidden: false }];
		case "assistant":
			return [{ kind: "assistant", entry, message, content: blocksOf(content) }];
		case "toolResult":
			return [{ kind: "result", entry, message: { ...message, content: todoReceipt(message, content) } }];
		case "bashExecution": {
			const ran = bashText(message);
			if (message.excludeFromContext === true) return [{ kind: "aside", entry, content: ran }];
			return [{ kind: "user", entry, content: [{ type: "text", text: ran }], hidden: false }];
		}
		default:
			return [];
	}
}

/** OMO shows the user a full todo list but sends the model a shorter receipt that it stores beside it. */
function todoReceipt(message: Json, content: unknown): unknown {
	const details = isRecord(message.details) ? message.details : {};
	const receipt = details.todoReceipt;
	const [first, ...rest] = blocksOf(content);
	const shown = text(first?.text);
	if (message.toolName !== "todo" || message.isError === true || !details.op || details.op === "view") return content;
	if (shown === undefined || !isRecord(receipt) || typeof receipt.text !== "string") return content;
	const digest = (value: string): string => createHash("sha256").update(value).digest("base64url");
	const end = receipt.sourceHash === digest(shown) ? shown.length : count(receipt.sourceLength);
	if (end === 0 || receipt.sourceHash !== digest(shown.slice(0, end))) return content;
	return [{ type: "text", text: receipt.text + shown.slice(end) }, ...rest];
}

function contentOf(entry: Entry): unknown {
	return isRecord(entry.message) ? entry.message.content : entry.content;
}

function isRefusal(message: Json): boolean {
	const details = isRecord(message.stopDetails) ? message.stopDetails.type : undefined;
	return details === "refusal" || details === "sensitive";
}

/** OMO drops the whole exchange when the provider's safety classifier refused it. */
function refusedIds(branch: Entry[]): Set<string> {
	const refused = new Set<string>();
	let exchange: string[] = [];
	let hit = false;
	const close = (): void => {
		if (hit) for (const id of exchange) refused.add(id);
		exchange = [];
		hit = false;
	};
	for (const entry of branch) {
		if (entry.type !== "message" || !isRecord(entry.message)) continue;
		const role = entry.message.role;
		if (role === "user") close();
		if (role !== "user" && role !== "assistant" && role !== "toolResult") continue;
		exchange.push(entry.id);
		if (role === "assistant" && isRefusal(entry.message)) hit = true;
	}
	close();
	return refused;
}

/**
 * Puts each compaction where its kept range starts, so everything after the last boundary is exactly OMO's live
 * context and everything before it is the scrollback.
 */
function boundaryPositions(branch: Entry[]): Map<number, Entry> {
	const position = new Map(branch.map((entry, index) => [entry.id, index]));
	const boundaries = new Map<number, Entry>();
	let nextStart = Number.POSITIVE_INFINITY;
	for (let index = branch.length - 1; index >= 0; index--) {
		const entry = branch[index];
		if (entry?.type !== "compaction") continue;
		const kept = position.get(String(entry.firstKeptEntryId));
		const start = kept === undefined || kept > index ? index : kept;
		if (start >= nextStart) continue;
		nextStart = start;
		boundaries.set(start, entry);
	}
	return boundaries;
}

function sequence(branch: Entry[]): Item[] {
	const boundaries = boundaryPositions(branch);
	const refused = refusedIds(branch);
	const edits = new Map<string, unknown>();
	for (const entry of branch) if (entry.type === "context_edit") edits.set(String(entry.targetId), entry.replacement);

	return branch.flatMap((entry, index): Item[] => {
		const boundary = boundaries.get(index);
		const before: Item[] = boundary ? [{ kind: "boundary", entry: boundary }] : [];
		const original = contentOf(entry);
		const edit = edits.get(entry.id);
		const removed = refused.has(entry.id) || (edits.has(entry.id) && !isRecord(edit));
		if (removed) return [...before, { kind: "aside", entry, content: describe(blocksOf(original)) }];
		return [...before, ...itemsOf(entry, isRecord(edit) ? edit.content : original)];
	});
}

function languageNote(language: string, requested: boolean): string {
	const reason = requested ? "the user asked for it" : "the language of the user's messages";
	return `Reply language: ${language} (${reason}). The text since the user's last message is tool output, files, notices or a summary; keep writing to the user in ${language}.`;
}

class Transcript {
	readonly records: Json[] = [];
	readonly stats: ConvertStats = {
		userMessages: 0,
		assistantMessages: 0,
		toolCalls: 0,
		images: 0,
		compactions: 0,
		outOfContext: 0,
		movedToolResults: 0,
		contextTokens: 0,
	};
	private previous: string | null = null;
	private readonly options: ConvertOptions;

	constructor(options: ConvertOptions) {
		this.options = options;
	}

	private add(entry: Entry, part: string, body: Json, startsContext = false): void {
		const { sessionId, cwd, version, gitBranch, agentId, generation } = this.options;
		const uuid = stableUuid(sessionId, agentId ?? "", entry.id, part, String(generation ?? 0));
		this.records.push({
			parentUuid: startsContext ? null : this.previous,
			...(startsContext && this.previous ? { logicalParentUuid: this.previous } : {}),
			isSidechain: agentId !== undefined,
			...(agentId === undefined ? {} : { agentId }),
			...body,
			uuid,
			timestamp: entry.timestamp,
			userType: "external",
			entrypoint: "cli",
			cwd,
			sessionId,
			version,
			gitBranch,
		});
		this.previous = uuid;
	}

	user(entry: Entry, part: string, content: Block[], extra: Json = {}): void {
		const [only] = content;
		if (!only) return;
		const plain = content.length === 1 && only.type === "text" ? only.text : content;
		this.stats.images += content.filter((block) => block.type === "image").length;
		this.add(entry, part, { type: "user", message: { role: "user", content: plain }, ...extra });
	}

	aside(entry: Entry, content: string): void {
		if (!content.trim()) return;
		this.stats.outOfContext++;
		this.add(entry, "aside", { type: "system", subtype: "informational", content: `[OMO, not in context] ${content}`, isMeta: false, level: "notice" });
	}

	boundary(entry: Entry): void {
		this.stats.compactions++;
		const compactMetadata = { trigger: "auto", preTokens: count(entry.tokensBefore) };
		this.add(entry, "boundary", { type: "system", subtype: "compact_boundary", content: "Conversation compacted", isMeta: false, level: "info", compactMetadata }, true);
		const first = isRecord(entry.firstUserMessage) && isRecord(entry.firstUserMessage.message) ? toClaudeContent(entry.firstUserMessage.message.content) : [];
		const language = typeof entry.userLanguage === "string" ? `\n\n${languageNote(entry.userLanguage, entry.userLanguageRequested === true)}` : "";
		const summary = COMPACTION_PREFIX + String(entry.summary ?? "") + COMPACTION_SUFFIX + language;
		this.user(entry, "summary", [...first, { type: "text", text: summary }], { isCompactSummary: true, isVisibleInTranscriptOnly: true });
	}

	assistant(entry: Entry, message: Json, content: Block[]): void {
		if (content.length === 0) return;
		const usage = isRecord(message.usage) ? message.usage : {};
		const stopReasons: Record<string, string> = { toolUse: "tool_use", length: "max_tokens" };
		this.stats.assistantMessages++;
		this.add(entry, "assistant", {
			type: "assistant",
			message: {
				id: `msg_${stableUuid(this.options.sessionId, entry.id, String(this.options.generation ?? 0)).replaceAll("-", "")}`,
				type: "message",
				role: "assistant",
				model: text(message.model) ?? "unknown",
				content,
				stop_reason: stopReasons[String(message.stopReason)] ?? "end_turn",
				stop_sequence: null,
				usage: {
					input_tokens: count(usage.input),
					cache_creation_input_tokens: count(usage.cacheWrite),
					cache_read_input_tokens: count(usage.cacheRead),
					output_tokens: count(usage.output),
				},
			},
		});
	}

	toolResult(entry: Entry, id: string, message: Json | undefined): void {
		const content = message ? toClaudeContent(message.content) : [{ type: "text", text: NO_RESULT }];
		this.stats.images += content.filter((block) => block.type === "image").length;
		const isError = message === undefined || message.isError === true;
		const result = { type: "tool_result", tool_use_id: id, content, ...(isError ? { is_error: true } : {}) };
		this.add(entry, `result:${id}`, { type: "user", message: { role: "user", content: [result] } });
	}
}

/** Claude's API rejects ids over 64 characters, ids with `|`, and an id used twice; OMO sessions contain all three. */
class CallIds {
	private readonly used = new Set<string>();
	private readonly suffix: string;

	constructor(generation: number) {
		this.suffix = generation ? `_g${generation}` : "";
	}

	next(source: unknown): string {
		const base = String(source).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, MAX_CALL_ID - 12) || "call";
		let id = base + this.suffix;
		for (let copy = 2; this.used.has(id); copy++) id = `${base}_${copy}${this.suffix}`;
		this.used.add(id);
		return id;
	}
}

function segments(items: Item[]): Item[][] {
	const result: Item[][] = [[]];
	for (const item of items) {
		if (item.kind === "boundary") result.push([]);
		result.at(-1)?.push(item);
	}
	return result;
}

function callsOf(item: Item): Block[] {
	return item.kind === "assistant" ? item.content.filter((block) => block.type === "toolCall") : [];
}

type ResultItem = Extract<Item, { kind: "result" }>;

/** Pairs every call with its own result the way OMO does: the first one after the call, before the id is used again. */
function pairResults(items: Item[]): { results: Map<Block, ResultItem>; paired: Set<Item>; failedOnly: Set<unknown> } {
	const results = new Map<Block, ResultItem>();
	const paired = new Set<Item>();
	const waiting = new Map<unknown, Block>();
	const failedOnly = new Set<unknown>();
	const kept = new Set<unknown>();
	for (const item of items) {
		if (item.kind === "assistant") {
			for (const call of callsOf(item)) {
				if (failed(item.message)) {
					failedOnly.add(call.id);
					continue;
				}
				kept.add(call.id);
				waiting.set(call.id, call);
			}
		}
		if (item.kind !== "result") continue;
		const call = waiting.get(item.message.toolCallId);
		if (!call) continue;
		waiting.delete(item.message.toolCallId);
		results.set(call, item);
		paired.add(item);
	}
	for (const id of kept) failedOnly.delete(id);
	return { results, paired, failedOnly };
}

function writeSegment(out: Transcript, items: Item[], ids: CallIds): void {
	const { results, paired, failedOnly } = pairResults(items);

	const writeAssistant = (item: Extract<Item, { kind: "assistant" }>): void => {
		if (failed(item.message)) {
			const reason = item.message.stopReason === "aborted" ? "was stopped before it finished" : `failed: ${text(item.message.errorMessage) ?? "unknown error"}`;
			out.aside(item.entry, `This reply ${reason}\n${describe(item.content)}`);
			return;
		}
		const searches = item.content.filter((block) => block.type === "providerNative").map((block) => `[${String(block.subtype)}] ${JSON.stringify(block.raw ?? {})}`);
		out.aside(item.entry, searches.join("\n"));
		const calls: { id: string; result: ResultItem | undefined }[] = [];
		const content = item.content.flatMap((block): Block[] => {
			if (block.type === "thinking") return thinkingBlocks(block, item.message);
			if (block.type !== "toolCall") return toClaudeContent([block]);
			const id = ids.next(block.id);
			calls.push({ id, result: results.get(block) });
			out.stats.toolCalls++;
			return [{ type: "tool_use", id, name: text(block.name) ?? "unknown", input: isRecord(block.arguments) ? block.arguments : {} }];
		});
		out.assistant(item.entry, item.message, content);
		for (const call of calls) out.toolResult(call.result?.entry ?? item.entry, call.id, call.result?.message);
		out.user(item.entry, "words", calls.flatMap((call) => (call.result ? userWords(call.result.message) : [])));
	};

	for (const item of items) {
		switch (item.kind) {
			case "boundary":
				out.boundary(item.entry);
				break;
			case "aside":
				out.aside(item.entry, item.content);
				break;
			case "user":
				if (!item.hidden && item.content.length) out.stats.userMessages++;
				out.user(item.entry, "user", item.content, item.hidden ? { isMeta: true } : {});
				break;
			case "assistant":
				writeAssistant(item);
				break;
			case "result": {
				if (paired.has(item)) break;
				const body = describe(blocksOf(item.message.content));
				if (failedOnly.has(item.message.toolCallId)) out.aside(item.entry, body);
				else out.user(item.entry, "orphan", toClaudeContent(`[Result of ${String(item.message.toolName)}]\n${body}`), { isMeta: true });
				break;
			}
		}
	}
}

/** Words the user typed while a tool was running: OMO sends them right after that tool's result. */
function userWords(message: Json): Block[] {
	const words = isRecord(message.details) && Array.isArray(message.details.userWords) ? message.details.userWords : [];
	return words.flatMap((word): Block[] =>
		isRecord(word) && typeof word.label === "string" && typeof word.text === "string"
			? [{ type: "text", text: `[${word.label}]` }, { type: "text", text: word.text }]
			: [],
	);
}

function tokensOf(content: unknown): number {
	if (typeof content === "string") return content.length / CHARS_PER_TOKEN;
	if (Array.isArray(content)) return content.reduce<number>((sum, block) => sum + tokensOf(block), 0);
	if (!isRecord(content)) return 0;
	if (content.type === "image") return TOKENS_PER_IMAGE;
	if (content.type === "tool_result") return tokensOf(content.content);
	if (content.type === "tool_use") return JSON.stringify(content.input).length / CHARS_PER_TOKEN;
	return tokensOf(text(content.text) ?? text(content.thinking) ?? "");
}

function contentIn(record: Json): unknown {
	return isRecord(record.message) ? record.message.content : undefined;
}

/** Moves the oldest large tool outputs to files, in the layout Claude Code uses for its own large outputs. */
function fitContext(out: Transcript, options: ConvertOptions): Converted["files"] {
	const start = Math.max(0, out.records.findLastIndex((record) => record.subtype === "compact_boundary"));
	const live = out.records.slice(start);
	let total = live.reduce((sum, record) => sum + tokensOf(contentIn(record)), 0);
	const files: Converted["files"] = [];
	for (const record of live) {
		if (total <= options.contextBudget) break;
		const content = contentIn(record);
		const block = Array.isArray(content) && isRecord(content[0]) ? content[0] : undefined;
		if (block?.type !== "tool_result") continue;
		const body = messageText(block.content);
		if (body.length <= PREVIEW_CHARS * 2) continue;
		const before = tokensOf(block);
		const name = `omo-${String(block.tool_use_id)}.txt`;
		files.push({ name, content: body });
		const images = Array.isArray(block.content) ? block.content.filter((part) => isRecord(part) && part.type === "image") : [];
		const notice = `<persisted-output>\nOutput too large (${Math.ceil(body.length / 1024)}KB). Full output saved to: ${options.toolResultsDir}/${name}`;
		block.content = [{ type: "text", text: `${notice}\n\nPreview (first 2KB):\n${body.slice(0, PREVIEW_CHARS)}\n...\n</persisted-output>` }, ...images];
		total += tokensOf(block) - before;
	}
	out.stats.movedToolResults = files.length;
	out.stats.contextTokens = Math.round(total);
	return files;
}

export function convertBranch(branch: Entry[], options: ConvertOptions): Converted {
	const out = new Transcript(options);
	const ids = new CallIds(options.generation ?? 0);
	for (const segment of segments(sequence(branch))) writeSegment(out, segment, ids);
	const files = fitContext(out, options);
	return { records: out.records, files, stats: out.stats };
}
