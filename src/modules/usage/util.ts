import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function readJson<T>(path: string, fallback: T): T {
	try {
		return JSON.parse(readFileSync(path, "utf8")) as T;
	} catch {
		return fallback;
	}
}

/** tmp + rename so concurrent readers never see a torn file. */
export function writeJsonAtomic(path: string, value: unknown, mode = 0o600): void {
	mkdirSync(dirname(path), { recursive: true });
	const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(tmp, JSON.stringify(value), { mode });
	renameSync(tmp, path);
}

export function num(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : undefined;
	}
	return undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

const EMAIL = /[^\s@]+@[^\s@]+/;

/** Account labels must never carry an email address; fall back to the slot name. */
export function safeLabel(displayName: unknown, slotName: string): string {
	if (typeof displayName !== "string") return slotName;
	const trimmed = displayName.trim();
	if (!trimmed || EMAIL.test(trimmed) || trimmed.length > 40) return slotName;
	return trimmed;
}

export function formatDuration(ms: number): string {
	if (!Number.isFinite(ms) || ms <= 0) return "now";
	const minutes = Math.round(ms / 60_000);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ${minutes % 60}m`;
	const days = Math.floor(hours / 24);
	return `${days}d ${hours % 24}h`;
}

export function formatTokens(value: number): string {
	if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
	if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
	if (value >= 1e3) return `${(value / 1e3).toFixed(1)}k`;
	return String(Math.round(value));
}

export function formatMoney(value: number | undefined, currency = "USD"): string {
	if (value === undefined) return "-";
	const symbol = currency === "USD" ? "$" : `${currency} `;
	return `${symbol}${value < 10 ? value.toFixed(2) : value.toFixed(0)}`;
}

/** Codex reset credits: the applicable count can be a real fraction of the available count. */
export function resetCreditText(credits: { resetCredits?: number; resetCreditsApplicable?: number }): string {
	const available = credits.resetCredits;
	if (available === undefined || available <= 0) return "";
	const suffix = available === 1 ? "" : "s";
	if (credits.resetCreditsApplicable === undefined) return `${available} reset credit${suffix}`;
	return `${credits.resetCreditsApplicable}/${available} reset credit${suffix} applicable`;
}

export function localDay(epochMs: number): string {
	const d = new Date(epochMs);
	const mm = String(d.getMonth() + 1).padStart(2, "0");
	const dd = String(d.getDate()).padStart(2, "0");
	return `${d.getFullYear()}-${mm}-${dd}`;
}

export function errorText(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return message
		.replace(/(Bearer\s+)\S+/gi, "$1<redacted>")
		.replace(/\b((?:api[_-]?key|token|secret|password|passwd|authorization)["']?\s*[=:]\s*)\S+/gi, "$1<redacted>")
		.replace(/\b(?:sk|pk|ghp|gho|ghs|xox[abprs])[-_][A-Za-z0-9_-]{12,}/g, "<redacted>")
		.slice(0, 200);
}
