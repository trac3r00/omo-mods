import { MessagingError } from "./types.ts";

// This package has no runtime schema dependency; keep narrowing at I/O boundaries.
export function record(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new MessagingError("response", "Expected an object in messaging data.");
	}
	return Object.fromEntries(Object.entries(value));
}
export function text(value: unknown): string {
	if (typeof value !== "string") throw new MessagingError("response", "Expected text in messaging data.");
	return value;
}
export function optionalText(value: unknown): string {
	return value === undefined || value === null ? "" : text(value);
}
export function array(value: unknown): readonly unknown[] {
	if (!Array.isArray(value)) throw new MessagingError("response", "Expected a list in messaging data.");
	return value;
}
export function count(value: unknown): number | null {
	if (value === undefined || value === null) return null;
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
		throw new MessagingError("response", "Expected a nonnegative count in messaging data.");
	}
	return value;
}
export function json(source: string): unknown {
	try {
		return JSON.parse(source);
	} catch (error) {
		if (error instanceof SyntaxError) throw new MessagingError("response", "Messaging data is not valid JSON.");
		throw error;
	}
}
