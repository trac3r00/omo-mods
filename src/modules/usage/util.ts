const EMAIL = /[^\s@]+@[^\s@]+/;

/** Account labels must never carry an email address; fall back to the slot name. */
export function safeLabel(displayName: unknown, slotName: string): string {
	if (typeof displayName !== "string") return slotName;
	const trimmed = displayName.trim();
	if (!trimmed || EMAIL.test(trimmed) || trimmed.length > 40) return slotName;
	return trimmed;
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
