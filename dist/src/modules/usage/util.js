const EMAIL = /[^\s@]+@[^\s@]+/;
/** Account labels must never carry an email address; fall back to the slot name. */
export function safeLabel(displayName, slotName) {
    if (typeof displayName !== "string")
        return slotName;
    const trimmed = displayName.trim();
    if (!trimmed || EMAIL.test(trimmed) || trimmed.length > 40)
        return slotName;
    return trimmed;
}
export function formatTokens(value) {
    if (value >= 1e9)
        return `${(value / 1e9).toFixed(2)}B`;
    if (value >= 1e6)
        return `${(value / 1e6).toFixed(1)}M`;
    if (value >= 1e3)
        return `${(value / 1e3).toFixed(1)}k`;
    return String(Math.round(value));
}
export function formatMoney(value, currency = "USD") {
    if (value === undefined)
        return "-";
    const symbol = currency === "USD" ? "$" : `${currency} `;
    return `${symbol}${value < 10 ? value.toFixed(2) : value.toFixed(0)}`;
}
/** Codex reset credits: the applicable count can be a real fraction of the available count. */
export function resetCreditText(credits) {
    const available = credits.resetCredits;
    if (available === undefined || available <= 0)
        return "";
    const suffix = available === 1 ? "" : "s";
    if (credits.resetCreditsApplicable === undefined)
        return `${available} reset credit${suffix}`;
    return `${credits.resetCreditsApplicable}/${available} reset credit${suffix} applicable`;
}
let cachedDayTz;
let cachedDayStart = Number.NaN;
let cachedDayEnd = Number.NaN;
let cachedDayStr = "";
export function localDay(epochMs) {
    const tz = process.env.TZ ?? "";
    if (tz === cachedDayTz && epochMs >= cachedDayStart && epochMs < cachedDayEnd)
        return cachedDayStr;
    const d = new Date(epochMs);
    const y = d.getFullYear();
    const m = d.getMonth();
    const day = d.getDate();
    const mm = m < 9 ? `0${m + 1}` : String(m + 1);
    const dd = day < 10 ? `0${day}` : String(day);
    const formatted = `${y}-${mm}-${dd}`;
    if (Number.isFinite(epochMs)) {
        const start = new Date(y, m, day, 0, 0, 0, 0).getTime();
        const end = new Date(y, m, day + 1, 0, 0, 0, 0).getTime();
        if (start < end && new Date(start).getDate() === day && new Date(end - 1).getDate() === day) {
            cachedDayTz = tz;
            cachedDayStart = start;
            cachedDayEnd = end;
            cachedDayStr = formatted;
        }
    }
    return formatted;
}
