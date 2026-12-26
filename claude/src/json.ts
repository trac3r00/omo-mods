export type Json = Record<string, unknown>;

export function isRecord(value: unknown): value is Json {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function text(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

export function count(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** One JSON object, or undefined for a line that is not one (a session cut off mid-write ends in half a line). */
export function parseJson(source: string): Json | undefined {
	try {
		const value: unknown = JSON.parse(source);
		return isRecord(value) ? value : undefined;
	} catch (error) {
		if (error instanceof SyntaxError) return undefined;
		throw error;
	}
}

export function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
