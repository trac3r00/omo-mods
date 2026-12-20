import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { TokenAggregate } from "./types.ts";
import { isRecord, num, readJson, writeJsonAtomic } from "../../shared/data.ts";
import { localDay } from "./util.ts";

type DayBuckets = Record<string, Record<string, TokenAggregate>>;

interface FileState {
	size: number;
	offset: number;
	days: DayBuckets;
	keys: string[];
	/** Keys were dropped because the file went cold; if it grows again it is re-read from scratch. */
	pruned?: true;
}

/** A session file untouched for this long no longer grows, so its dedup keys are dead weight. */
export const KEY_PRUNE_AGE_MS = 30 * 86_400_000;

interface LedgerDoc {
	version: 1;
	files: Record<string, FileState>;
}

export function emptyAggregate(): TokenAggregate {
	return { messages: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0 };
}

export function addAggregate(target: TokenAggregate, source: TokenAggregate): TokenAggregate {
	return {
		messages: target.messages + source.messages,
		input: target.input + source.input,
		output: target.output + source.output,
		cacheRead: target.cacheRead + source.cacheRead,
		cacheWrite: target.cacheWrite + source.cacheWrite,
		total: target.total + source.total,
		cost: target.cost + source.cost,
	};
}

/** Share of prompt tokens served from cache. */
export function cacheHitRate(aggregate: TokenAggregate): number | undefined {
	const prompt = aggregate.input + aggregate.cacheRead + aggregate.cacheWrite;
	return prompt === 0 ? undefined : aggregate.cacheRead / prompt;
}

export interface ParsedUsageLine {
	key: string;
	day: string;
	bucket: string;
	aggregate: TokenAggregate;
}

/** One model call an Aside handoff served on the session's model, as recorded in its handoff log. */
function parseHandoffMetric(line: string): ParsedUsageLine | undefined {
	let entry: unknown;
	try {
		entry = JSON.parse(line);
	} catch {
		return undefined;
	}
	if (!isRecord(entry) || entry.type !== "metric" || typeof entry.model !== "string" || !entry.model.includes("/")) return undefined;
	const input = num(entry.input) ?? 0;
	const output = num(entry.output) ?? 0;
	const cacheRead = num(entry.cacheRead) ?? 0;
	const cacheWrite = num(entry.cacheWrite) ?? 0;
	const total = input + output + cacheRead + cacheWrite;
	const at = num(entry.at);
	if (total === 0 || at === undefined) return undefined;
	return {
		key: `aside:${at}:${entry.model}:${total}:${output}`,
		day: localDay(at),
		bucket: entry.model,
		aggregate: { messages: 1, input, output, cacheRead, cacheWrite, total, cost: num(entry.cost) ?? 0 },
	};
}

function parseAssistantUsage(line: string): ParsedUsageLine | undefined {
	let entry: unknown;
	try {
		entry = JSON.parse(line);
	} catch {
		return undefined;
	}
	if (!isRecord(entry) || entry.type !== "message" || !isRecord(entry.message)) return undefined;
	const message = entry.message;
	if (message.role !== "assistant" || !isRecord(message.usage)) return undefined;
	const usage = message.usage;
	const input = num(usage.input) ?? 0;
	const output = num(usage.output) ?? 0;
	const cacheRead = num(usage.cacheRead) ?? 0;
	const cacheWrite = num(usage.cacheWrite) ?? 0;
	const total = num(usage.totalTokens) ?? input + output + cacheRead + cacheWrite;
	if (total === 0) return undefined;
	const cost = isRecord(usage.cost) ? (num(usage.cost.total) ?? 0) : 0;
	const at = num(message.timestamp) ?? (typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN);
	if (!Number.isFinite(at)) return undefined;
	const provider = typeof message.provider === "string" ? message.provider : "unknown";
	const model = typeof message.model === "string" ? message.model : "unknown";
	return {
		key: `${at}:${provider}:${model}:${total}:${output}`,
		day: localDay(at),
		bucket: `${provider}/${model}`,
		aggregate: { messages: 1, input, output, cacheRead, cacheWrite, total, cost },
	};
}

export function parseUsageLine(line: string): ParsedUsageLine | undefined {
	if (line.includes('"type":"metric"')) return parseHandoffMetric(line);
	if (!line.includes('"usage"') || !line.includes('"assistant"')) return undefined;
	return parseAssistantUsage(line);
}

