/** Compaction uses runtime.stream without the sessionId normal turns supply. */
export function applyGoSessionHeader(
	headers: Record<string, string | null | undefined>,
	provider: string | undefined,
	sessionId: string,
): void {
	if (provider !== "opencode-go") return;
	const existing = Object.keys(headers).find((name) => name.toLowerCase() === "x-opencode-session");
	if (existing && headers[existing]) return;
	if (existing) delete headers[existing];
	headers["x-opencode-session"] = sessionId;
}
