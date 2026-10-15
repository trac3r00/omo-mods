import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** USD limits. Omit both fields to disable budget admission. */
export interface AnthropicBudgetLimits {
	readonly dailyUsd?: number;
	readonly monthlyUsd?: number;
}

/** Historical API spend with exact native-message reconciliation data. */
export interface AnthropicBudgetBaseline {
	readonly days: readonly { readonly day: string; readonly spendUsd: number }[];
	/** Exact native analytics keys already represented in `days`. */
	readonly recordedFingerprints: readonly AnthropicUsageFingerprint[];
	/** Caller-owned source snapshot identifier; not used for deduplication. */
	readonly watermark: string;
}

export interface AnthropicBudgetRequest {
	readonly requestId: string;
	readonly estimateUsd: number;
	readonly timestamp: number;
	readonly provider: string;
	readonly model: string;
}

/** Native usage key: timestamp:provider:model:totalTokens:output. */
export interface AnthropicUsageFingerprint {
	readonly timestamp: number;
	readonly provider: string;
	readonly model: string;
	readonly totalTokens: number;
	readonly output: number;
}

export interface AnthropicBudgetReservation extends AnthropicBudgetRequest {
	readonly status: "reserved" | "settled" | "released";
	readonly actualUsd?: number;
	readonly fingerprint?: AnthropicUsageFingerprint;
}

export interface AnthropicBudgetStoreOptions {
	readonly agentDir: string;
	readonly limits: AnthropicBudgetLimits;
	/** Historical spend outside this ledger. */
	readonly baseline?: AnthropicBudgetBaseline;
	/** SQLite lock wait in milliseconds. Defaults to 5000. */
	readonly busyTimeoutMs?: number;
}

export type AnthropicBudgetAdmission =
	| { readonly admitted: true; readonly reservation: AnthropicBudgetReservation }
	| { readonly admitted: false; readonly reason: "daily-limit" | "monthly-limit" };

/**
 * Shared transactional budget ledger for managed Anthropic API calls.
 *
 * Historical spend is supplied by local day. Exact recorded message keys
 * exclude only their matching settled ledger entries; unmatched amounts remain
 * charged. No broad aggregate subtraction or time-based expiry is used. The
 * watermark is descriptive only.
 * With caps enabled, invalid baseline or ledger state throws and admission
 * fails closed.
 *
 * Call `reserve` before dispatch, `settle` only with confirmed final usage, and
 * `release` only when HTTP dispatch is known not to have happened. Never expire
 * reservations by age: interrupted or ambiguous calls retain their estimate.
 */
export class AnthropicBudget {
	readonly #db: DatabaseSync;
	readonly #limits: AnthropicBudgetLimits;
	readonly #baseline: AnthropicBudgetBaseline;

