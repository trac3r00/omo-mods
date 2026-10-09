import { isRecord, type JsonObject } from "./bundle-format.ts";

export const REDACTED = "<redacted>";

const SECRET_KEY = /(api[-_]?key|token|secret|password|authorization|bearer|cookie|refresh|access)/i;
const OPAQUE_KEYS = new Set(["headers", "env"]);

export function redactText(text: string): string {
	return text.replace(/("((?:[^"\\]|\\.)*)"\s*:\s*)"(?:[^"\\]|\\.)*"/g, (whole, head: string, key: string) => (SECRET_KEY.test(key) ? `${head}"${REDACTED}"` : whole));
}

function blankLeaves(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(blankLeaves);
	if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, blankLeaves(child)]));
	return REDACTED;
}

export function deepRedact(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(deepRedact);
	if (!isRecord(value)) return value;
	const out: JsonObject = {};
	for (const [key, child] of Object.entries(value)) {
		if (OPAQUE_KEYS.has(key.toLowerCase())) out[key] = blankLeaves(child);
		else if (SECRET_KEY.test(key) && (typeof child === "string" || (typeof child === "object" && child !== null))) out[key] = blankLeaves(child);
		else out[key] = deepRedact(child);
	}
	return out;
}

export function blankRedacted(value: unknown): unknown {
	if (value === REDACTED) return "";
	if (Array.isArray(value)) return value.map(blankRedacted);
	if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, blankRedacted(child)]));
	return value;
}

export function managedProviderForBundle(provider: JsonObject, keyEnv: string): JsonObject {
	const sanitized = deepRedact(provider);
	if (!isRecord(sanitized) || !Array.isArray(sanitized.models)) throw new Error("Managed Anthropic provider has invalid model metadata");
	return {
		...sanitized,
		apiKey: `$${keyEnv}`,
		models: sanitized.models.map((model) => isRecord(model) ? { ...model, apiKey: `$${keyEnv}` } : model),
	};
}
