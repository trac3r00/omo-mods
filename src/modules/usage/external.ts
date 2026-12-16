import { closeSync, fstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { dayKey } from "./analytics.ts";
import { isRecord, num, readJson, writeJsonAtomic } from "../../shared/data.ts";

export interface ToolTokens {
	sessions: number;
	requests: number;
	input: number;
	cached: number;
	output: number;
	total: number;
}

export function emptyTokens(): ToolTokens {
	return { sessions: 0, requests: 0, input: 0, cached: 0, output: 0, total: 0 };
}

export function addTokens(a: ToolTokens, b: ToolTokens): ToolTokens {
	return { sessions: a.sessions + b.sessions, requests: a.requests + b.requests, input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output, total: a.total + b.total };
}

export type ExternalTool = "codex-cli" | "claude-code";

interface CodexFile {
	size: number;
	day?: string;
	model?: string;
	tokens?: ToolTokens;
}

interface ClaudeFile {
	size: number;
	offset: number;
	recentIds: string[];
}

interface ExternalDoc {
	version: 1;
	codex: Record<string, CodexFile>;
	claude: Record<string, ClaudeFile>;
	days: Record<string, Partial<Record<ExternalTool, Record<string, ToolTokens>>>>;
}

const TAIL_BYTES = 256 * 1024;
const HEAD_BYTES = 64 * 1024;

function walk(root: string, depth: number): string[] {
	if (depth < 0) return [];
	let entries: import("node:fs").Dirent[];
	try {
		entries = readdirSync(root, { withFileTypes: true });
	} catch {
		return [];
	}
	return entries.flatMap((entry) => {
		const full = join(root, entry.name);
		if (entry.isDirectory()) return walk(full, depth - 1);
		return entry.isFile() && entry.name.endsWith(".jsonl") ? [full] : [];
	});
}

function readSlice(path: string, start: number, length: number): string {
	const fd = openSync(path, "r");
	try {
		const size = fstatSync(fd).size;
		const from = Math.max(0, Math.min(start, size));
		const buffer = Buffer.alloc(Math.max(0, Math.min(length, size - from)));
		readSync(fd, buffer, 0, buffer.length, from);
		return buffer.toString("utf8");
	} finally {
		closeSync(fd);
	}
}

function lines(text: string): unknown[] {
	return text.split("\n").flatMap((line) => {
		try {
			return [JSON.parse(line) as unknown];
		} catch {
			return [];
		}
	});
}

/** A Codex rollout logs a running total in every `token_count` event, so the last one in the file is the session total. */
export function codexSession(head: string, tail: string): Omit<CodexFile, "size"> {
	let day: string | undefined;
	let model: string | undefined;
	for (const entry of lines(head)) {
		if (!isRecord(entry)) continue;
		if (!day && typeof entry.timestamp === "string") day = dayKey(Date.parse(entry.timestamp));
		const payload = isRecord(entry.payload) ? entry.payload : undefined;
		if (!model && entry.type === "turn_context" && typeof payload?.model === "string") model = payload.model;
	}
	let totals: Record<string, unknown> | undefined;
	for (const entry of lines(tail)) {
		const payload = isRecord(entry) && isRecord(entry.payload) ? entry.payload : undefined;
		if (!model && isRecord(entry) && entry.type === "turn_context" && typeof payload?.model === "string") model = payload.model;
		if (payload?.type !== "token_count" || !isRecord(payload.info)) continue;
		if (isRecord(payload.info.total_token_usage)) totals = payload.info.total_token_usage;
	}
	if (!totals) return { ...(day ? { day } : {}), ...(model ? { model } : {}) };
	const input = num(totals.input_tokens) ?? 0;
	const cached = num(totals.cached_input_tokens) ?? 0;
	const output = num(totals.output_tokens) ?? 0;
	return {
		...(day ? { day } : {}),
		...(model ? { model } : {}),
		tokens: { sessions: 1, requests: 0, input: input - cached, cached, output, total: num(totals.total_tokens) ?? input + output },
	};
}

const SEARCH_CHUNK = 1024 * 1024;
const SEARCH_LIMIT = 32 * 1024 * 1024;

export function findCodexModel(path: string, size: number): string | undefined {
	let carry = "";
	for (let offset = HEAD_BYTES; offset < Math.min(size, SEARCH_LIMIT); offset += SEARCH_CHUNK) {
		const text = carry + readSlice(path, offset, SEARCH_CHUNK);
		const at = text.indexOf('"type":"turn_context"');
		if (at !== -1) {
			const start = text.lastIndexOf("\n", at) + 1;
			const end = text.indexOf("\n", at);
			if (end !== -1) {
				const entry = lines(text.slice(start, end))[0];
				const payload = isRecord(entry) && isRecord(entry.payload) ? entry.payload : undefined;
				return typeof payload?.model === "string" ? payload.model : undefined;
			}
		}
		carry = text.slice(text.lastIndexOf("\n") + 1);
	}
	return undefined;
}

export interface ClaudeUsage {
	id: string;
	day: string;
	model: string;
	tokens: ToolTokens;
}

/**
 * One interactive Claude Code request. SDK-driven entries (`sdk-*`) are skipped: those come from
 * harnesses such as OmO's own Claude sidecar, whose usage OmO's ledger already counts.
 */
export function claudeUsage(entry: unknown): ClaudeUsage | undefined {
	if (!isRecord(entry) || entry.type !== "assistant" || entry.entrypoint !== "cli" || !isRecord(entry.message)) return undefined;
	const message = entry.message;
	if (!isRecord(message.usage) || typeof message.id !== "string") return undefined;
	const at = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN;
	if (!Number.isFinite(at)) return undefined;
	const usage = message.usage;
	const input = (num(usage.input_tokens) ?? 0) + (num(usage.cache_creation_input_tokens) ?? 0);
	const cached = num(usage.cache_read_input_tokens) ?? 0;
	const output = num(usage.output_tokens) ?? 0;
	return {
		id: message.id,
		day: dayKey(at),
		model: typeof message.model === "string" ? message.model : "unknown",
		tokens: { sessions: 0, requests: 1, input, cached, output, total: input + cached + output },
	};
}

export class ExternalUsage {
	private doc: ExternalDoc;
	private readonly statePath: string;
	private readonly codexRoot: string;
	private readonly claudeRoot: string;

	constructor(statePath: string, roots: { codex?: string; claude?: string } = {}) {
		this.statePath = statePath;
		this.codexRoot = roots.codex ?? join(homedir(), ".codex", "sessions");
		this.claudeRoot = roots.claude ?? join(homedir(), ".claude", "projects");
		const loaded = readJson<Partial<ExternalDoc>>(statePath, {});
		this.doc = { version: 1, codex: loaded.codex ?? {}, claude: loaded.claude ?? {}, days: loaded.days ?? {} };
	}

	private add(tool: ExternalTool, day: string, model: string, tokens: ToolTokens, sign: 1 | -1 = 1): void {
		const byTool = (this.doc.days[day] ??= {});
		const byModel = (byTool[tool] ??= {});
		const current = byModel[model] ?? emptyTokens();
		byModel[model] = sign === 1 ? addTokens(current, tokens) : addTokens(current, { sessions: -tokens.sessions, requests: -tokens.requests, input: -tokens.input, cached: -tokens.cached, output: -tokens.output, total: -tokens.total });
	}

	private scanCodex(deadline: number): boolean {
		for (const path of walk(this.codexRoot, 4)) {
			if (performance.now() > deadline) return false;
			const rel = relative(this.codexRoot, path);
			let size: number;
			try {
				size = statSync(path).size;
			} catch {
				continue;
			}
			const previous = this.doc.codex[rel];
			if (previous && previous.size === size) continue;
			if (previous?.tokens && previous.day) this.add("codex-cli", previous.day, previous.model ?? "unknown", previous.tokens, -1);
			const session = codexSession(readSlice(path, 0, HEAD_BYTES), readSlice(path, Math.max(0, size - TAIL_BYTES), TAIL_BYTES));
			if (session.tokens && !session.model) {
				const model = findCodexModel(path, size);
				if (model) session.model = model;
			}
			if (session.tokens && session.day) this.add("codex-cli", session.day, session.model ?? "unknown", session.tokens);
			this.doc.codex[rel] = { size, ...session };
		}
		return true;
	}

	private scanClaude(deadline: number): boolean {
		for (const path of walk(this.claudeRoot, 3)) {
			if (performance.now() > deadline) return false;
			const rel = relative(this.claudeRoot, path);
			let size: number;
			try {
				size = statSync(path).size;
			} catch {
				continue;
			}
			const previous = this.doc.claude[rel];
			const state: ClaudeFile = previous && size >= previous.size ? { ...previous, recentIds: [...previous.recentIds] } : { size: 0, offset: 0, recentIds: [] };
			if (size === state.offset) {
				this.doc.claude[rel] = { ...state, size };
				continue;
			}
			const chunk = readSlice(path, state.offset, size - state.offset);
			const end = chunk.lastIndexOf("\n");
			if (end === -1) continue;
			const recent = new Set(state.recentIds);
			let sessionCounted = state.offset > 0;
			for (const entry of lines(chunk.slice(0, end))) {
				const usage = claudeUsage(entry);
				if (!usage || recent.has(usage.id)) continue;
				recent.add(usage.id);
				this.add("claude-code", usage.day, usage.model, { ...usage.tokens, sessions: sessionCounted ? 0 : 1 });
				sessionCounted = true;
			}
			this.doc.claude[rel] = { size, offset: state.offset + Buffer.byteLength(chunk.slice(0, end + 1)), recentIds: [...recent].slice(-200) };
		}
		return true;
	}

	/** Scans within a time budget so a first catch-up never stalls the OmO UI; returns true once fully caught up. */
	scan(budgetMs = Number.POSITIVE_INFINITY): boolean {
		const deadline = performance.now() + budgetMs;
		const done = this.scanCodex(deadline) && this.scanClaude(deadline);
		writeJsonAtomic(this.statePath, this.doc);
		return done;
	}

	days(): ExternalDoc["days"] {
		return this.doc.days;
	}
}

export interface ExternalSummary {
	tool: ExternalTool;
	title: string;
	today: ToolTokens;
	week: ToolTokens;
	month: ToolTokens;
	topModels: Array<{ model: string; month: ToolTokens }>;
	cost: "not recorded";
}

export function summarizeExternal(days: ExternalDoc["days"], now: number): ExternalSummary[] {
	const today = dayKey(now);
	const weekStart = dayKey(now - 6 * 86_400_000);
	const monthStart = dayKey(now - 29 * 86_400_000);
	const titles: Record<ExternalTool, string> = { "codex-cli": "Codex CLI", "claude-code": "Claude Code" };
	return (Object.keys(titles) as ExternalTool[]).flatMap((tool) => {
		const summary: ExternalSummary = { tool, title: titles[tool], today: emptyTokens(), week: emptyTokens(), month: emptyTokens(), topModels: [], cost: "not recorded" };
		const models = new Map<string, ToolTokens>();
		for (const [day, byTool] of Object.entries(days)) {
			if (day < monthStart) continue;
			for (const [model, tokens] of Object.entries(byTool[tool] ?? {})) {
				summary.month = addTokens(summary.month, tokens);
				models.set(model, addTokens(models.get(model) ?? emptyTokens(), tokens));
				if (day >= weekStart) summary.week = addTokens(summary.week, tokens);
				if (day === today) summary.today = addTokens(summary.today, tokens);
			}
		}
		summary.topModels = [...models].map(([model, month]) => ({ model, month })).sort((a, b) => b.month.total - a.month.total).slice(0, 4);
		return summary.month.total > 0 ? [summary] : [];
	});
}
