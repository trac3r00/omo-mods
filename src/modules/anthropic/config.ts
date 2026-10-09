export type AnthropicCacheRetention = "none" | "short" | "long";
export type AnthropicServiceTier = "standard_only" | "auto";

export interface AnthropicSetupInput {
	readonly id?: string;
	readonly baseUrl?: string;
	readonly keyEnv?: string;
	readonly models?: readonly string[];
	readonly cacheRetention?: AnthropicCacheRetention;
	readonly timeoutMs?: number;
	readonly maxRetries?: number;
	readonly maxRetryDelayMs?: number;
	readonly serviceTier?: AnthropicServiceTier;
	readonly fallbacks?: readonly string[];
}

export interface AnthropicPolicy {
	readonly id: string;
	readonly baseUrl: string;
	readonly keyEnv: string;
	readonly models: readonly string[];
	readonly cacheRetention: AnthropicCacheRetention;
	readonly timeoutMs: number;
	readonly maxRetries: number;
	readonly maxRetryDelayMs: number;
	readonly serviceTier: AnthropicServiceTier;
	readonly fallbacks: readonly string[];
}

export class AnthropicConfigError extends Error {
	readonly name = "AnthropicConfigError";
	readonly code: "invalid_input";

	constructor(message: string) {
		super(message);
		this.code = "invalid_input";
	}
}

const FIELDS = new Set([
	"id", "baseUrl", "keyEnv", "models", "cacheRetention",
	"timeoutMs", "maxRetries", "maxRetryDelayMs", "serviceTier", "fallbacks",
]);
const RESERVED_IDS = new Set([
	"anthropic", "openai", "omo", "opengateway", "openrouter", "chatgpt", "claude",
	"google", "gemini", "google-gemini", "google-antigravity", "openai-codex",
	"codex", "github-copilot", "copilot", "cursor", "deepseek", "groq", "mistral",
	"perplexity", "xai", "grok", "together", "fireworks", "amazon-bedrock",
	"azure-openai", "vertex", "subscription",
]);
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const MODEL_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const SELECTOR_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\/[a-zA-Z0-9][a-zA-Z0-9._-]*(?::(?:off|minimal|low|medium|high|xhigh|max))?$/;
const ENV_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const POLLUTION_KEYS = new Set(["__proto__", "prototype", "constructor"]);

function fail(message: string): never {
	throw new AnthropicConfigError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown, field: string, fallback: string): string {
	if (value === undefined) return fallback;
	if (typeof value !== "string" || value.trim() === "") return fail(`${field} must be a nonempty string`);
	return value.trim();
}

function numberValue(value: unknown, field: string, fallback: number, min: number, max: number): number {
	if (value === undefined) return fallback;
	if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
		return fail(`${field} must be an integer from ${min} to ${max}`);
	}
	return value;
}

function uniqueStrings(value: unknown, field: string, pattern: RegExp): readonly string[] {
	if (!Array.isArray(value) || value.length === 0) return fail(`${field} must be a nonempty array`);
	const values: string[] = [];
	const seen = new Set<string>();
	for (const item of value) {
		if (typeof item !== "string" || !pattern.test(item.trim())) return fail(`${field} contains an invalid value`);
		const normalized = item.trim();
		if (!seen.has(normalized)) {
			seen.add(normalized);
			values.push(normalized);
		}
	}
	return values;
}

function normalizeBaseUrl(value: unknown): string {
	const raw = stringValue(value, "baseUrl", "https://api.anthropic.com");
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return fail("baseUrl must be a valid HTTPS or loopback HTTP URL");
	}
	const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]" || url.hostname === "::1";
	if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) || url.username || url.password || url.search || url.hash) {
		return fail("baseUrl must use HTTPS or loopback HTTP without credentials, query, or fragment");
	}
	return raw.replace(/\/+$/, "");
}

export function parseAnthropicSetup(input: unknown): AnthropicPolicy {
	if (!isRecord(input)) return fail("input must be an object");
	const record = input;
	for (const key of Object.keys(record)) {
		if (POLLUTION_KEYS.has(key)) return fail(`input contains forbidden key: ${key}`);
		if (!FIELDS.has(key)) return fail(`input contains unknown field: ${key}`);
	}

	const id = stringValue(record.id, "id", "anthropic-api");
	const normalizedId = id.toLowerCase();
	if (!ID_PATTERN.test(id) || POLLUTION_KEYS.has(normalizedId) || RESERVED_IDS.has(normalizedId) ||
		normalizedId.endsWith("-subscription")) {
		return fail("id must be a safe, non-reserved provider ID");
	}
	const baseUrl = normalizeBaseUrl(record.baseUrl);
	const keyEnv = stringValue(record.keyEnv, "keyEnv", "ANTHROPIC_API_KEY");
	if (!ENV_PATTERN.test(keyEnv)) return fail("keyEnv must be a shell environment variable name");
	const models = record.models === undefined
		? ["claude-opus-5-5"]
		: uniqueStrings(record.models, "models", MODEL_PATTERN);
	const fallbacks = record.fallbacks === undefined ||
		(Array.isArray(record.fallbacks) && record.fallbacks.length === 0)
		? []
		: uniqueStrings(record.fallbacks, "fallbacks", SELECTOR_PATTERN);
	const cacheRetention = record.cacheRetention ?? "short";
	if (cacheRetention !== "none" && cacheRetention !== "short" && cacheRetention !== "long") {
		return fail("cacheRetention must be none, short, or long");
	}
	if (cacheRetention === "long" && baseUrl !== "https://api.anthropic.com") {
		return fail("long cache retention is supported only by https://api.anthropic.com");
	}
	const serviceTier = record.serviceTier ?? "standard_only";
	if (serviceTier !== "standard_only" && serviceTier !== "auto") return fail("serviceTier must be standard_only or auto");

	return {
		id,
		baseUrl,
		keyEnv,
		models,
		cacheRetention,
		timeoutMs: numberValue(record.timeoutMs, "timeoutMs", 300_000, 1_000, 600_000),
		maxRetries: numberValue(record.maxRetries, "maxRetries", 1, 0, 3),
		// Zero intentionally removes the client cap; server-directed retry waits remain uncapped.
		maxRetryDelayMs: numberValue(record.maxRetryDelayMs, "maxRetryDelayMs", 10_000, 0, 60_000),
		serviceTier,
		fallbacks,
	};
}
