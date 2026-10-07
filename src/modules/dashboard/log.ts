import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { isRecord, num } from "../usage/util.ts";
import { jobKey } from "./jobs.ts";
import type { ToolResultEvent } from "@code-yeongyu/senpi";

export type TodoStatus = "pending" | "in_progress" | "completed" | "abandoned";

export interface TodoPhase {
	name: string;
	tasks: { content: string; status: TodoStatus }[];
}

export interface SessionUsage {
	turns: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	costUsd: number;
	/** Cache-hit share of each recent request's prompt, oldest first. */
	recentHits: number[];
	contextTokens?: number;
	model?: string;
}

export type FeedItem =
	| { kind: "text"; text: string }
	| { kind: "user"; text: string }
	| { kind: "tool"; id: string; name: string; preview: string; status: "running" | "ok" | "error"; result?: string };

export interface SessionView {
	todos: TodoPhase[];
	usage: SessionUsage;
	/** What the session did, oldest first and bounded: its words, tool calls with their outcome, and later user messages. */
	feed: FeedItem[];
	prompts: number;
	tool?: string;
	lastText?: string;
	updatedAt?: number;
	/** What OmO told the session about each background job, by job key: monitor events and a finished command's final output. */
	jobEvents: Record<string, string[]>;
}

const TODO_STATE_ENTRY = "senpi.todo-state";
const MONITOR_NOTICE = "senpi-monitor:notification";
const TERMINAL_NOTICE = "senpi-terminal:notification";
const JOB_EVENT_LIMIT = 200;
const FINAL_OUTPUT_LINES = 40;
export const JOB_OUTPUT_ENTRY = "omo-mods.job-output";

/** Native tool results can arrive before the terminal completion notice. */
export function backgroundOutput(event: ToolResultEvent): { id: string; lines: string[] } | undefined {
	if (event.toolName !== "bash" && event.toolName !== "bash_output") return;
	const details = isRecord(event.details) ? event.details : undefined;
	if (event.toolName === "bash" && details?.background !== true) return;
	const id = event.toolName === "bash" ? details?.bash_id : event.input.bash_id;
	if (typeof id !== "string") return;
	const lines = textOf(event.content).split("\n").slice(-FINAL_OUTPUT_LINES);
	return lines.some((line) => line.trim()) ? { id, lines } : undefined;
}
const RECENT_HITS = 24;
export const LOG_CHUNK_BYTES = 4 * 1024 * 1024;
const FEED_LIMIT = 400;
const PREVIEW_KEYS = ["command", "cmd", "program", "path", "file_path", "filePath", "pattern", "query", "url", "prompt", "task_summary", "description", "op", "code"];