const METRIC_BYTES = Buffer.from('"type":"metric"');
const USAGE_BYTES = Buffer.from('"usage"');
const ASSISTANT_BYTES = Buffer.from('"assistant"');

function listJsonl(dir: string, out: string[] = []): string[] {
	let entries: import("node:fs").Dirent[];
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return out;
	}
	for (const entry of entries) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (!entry.name.endsWith("-artifacts")) listJsonl(full, out);
		} else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
			out.push(full);
		}
	}
	return out;
}

function readBytesFrom(path: string, offset: number, size: number): Buffer {
	const length = size - offset;
	if (length <= 0) return Buffer.alloc(0);
	if (offset === 0) {
		const buf = readFileSync(path);
		return buf.length > size ? buf.subarray(0, size) : buf;
	}
	const buffer = Buffer.allocUnsafe(length);
	const fd = openSync(path, "r");
	let bytesRead = 0;
	try {
		bytesRead = readSync(fd, buffer, 0, length, offset);
	} finally {
		closeSync(fd);
	}
	return bytesRead === length ? buffer : buffer.subarray(0, bytesRead);
}

function addInto(target: TokenAggregate, source: TokenAggregate): void {
	target.messages += source.messages;
	target.input += source.input;
	target.output += source.output;
	target.cacheRead += source.cacheRead;
	target.cacheWrite += source.cacheWrite;
	target.total += source.total;
	target.cost += source.cost;
}

export class Ledger {
	private doc: LedgerDoc;
	private readonly sessionsDir: string;
	private readonly statePath: string;
	private readonly handoffDirs: readonly string[];
	private seen: Set<string> | undefined;
	private merged: DayBuckets | undefined;

	/** `handoffDirs` hold Aside handoff logs: model calls served for Aside on OmO accounts, never also in a session file. */
	constructor(sessionsDir: string, statePath: string, handoffDirs: readonly string[] = []) {
		this.sessionsDir = sessionsDir;
		this.statePath = statePath;
		this.handoffDirs = handoffDirs;
		this.doc = readJson<LedgerDoc>(statePath, { version: 1, files: {} });
	}

	/** Incremental: only bytes appended since the last scan are parsed; forked copies are de-duplicated. */
	scan(now = Date.now()): { files: number; newMessages: number } {
		if (!this.seen) {
			this.seen = new Set<string>();
			for (const state of Object.values(this.doc.files)) for (const key of state.keys) this.seen.add(key);
		}
		const seen = this.seen;
		let changed = false;
		let newMessages = 0;
		const present = new Set<string>();
		const sources = [
			...listJsonl(this.sessionsDir).map((path) => ({ path, rel: relative(this.sessionsDir, path) })),
			...this.handoffDirs.flatMap((dir, index) => listJsonl(dir).map((path) => ({ path, rel: `handoff-${index}:${relative(dir, path)}` }))),
		];
		for (const { path, rel } of sources) {
			present.add(rel);
			let size: number;
			let mtimeMs: number;
			try {
				({ size, mtimeMs } = statSync(path));
			} catch {
				continue;
			}
			let state = this.doc.files[rel];
			if (state && (size < state.size || (state.pruned && size > state.offset))) {
				for (const key of state.keys) seen.delete(key);
				state = undefined;
			}
			if (!state) {
				state = { size: 0, offset: 0, days: {}, keys: [] };
				if (this.doc.files[rel] || size > 0) changed = true;
			}
			if (size === state.offset) {
				if (!this.doc.files[rel]) {
					this.doc.files[rel] = state;
					changed = true;
				}
				if (!state.pruned && state.keys.length > 0 && now - mtimeMs > KEY_PRUNE_AGE_MS) {
					for (const key of state.keys) seen.delete(key);
					state.keys = [];
					state.pruned = true;
					changed = true;
				}
				continue;
			}
			if (size === state.size) continue;
			const chunk = readBytesFrom(path, state.offset, size);
			const lastNewline = chunk.lastIndexOf(0x0a);
			if (lastNewline === -1) {
				this.doc.files[rel] = { ...state, size };
				changed = true;
				continue;
			}
			let metricHit = chunk.indexOf(METRIC_BYTES);
			let usageHit = chunk.indexOf(USAGE_BYTES);
			let pos = 0;
			while (pos <= lastNewline) {
				if (metricHit !== -1 && metricHit < pos) metricHit = chunk.indexOf(METRIC_BYTES, pos);
				if (usageHit !== -1 && usageHit < pos) usageHit = chunk.indexOf(USAGE_BYTES, pos);
				const hasMetric = metricHit !== -1 && metricHit < lastNewline;
				const hasUsage = usageHit !== -1 && usageHit < lastNewline;
				if (!hasMetric && !hasUsage) break;
				const hit = hasMetric && (!hasUsage || metricHit <= usageHit) ? metricHit : usageHit;
				const lineStart = hit === 0 ? 0 : chunk.lastIndexOf(0x0a, hit - 1) + 1;
				let lineEnd = chunk.indexOf(0x0a, hit);
				if (lineEnd === -1 || lineEnd > lastNewline) lineEnd = lastNewline;
				pos = lineEnd + 1;
				let parsed: ParsedUsageLine | undefined;
				if (hasMetric && metricHit < lineEnd) {
					parsed = parseHandoffMetric(chunk.toString("utf8", lineStart, lineEnd));
				} else {
					const assistHit = chunk.indexOf(ASSISTANT_BYTES, lineStart);
					if (assistHit === -1 || assistHit >= lineEnd) continue;
					parsed = parseAssistantUsage(chunk.toString("utf8", lineStart, lineEnd));
				}
				if (!parsed || seen.has(parsed.key)) continue;
				seen.add(parsed.key);
				state.keys.push(parsed.key);
				const day = (state.days[parsed.day] ??= {});
				const existing = day[parsed.bucket];
				if (existing) addInto(existing, parsed.aggregate);
				else day[parsed.bucket] = parsed.aggregate;
				newMessages++;
			}
			this.doc.files[rel] = { ...state, size, offset: state.offset + lastNewline + 1 };
			changed = true;
		}
		if (changed) {
			this.merged = undefined;
			writeJsonAtomic(this.statePath, this.doc);
		}
		return { files: present.size, newMessages };
	}