	constructor(options: AnthropicBudgetStoreOptions) {
		this.#limits = validateLimits(options.limits);
		this.#baseline = validateBaseline(options.baseline ?? { days: [], recordedFingerprints: [], watermark: "empty" });
		const directory = join(options.agentDir, "omo-mods", "anthropic");
		mkdirSync(directory, { recursive: true, mode: 0o700 });
		chmodSync(directory, 0o700);
		const databasePath = join(directory, "budget.sqlite");
		this.#db = new DatabaseSync(databasePath);
		chmodSync(databasePath, 0o600);
		this.#db.exec(`PRAGMA busy_timeout = ${validateTimeout(options.busyTimeoutMs ?? 5000)}`);
		this.#db.exec("PRAGMA journal_mode = WAL");
		this.#db.exec(`
			CREATE TABLE IF NOT EXISTS budget_meta (
				key TEXT PRIMARY KEY,
				value TEXT NOT NULL
			);
			CREATE TABLE IF NOT EXISTS reservations (
				request_id TEXT PRIMARY KEY,
				estimate_usd REAL NOT NULL CHECK (estimate_usd >= 0),
				actual_usd REAL CHECK (actual_usd >= 0),
				at_ms INTEGER NOT NULL,
				provider TEXT NOT NULL,
				model TEXT NOT NULL,
				status TEXT NOT NULL CHECK (status IN ('reserved', 'settled', 'released')),
				fingerprint TEXT
			);
		`);
		this.#db.prepare("INSERT OR IGNORE INTO budget_meta(key, value) VALUES ('version', '1')").run();
		this.#db.prepare("INSERT OR IGNORE INTO budget_meta(key, value) VALUES ('baseline_watermark', ?)").run(this.#baseline.watermark);
	}

	/** Atomically admit an estimate against daily and rolling-month spend. */
	reserve(request: AnthropicBudgetRequest): AnthropicBudgetAdmission {
		validateRequest(request);
		if (this.#limits.dailyUsd === undefined && this.#limits.monthlyUsd === undefined) {
			return { admitted: true, reservation: this.#insertReservation(request) };
		}
		return this.#transaction(() => {
			this.#verifyLedger();
			const dayStart = localDayStart(request.timestamp);
			const dayEnd = nextLocalDayStart(request.timestamp);
			const rollingStart = localDayStart(request.timestamp - 29 * 86_400_000);
			const totals = this.#db.prepare(`
				SELECT
					COALESCE(SUM(CASE WHEN status = 'reserved' OR (at_ms >= ? AND at_ms < ?) THEN
						CASE WHEN status = 'settled' THEN actual_usd ELSE estimate_usd END ELSE 0 END), 0) AS daily,
					COALESCE(SUM(CASE WHEN status = 'reserved' OR at_ms >= ? THEN
						CASE WHEN status = 'settled' THEN actual_usd ELSE estimate_usd END ELSE 0 END), 0) AS monthly
				FROM reservations WHERE status != 'released'
			`).get(dayStart, dayEnd, rollingStart) as { daily: number; monthly: number };
			const recorded = new Set(this.#baseline.recordedFingerprints.map(fingerprintKey));
			const settled = this.#db.prepare(`
				SELECT fingerprint, actual_usd, at_ms
				FROM reservations WHERE status = 'settled' AND fingerprint IS NOT NULL AND at_ms >= ?
			`).all(rollingStart) as Array<{ fingerprint: string; actual_usd: number; at_ms: number }>;
			let excludedDay = 0;
			let excludedMonth = 0;
			let excludedBaselineDay = 0;
			let excludedBaselineMonth = 0;
			for (const entry of settled) {
				if (!recorded.has(entry.fingerprint)) continue;
				if (entry.at_ms >= dayStart && entry.at_ms < dayEnd) excludedDay += entry.actual_usd;
				excludedMonth += entry.actual_usd;
			}
			const baselineDay = baselineForDay(this.#baseline, request.timestamp) - excludedBaselineDay;
			const baselineMonth = baselineForRange(this.#baseline, rollingStart, request.timestamp) - excludedBaselineMonth;
			if (this.#limits.dailyUsd !== undefined && totals.daily - excludedDay + baselineDay + request.estimateUsd > this.#limits.dailyUsd) {
				return { admitted: false, reason: "daily-limit" };
			}
			if (this.#limits.monthlyUsd !== undefined && totals.monthly - excludedMonth + baselineMonth + request.estimateUsd > this.#limits.monthlyUsd) {
				return { admitted: false, reason: "monthly-limit" };
			}
			return { admitted: true, reservation: this.#insertReservation(request) };
		});
	}

	/** Replace a reservation with confirmed final USD usage. */
	settle(requestId: string, actualUsd: number, fingerprint?: AnthropicUsageFingerprint): void {
		validateId(requestId);
		validateUsd(actualUsd, "actualUsd");
		if (fingerprint) validateFingerprint(fingerprint);
		this.#transaction(() => {
			this.#verifyLedger();
			const result = this.#db.prepare("UPDATE reservations SET actual_usd = ?, fingerprint = ?, status = 'settled' WHERE request_id = ? AND status = 'reserved'").run(actualUsd, fingerprint ? fingerprintKey(fingerprint) : null, requestId);
			if (result.changes !== 1) throw new Error(`no active reservation for request ${requestId}`);
		});
	}

	/** Settled request metadata for exact native-usage reconciliation. */
	settledEntries(): AnthropicBudgetReservation[] {
		this.#verifyLedger();
		const rows = this.#db.prepare(`
			SELECT request_id, estimate_usd, actual_usd, at_ms, provider, model, fingerprint
			FROM reservations WHERE status = 'settled' ORDER BY at_ms, request_id
		`).all() as Array<{ request_id: string; estimate_usd: number; actual_usd: number | null; at_ms: number; provider: string; model: string; fingerprint: string | null }>;
		return rows.map((row) => ({
			requestId: row.request_id,
			estimateUsd: row.estimate_usd,
			...(row.actual_usd !== null ? { actualUsd: row.actual_usd } : {}),
			timestamp: row.at_ms,
			provider: row.provider,
			model: row.model,
			status: "settled",
			...(row.fingerprint ? { fingerprint: parseFingerprint(row.fingerprint) } : {}),
		}));
	}

	/** Free a reservation only when HTTP dispatch is known not to have occurred. */
	releaseBeforeDispatch(requestId: string): void {
		validateId(requestId);
		this.#transaction(() => {
			this.#verifyLedger();
			const result = this.#db.prepare("UPDATE reservations SET status = 'released' WHERE request_id = ? AND status = 'reserved'").run(requestId);
			if (result.changes !== 1) throw new Error(`no active reservation for request ${requestId}`);
		});
	}

	close(): void {
		this.#db.close();
	}

	#insertReservation(request: AnthropicBudgetRequest): AnthropicBudgetReservation {
		this.#db.prepare(`
			INSERT INTO reservations(request_id, estimate_usd, at_ms, provider, model, status)
			VALUES (?, ?, ?, ?, ?, 'reserved')
		`).run(request.requestId, request.estimateUsd, request.timestamp, request.provider, request.model);
		return { ...request, status: "reserved" };
	}

	#transaction<T>(operation: () => T): T {
		this.#db.exec("BEGIN IMMEDIATE");
		try {
			const result = operation();
			this.#db.exec("COMMIT");
			return result;
		} catch (error) {
			this.#db.exec("ROLLBACK");
			throw error;
		}
	}

	#verifyLedger(): void {
		const meta = this.#db.prepare("SELECT value FROM budget_meta WHERE key = 'version'").get() as { value?: string } | undefined;
		if (meta?.value !== "1") throw new Error("Anthropic budget ledger metadata is corrupt");
		const bad = this.#db.prepare(`
			SELECT 1 FROM reservations
			WHERE typeof(request_id) != 'text' OR request_id = ''
				OR typeof(estimate_usd) NOT IN ('real', 'integer') OR estimate_usd < 0
				OR typeof(at_ms) NOT IN ('real', 'integer')
				OR status NOT IN ('reserved', 'settled', 'released')
				OR (status = 'settled' AND (actual_usd IS NULL OR actual_usd < 0))
			LIMIT 1
		`).get();
		if (bad) throw new Error("Anthropic budget ledger contains invalid reservation data");
	}
}

function validateLimits(limits: AnthropicBudgetLimits): AnthropicBudgetLimits {
	for (const [name, value] of Object.entries(limits)) if (value !== undefined) validateUsd(value, name);
	return { ...limits };
}

function validateBaseline(baseline: AnthropicBudgetBaseline): AnthropicBudgetBaseline {
	for (const entry of baseline.days) {
		if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.day) || Number.isNaN(Date.parse(`${entry.day}T00:00:00`))) throw new TypeError("baseline day must be a valid YYYY-MM-DD date");
		validateUsd(entry.spendUsd, "baseline.spendUsd");
	}
	for (const fingerprint of baseline.recordedFingerprints) validateFingerprint(fingerprint);
	if (typeof baseline.watermark !== "string" || baseline.watermark.length === 0) throw new TypeError("baseline.watermark must be a non-empty string");
	return { ...baseline, days: [...baseline.days], recordedFingerprints: [...baseline.recordedFingerprints] };
}

function validateRequest(request: AnthropicBudgetRequest): void {
	validateId(request.requestId);
	validateUsd(request.estimateUsd, "estimateUsd");
	if (!Number.isSafeInteger(request.timestamp) || request.timestamp < 0) throw new TypeError("timestamp must be a nonnegative safe integer");
	if (typeof request.provider !== "string" || !request.provider || typeof request.model !== "string" || !request.model) throw new TypeError("provider and model must be non-empty strings");
}

function validateFingerprint(fingerprint: AnthropicUsageFingerprint): void {
	if (!Number.isSafeInteger(fingerprint.timestamp) || fingerprint.timestamp < 0) throw new TypeError("fingerprint.timestamp must be a nonnegative safe integer");
	if (!Number.isSafeInteger(fingerprint.totalTokens) || fingerprint.totalTokens < 0) throw new TypeError("fingerprint.totalTokens must be a nonnegative safe integer");
	if (!Number.isSafeInteger(fingerprint.output) || fingerprint.output < 0) throw new TypeError("fingerprint.output must be a nonnegative safe integer");
	if (!fingerprint.provider || !fingerprint.model) throw new TypeError("fingerprint provider and model must be non-empty");
}

function fingerprintKey(fingerprint: AnthropicUsageFingerprint): string {
	return `${fingerprint.timestamp}:${fingerprint.provider}:${fingerprint.model}:${fingerprint.totalTokens}:${fingerprint.output}`;
}

function parseFingerprint(key: string): AnthropicUsageFingerprint {
	const parts = key.split(":");
	if (parts.length !== 5) throw new Error("Anthropic budget fingerprint is corrupt");
	const [timestamp, provider, model, totalTokens, output] = parts;
	const fingerprint = {
		timestamp: Number(timestamp),
		provider: provider ?? "",
		model: model ?? "",
		totalTokens: Number(totalTokens),
		output: Number(output),
	};
	validateFingerprint(fingerprint);
	return fingerprint;
}

function validateId(value: string): void {
	if (typeof value !== "string" || value.length === 0) throw new TypeError("requestId must be a non-empty string");
}

function validateUsd(value: number, name: string): void {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new TypeError(`${name} must be a finite nonnegative number`);
}

function validateTimeout(value: number): number {
	if (!Number.isSafeInteger(value) || value < 0) throw new TypeError("busyTimeoutMs must be a nonnegative safe integer");
	return value;
}

function localDayStart(timestamp: number): number {
	const date = new Date(timestamp);
	date.setHours(0, 0, 0, 0);
	return date.getTime();
}

function nextLocalDayStart(timestamp: number): number {
	const date = new Date(timestamp);
	date.setHours(0, 0, 0, 0);
	date.setDate(date.getDate() + 1);
	return date.getTime();
}

function localDate(timestamp: number): string {
	const date = new Date(timestamp);
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

function baselineForDay(baseline: AnthropicBudgetBaseline, timestamp: number): number {
	const day = localDate(timestamp);
	return baseline.days.filter((entry) => entry.day === day).reduce((total, entry) => total + entry.spendUsd, 0);
}

function baselineForRange(baseline: AnthropicBudgetBaseline, start: number, end: number): number {
	return baseline.days.filter((entry) => {
		const at = new Date(`${entry.day}T00:00:00`).getTime();
		return at >= start && at <= end;
	}).reduce((total, entry) => total + entry.spendUsd, 0);
}

