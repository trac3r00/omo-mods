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
