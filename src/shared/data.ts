/** Small JSON-file, value and error helpers shared by every module; nothing here knows about accounts or quota. */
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

export function formatDuration(ms: number): string {
	if (!Number.isFinite(ms) || ms <= 0) return "now";
	const minutes = Math.round(ms / 60_000);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ${minutes % 60}m`;
	const days = Math.floor(hours / 24);
	return `${days}d ${hours % 24}h`;
}

export function errorText(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return redactSecrets(message).slice(0, 200);
}

export function redactSecrets(message: string): string {
	return message
		.replace(/(Bearer\s+)\S+/gi, "$1<redacted>")
		.replace(/\b((?:api[_-]?key|token|secret|password|passwd|authorization)["']?\s*[=:]\s*)\S+/gi, "$1<redacted>")
		.replace(/\b(?:sk|pk|ghp|gho|ghs|xox[abprs])[-_][A-Za-z0-9_-]{12,}/g, "<redacted>");
}
