import { chmodSync, mkdirSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { extensionDataDir } from "../../shared/paths.ts";

const MAX_RECORDS = 2_000;
const DB_NAME = "usage.sqlite";

export type ApiRequestOutcome = "success" | "error" | "aborted" | "blocked";

export interface ApiRequestRecord {
	requestId: string;
	provider: string;
	model: string;
	startedAt: number;
	durationMs: number;
	firstOutputMs?: number | null;
	httpAttempts?: number;
	status?: number | null;
	outcome: ApiRequestOutcome;
	inputTokens?: number;
	outputTokens?: number;
	cacheReadTokens?: number;
	cacheWriteTokens?: number;
	cacheWrite1hTokens?: number;
	costUSD?: number;
}

export interface ApiRequestSummaryFilters {
	since?: number;
	until?: number;
	provider?: string;
	model?: string;
}

/** Aggregates for retained metrics. Ratios are token fractions in [0, 1]. */
export interface ApiRequestSummary {
	requests: number;
	successes: number;
	errors: number;
	aborted: number;
	blocked: number;
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens: number;
	cacheWriteTokens: number;
	cacheWrite1hTokens: number;
	cacheReuseRatio: number;
	cacheWriteRatio: number;
	httpAttempts: number;
	averageDurationMs: number;
	averageFirstOutputMs: number | null;
	timedRequests: number;
	costUSD: number;
}

interface StoredRecord {
	request_id: string;
	provider: string;
	model: string;
	started_at: number;
	duration_ms: number;
	first_output_ms: number | null;
	http_attempts: number;
	status: number | null;
	outcome: ApiRequestOutcome;
	input_tokens: number;
	output_tokens: number;
	cache_read_tokens: number;
	cache_write_tokens: number;
	cache_write_1h_tokens: number;
	cost_usd: number;
}

function finite(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nonnegative(value: unknown): number {
	return Math.max(0, finite(value) ?? 0);
}

function openDatabase(agentDir: string): DatabaseSync {
	const directory = join(extensionDataDir(agentDir), "anthropic");
	mkdirSync(directory, { recursive: true, mode: 0o700 });
	const path = join(directory, DB_NAME);
	const db = new DatabaseSync(path);
	db.exec("PRAGMA busy_timeout = 5000;");
	if ((statSync(path).mode & 0o777) !== 0o600) chmodSync(path, 0o600);
	db.exec(`
		CREATE TABLE IF NOT EXISTS anthropic_api_metrics (
			sequence INTEGER PRIMARY KEY AUTOINCREMENT,
			request_id TEXT NOT NULL,
			provider TEXT NOT NULL,
			model TEXT NOT NULL,
			started_at REAL NOT NULL,
			duration_ms REAL NOT NULL,
			first_output_ms REAL,
			http_attempts REAL NOT NULL,
			status REAL,
			outcome TEXT NOT NULL,
			input_tokens REAL NOT NULL,
			output_tokens REAL NOT NULL,
			cache_read_tokens REAL NOT NULL,
			cache_write_tokens REAL NOT NULL,
			cache_write_1h_tokens REAL NOT NULL,
			cost_usd REAL NOT NULL
		);
	`);
	return db;
}

function toStoredRecord(input: ApiRequestRecord): Omit<StoredRecord, "request_id"> & { request_id: string } {
	const outcome: ApiRequestOutcome = input.outcome === "success" || input.outcome === "aborted" || input.outcome === "blocked" ? input.outcome : "error";
	return {
		request_id: input.requestId.slice(0, 160),
		provider: input.provider.slice(0, 80),
		model: input.model.slice(0, 160),
		started_at: finite(input.startedAt) ?? 0,
		duration_ms: nonnegative(input.durationMs),
		first_output_ms: input.firstOutputMs === null ? null : finite(input.firstOutputMs) === undefined ? null : nonnegative(input.firstOutputMs),
		http_attempts: input.httpAttempts === undefined ? 1 : nonnegative(input.httpAttempts),
		status: input.status === null ? null : finite(input.status) === undefined ? null : nonnegative(input.status),
		outcome,
		input_tokens: nonnegative(input.inputTokens),
		output_tokens: nonnegative(input.outputTokens),
		cache_read_tokens: nonnegative(input.cacheReadTokens),
		cache_write_tokens: nonnegative(input.cacheWriteTokens),
		cache_write_1h_tokens: nonnegative(input.cacheWrite1hTokens),
		cost_usd: nonnegative(input.costUSD),
	};
}

const INSERT_SQL = `INSERT INTO anthropic_api_metrics (
	request_id, provider, model, started_at, duration_ms, first_output_ms, http_attempts,
	status, outcome, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
	cache_write_1h_tokens, cost_usd
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Transactionally appends an allowlisted record, retaining only the newest 2,000 rows. */
export function recordApiRequest(agentDir: string, input: ApiRequestRecord): void {
	const db = openDatabase(agentDir);
	try {
		db.exec("BEGIN IMMEDIATE");
		const record = toStoredRecord(input);
		db.prepare(INSERT_SQL).run(
			record.request_id, record.provider, record.model, record.started_at, record.duration_ms,
			record.first_output_ms, record.http_attempts, record.status, record.outcome, record.input_tokens,
			record.output_tokens, record.cache_read_tokens, record.cache_write_tokens,
			record.cache_write_1h_tokens, record.cost_usd,
		);
		db.exec(`DELETE FROM anthropic_api_metrics WHERE sequence NOT IN (
			SELECT sequence FROM anthropic_api_metrics ORDER BY sequence DESC LIMIT ${MAX_RECORDS}
		)`);
		db.exec("COMMIT");
	} catch (error) {
		db.exec("ROLLBACK");
		throw error;
	} finally {
		db.close();
	}
}

/** Reads summary totals for retained records, optionally filtered by timestamp/provider/model. */
export function readApiRequestSummary(agentDir: string, filters: ApiRequestSummaryFilters = {}): ApiRequestSummary {
	const db = openDatabase(agentDir);
	try {
		const conditions: string[] = [];
		const values: (number | string)[] = [];
		if (filters.since !== undefined) { conditions.push("started_at >= ?"); values.push(filters.since); }
		if (filters.until !== undefined) { conditions.push("started_at <= ?"); values.push(filters.until); }
		if (filters.provider !== undefined) { conditions.push("provider = ?"); values.push(filters.provider); }
		if (filters.model !== undefined) { conditions.push("model = ?"); values.push(filters.model); }
		const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
		const row = db.prepare(`
			SELECT COUNT(*) AS requests,
				SUM(outcome = 'success') AS successes, SUM(outcome = 'error') AS errors,
				SUM(outcome = 'aborted') AS aborted, SUM(outcome = 'blocked') AS blocked,
				SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
				SUM(cache_read_tokens) AS cache_read_tokens,
				SUM(cache_write_tokens) AS cache_write_tokens,
				SUM(cache_write_1h_tokens) AS cache_write_1h_tokens,
				SUM(cache_read_tokens) AS cache_reused,
				SUM(cache_write_tokens) AS cache_written,
				SUM(http_attempts) AS http_attempts, AVG(duration_ms) AS average_duration_ms,
				AVG(first_output_ms) AS average_first_output_ms, COUNT(first_output_ms) AS timed_requests,
				SUM(cost_usd) AS cost_usd
			FROM anthropic_api_metrics ${where}
		`).get(...values) as Record<string, number | null>;
		const inputTokens = row.input_tokens ?? 0;
		const cacheReadTokens = row.cache_read_tokens ?? 0;
		const cacheWritten = row.cache_written ?? 0;
		const promptTokens = inputTokens + cacheReadTokens + cacheWritten;
		return {
			requests: row.requests ?? 0,
			successes: row.successes ?? 0,
			errors: row.errors ?? 0,
			aborted: row.aborted ?? 0,
			blocked: row.blocked ?? 0,
			inputTokens,
			outputTokens: row.output_tokens ?? 0,
			cacheReadTokens,
			cacheWriteTokens: row.cache_write_tokens ?? 0,
			cacheWrite1hTokens: row.cache_write_1h_tokens ?? 0,
			cacheReuseRatio: promptTokens ? cacheReadTokens / promptTokens : 0,
			cacheWriteRatio: promptTokens ? cacheWritten / promptTokens : 0,
			httpAttempts: row.http_attempts ?? 0,
			averageDurationMs: row.average_duration_ms ?? 0,
			averageFirstOutputMs: row.average_first_output_ms ?? null,
			timedRequests: row.timed_requests ?? 0,
			costUSD: row.cost_usd ?? 0,
		};
	} finally {
		db.close();
	}
}