	days(): DayBuckets {
		if (this.merged) return this.merged;
		const merged: DayBuckets = {};
		for (const state of Object.values(this.doc.files)) {
			for (const [day, buckets] of Object.entries(state.days)) {
				const target = (merged[day] ??= {});
				for (const [bucket, aggregate] of Object.entries(buckets)) {
					target[bucket] = addAggregate(target[bucket] ?? emptyAggregate(), aggregate);
				}
			}
		}
		this.merged = merged;
		return merged;
	}
}

export interface LedgerSummary {
	today: TokenAggregate;
	week: TokenAggregate;
	month: TokenAggregate;
	all: TokenAggregate;
	byModel: Array<{ bucket: string; month: TokenAggregate }>;
	daily: Array<{ day: string; total: TokenAggregate }>;
}

export function summarize(days: DayBuckets, now: number): LedgerSummary {
	const today = localDay(now);
	const weekStart = localDay(now - 6 * 86_400_000);
	const monthStart = localDay(now - 29 * 86_400_000);
	const summary: LedgerSummary = {
		today: emptyAggregate(),
		week: emptyAggregate(),
		month: emptyAggregate(),
		all: emptyAggregate(),
		byModel: [],
		daily: [],
	};
	const byModel = new Map<string, TokenAggregate>();
	for (const [day, buckets] of Object.entries(days).sort(([a], [b]) => a.localeCompare(b))) {
		let dayTotal = emptyAggregate();
		for (const [bucket, aggregate] of Object.entries(buckets)) {
			dayTotal = addAggregate(dayTotal, aggregate);
			if (day >= monthStart) byModel.set(bucket, addAggregate(byModel.get(bucket) ?? emptyAggregate(), aggregate));
		}
		summary.all = addAggregate(summary.all, dayTotal);
		if (day >= monthStart) {
			summary.month = addAggregate(summary.month, dayTotal);
			summary.daily.push({ day, total: dayTotal });
		}
		if (day >= weekStart) summary.week = addAggregate(summary.week, dayTotal);
		if (day === today) summary.today = addAggregate(summary.today, dayTotal);
	}
	summary.byModel = Array.from(byModel, ([bucket, month]) => ({ bucket, month }))
		.sort((a, b) => b.month.total - a.month.total);
	return summary;
}
