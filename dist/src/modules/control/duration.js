const UNIT_MS = {
    s: 1_000,
    sec: 1_000,
    secs: 1_000,
    second: 1_000,
    seconds: 1_000,
    m: 60_000,
    min: 60_000,
    mins: 60_000,
    minute: 60_000,
    minutes: 60_000,
    h: 3_600_000,
    hr: 3_600_000,
    hrs: 3_600_000,
    hour: 3_600_000,
    hours: 3_600_000,
    d: 86_400_000,
    day: 86_400_000,
    days: 86_400_000,
    w: 604_800_000,
    wk: 604_800_000,
    week: 604_800_000,
    weeks: 604_800_000,
};
export const MAX_DURATION_MS = 8 * 604_800_000;
/**
 * "90s", "25m", "1h30m", "2 hours", "1d 4h", "3w". A bare number means minutes,
 * the unit people mean most often for a work timer.
 */
export function parseDuration(input) {
    const text = input.trim().toLowerCase();
    if (/^\d+(\.\d+)?$/.test(text))
        return checked(Number(text) * 60_000, input);
    const parts = [...text.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/g)];
    const consumed = parts.map((p) => p[0]).join("").replace(/\s+/g, "");
    if (parts.length === 0 || consumed !== text.replace(/\s+/g, ""))
        throw new Error(`can't read "${input}" - try 90s, 25m, 1h30m, 2d or 1w`);
    let total = 0;
    for (const [, amount, unit] of parts) {
        const ms = UNIT_MS[unit ?? ""];
        if (ms === undefined)
            throw new Error(`unknown unit "${unit}" - use s, m, h, d or w`);
        total += Number(amount) * ms;
    }
    return checked(total, input);
}
function checked(ms, input) {
    if (!(ms >= 1_000))
        throw new Error(`"${input}" is too short - the minimum is 1s`);
    if (ms > MAX_DURATION_MS)
        throw new Error(`"${input}" is too long - the maximum is 8 weeks`);
    return Math.round(ms);
}
export function formatRemaining(ms) {
    const total = Math.max(0, Math.ceil(ms / 1_000));
    const days = Math.floor(total / 86_400);
    const hours = Math.floor((total % 86_400) / 3_600);
    const minutes = Math.floor((total % 3_600) / 60);
    const seconds = total % 60;
    const clock = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    return days > 0 ? `${days}d ${clock}` : clock;
}
export function formatWallClock(epochMs, now) {
    const at = new Date(epochMs);
    const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const sameDay = new Date(now).toDateString() === at.toDateString();
    return sameDay ? time : `${at.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} ${time}`;
}
