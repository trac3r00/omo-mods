export function formatLocalTime(iso, timeZone) {
    const when = new Date(iso);
    if (!Number.isFinite(when.getTime()))
        return iso;
    return new Intl.DateTimeFormat("en-US", {
        ...(timeZone ? { timeZone } : {}),
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZoneName: "short",
    }).format(when);
}
export function humanDuration(seconds) {
    if (seconds < 60)
        return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60)
        return `${minutes}m`;
    return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}
/** A bare "21:00 EDT" reads as today, so a change on another local day names its weekday; one still ahead gets a countdown. */
export function formatChangeTime(iso, now = Date.now(), timeZone) {
    const when = Date.parse(iso);
    if (!Number.isFinite(when))
        return iso;
    const zone = timeZone ? { timeZone } : {};
    const day = new Intl.DateTimeFormat("en-US", { ...zone, year: "numeric", month: "2-digit", day: "2-digit" });
    const weekday = day.format(when) === day.format(now) ? "" : `${new Intl.DateTimeFormat("en-US", { ...zone, weekday: "short" }).format(when)} `;
    const countdown = when > now ? ` (in ${humanDuration(Math.ceil((when - now) / 1000))})` : "";
    return `${weekday}${formatLocalTime(iso, timeZone)}${countdown}`;
}