function oneLine(text: string, max = 240): string {
	const flat = text.replace(/\s+/g, " ").trim();
	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function toolPreview(args: unknown): string {
	if (!isRecord(args)) return "";
	for (const key of PREVIEW_KEYS) {
		const value = args[key];
		if (typeof value !== "string" || !value.trim()) continue;
		if (key === "program" && Array.isArray(args.args)) return oneLine([value, ...args.args.map(String)].join(" "));
		return oneLine(value);
	}
	const json = JSON.stringify(args);
	return json === "{}" ? "" : oneLine(json);
}

function pushFeed(view: SessionView, item: FeedItem): void {
	view.feed.push(item);
	if (view.feed.length > FEED_LIMIT) view.feed.splice(0, view.feed.length - FEED_LIMIT);
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((part) => isRecord(part) && part.type === "text" && typeof part.text === "string")
		.map((part) => String((part as { text: string }).text))
		.join("\n");
}

function status(value: unknown): TodoStatus | undefined {
	if (value === "cancelled") return "abandoned";
	return value === "pending" || value === "in_progress" || value === "completed" || value === "abandoned" ? value : undefined;
}

/**
 * Same payload rules as OmO's todo storage: v2 phases, or the legacy flat list as one phase. Legacy
 * lists kept arbitrary statuses (e.g. "blocked"); OmO reads those as "pending" rather than dropping
 * the list, while v2 phases stay strict.
 */
export function todosFromPayload(value: unknown): TodoPhase[] | undefined {
	if (!isRecord(value)) return undefined;
	const tasks = (list: unknown[], lenient = false): TodoPhase["tasks"] | undefined => {
		const out: TodoPhase["tasks"] = [];
		for (const task of list) {
			const parsed = isRecord(task) && typeof task.content === "string" ? (status(task.status) ?? (lenient ? "pending" : undefined)) : undefined;
			if (!parsed || !isRecord(task)) return undefined;
			out.push({ content: String(task.content), status: parsed });
		}
		return out;
	};
	if (value.schema === "v2" || Array.isArray(value.phases)) {
		if (!Array.isArray(value.phases)) return undefined;
		const phases: TodoPhase[] = [];
		for (const phase of value.phases) {
			if (!isRecord(phase) || typeof phase.name !== "string" || !Array.isArray(phase.tasks)) return undefined;
			const parsed = tasks(phase.tasks);
			if (!parsed) return undefined;
			phases.push({ name: phase.name, tasks: parsed });
		}
		return phases;
	}
	if (Array.isArray(value.todos)) {
		const parsed = tasks(value.todos, true);
		return parsed ? [{ name: "Tasks", tasks: parsed }] : undefined;
	}
	return undefined;
}

export function emptyView(): SessionView {
	return { todos: [], feed: [], prompts: 0, usage: { turns: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0, recentHits: [] }, jobEvents: {} };
}

function pushJobEvent(view: SessionView, key: string, line: string): void {
	const list = (view.jobEvents[key] ??= []);
	list.push(line);
	if (list.length > JOB_EVENT_LIMIT) list.splice(0, list.length - JOB_EVENT_LIMIT);
}

/**
 * OmO reports background jobs to the session in hidden messages: monitor events, batched across
 * monitors as "Monitor event(<description>): <line>" with the monitors named in details, and a
 * background terminal session's completion with its final output. Each line is filed under its job.
 */
function foldJobNotice(view: SessionView, entry: Record<string, unknown>, at: number): void {
	const lines = textOf(entry.content).replace(/<\/?system-reminder>/g, "").split("\n").map((line) => line.trimEnd()).filter((line) => line.trim());
	const stamp = Number.isFinite(at) ? `${new Date(at).toTimeString().slice(0, 8)} ` : "";
	if (entry.customType === MONITOR_NOTICE) {
		const monitors = isRecord(entry.details) && Array.isArray(entry.details.monitors) ? entry.details.monitors : [];
		const named = monitors.flatMap((m) => (isRecord(m) && typeof m.id === "string" ? [{ key: jobKey({ kind: "monitor", id: m.id }), prefix: `Monitor event(${typeof m.description === "string" ? m.description : m.id}): ` }] : []));
		let current = named.length === 1 ? named[0]?.key : undefined;
		for (const line of lines) {
			const owner = named.find((monitor) => line.startsWith(monitor.prefix));
			if (owner) current = owner.key;
			if (current) pushJobEvent(view, current, `${stamp}${owner ? line.slice(owner.prefix.length) : line}`);
		}
		return;
	}
	if (entry.customType !== TERMINAL_NOTICE) return;
	const head = /^Background terminal session (\S+) finished: (.*)$/.exec(lines[0] ?? "");
	if (!head?.[1]) return;
	const key = jobKey({ kind: "background", id: head[1] });
	pushJobEvent(view, key, `${stamp}finished: ${head[2] ?? ""}`);
	const output = lines.indexOf("Final output:");
	if (output >= 0) for (const line of lines.slice(output + 1).slice(-FINAL_OUTPUT_LINES)) pushJobEvent(view, key, line);
}

export function applyEntry(view: SessionView, entry: unknown): void {
	if (!isRecord(entry)) return;
	const at = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN;
	if (Number.isFinite(at)) view.updatedAt = at;
	if (entry.type === "custom" && entry.customType === TODO_STATE_ENTRY) {
		const todos = todosFromPayload(entry.data);
		if (todos) view.todos = todos;
		return;
	}
	if (entry.type === "custom" && entry.customType === JOB_OUTPUT_ENTRY) {
		const data = isRecord(entry.data) ? entry.data : undefined;
		if (typeof data?.id === "string" && Array.isArray(data.lines)) {
			for (const line of data.lines.slice(-FINAL_OUTPUT_LINES)) {
				if (typeof line === "string") pushJobEvent(view, jobKey({ kind: "background", id: data.id }), line);
			}
		}
		return;
	}
	if (entry.type === "custom_message") {
		foldJobNotice(view, entry, at);
		return;
	}
	if (entry.type !== "message" || !isRecord(entry.message)) return;
	const message = entry.message;
	if (message.role === "toolResult") {
		if (message.toolName === "todo" || message.toolName === "todowrite") {
			const todos = todosFromPayload(message.details);
			if (todos) view.todos = todos;
		}
		const call = view.feed.findLast((item) => item.kind === "tool" && item.id === message.toolCallId);
		if (call?.kind === "tool") {
			call.status = message.isError === true ? "error" : "ok";
			const result = oneLine(textOf(message.content), 160);
			if (result) call.result = result;
		}
		delete view.tool;
		return;
	}
	if (message.role === "user") {
		// The first prompt is the delegation brief; later ones are steering, which is worth seeing.
		view.prompts++;
		const text = oneLine(textOf(message.content));
		if (view.prompts > 1 && text) pushFeed(view, { kind: "user", text });
		return;
	}
	if (message.role !== "assistant") return;
	const usage = isRecord(message.usage) ? message.usage : undefined;
	const input = num(usage?.input) ?? 0;
	const cacheRead = num(usage?.cacheRead) ?? 0;
	const cacheWrite = num(usage?.cacheWrite) ?? 0;
	const prompt = input + cacheRead + cacheWrite;
	const u = view.usage;
	if (prompt > 0) {
		u.turns++;
		u.input += input;
		u.cacheRead += cacheRead;
		u.cacheWrite += cacheWrite;
		u.contextTokens = prompt;
		u.recentHits = [...u.recentHits, cacheRead / prompt].slice(-RECENT_HITS);
	}
	u.output += num(usage?.output) ?? 0;
	u.costUsd += isRecord(usage?.cost) ? (num(usage.cost.total) ?? 0) : 0;
	if (typeof message.model === "string") u.model = message.model;
	const content = Array.isArray(message.content) ? message.content : [];
	for (const part of content) {
		if (!isRecord(part)) continue;
		if (part.type === "text" && typeof part.text === "string" && part.text.trim()) pushFeed(view, { kind: "text", text: part.text.trim() });
		else if (part.type === "toolCall" && typeof part.name === "string")
			pushFeed(view, { kind: "tool", id: typeof part.id === "string" ? part.id : "", name: part.name, preview: toolPreview(part.arguments), status: "running" });
	}
	const call = content.filter((part) => isRecord(part) && part.type === "toolCall").at(-1);
	if (isRecord(call) && typeof call.name === "string") view.tool = call.name;
	else delete view.tool;
	const text = content.filter((part) => isRecord(part) && part.type === "text" && typeof part.text === "string").at(-1);
	const line = isRecord(text) ? String(text.text).trim().split("\n").find((l) => l.trim()) : undefined;
	if (line) view.lastText = line.trim();
}

/**
 * Follows one append-only session log: each refresh reads only the bytes written since the last
 * one, and a partial trailing line waits for its newline, so a pane can watch a long session cheaply.
 * A file that shrank was rewritten, so it is folded again from the start.
 */
export class SessionLogFollower {
	readonly path: string;
	private offset = 0;
	private rest = "";
	private view = emptyView();
	/** Holds a multi-byte character that a chunk boundary split, so chunking never changes the text. */
	private decoder = new StringDecoder("utf8");
	private readonly chunkBytes: number;

	/** A log is read `chunkBytes` at a time (4 MB), so even a first read of a huge log holds only one chunk. */
	constructor(path: string, chunkBytes = LOG_CHUNK_BYTES) {
		this.path = path;
		this.chunkBytes = Math.max(1, chunkBytes);
	}

	refresh(): SessionView {
		let fd: number;
		try {
			fd = openSync(this.path, "r");
		} catch {
			return this.view;
		}
		try {
			const size = fstatSync(fd).size;
			if (size < this.offset) {
				this.offset = 0;
				this.rest = "";
				this.view = emptyView();
				this.decoder = new StringDecoder("utf8");
			}
			if (size === this.offset) return this.view;
			const buffer = Buffer.allocUnsafe(Math.min(size - this.offset, this.chunkBytes));
			while (this.offset < size) {
				const read = readSync(fd, buffer, 0, Math.min(buffer.length, size - this.offset), this.offset);
				if (read <= 0) break;
				this.offset += read;
				const lines = (this.rest + this.decoder.write(buffer.subarray(0, read))).split("\n");
				this.rest = lines.pop() ?? "";
				for (const line of lines) this.fold(line);
			}
			return this.view;
		} finally {
			closeSync(fd);
		}
	}

	private fold(line: string): void {
		if (!line.trim()) return;
		try {
			applyEntry(this.view, JSON.parse(line));
		} catch {
			// A torn line from a crashed writer is skipped; the next entry is still valid.
		}
	}
}

export function todoProgress(todos: readonly TodoPhase[]): { done: number; total: number; current?: string } {
	const tasks = todos.flatMap((phase) => phase.tasks);
	const current = tasks.find((task) => task.status === "in_progress")?.content;
	return {
		done: tasks.filter((task) => task.status === "completed" || task.status === "abandoned").length,
		total: tasks.length,
		...(current ? { current } : {}),
	};
}

export function hitRate(usage: SessionUsage): number | undefined {
	const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
	return prompt > 0 ? usage.cacheRead / prompt : undefined;
}
