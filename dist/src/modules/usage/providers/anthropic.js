import { isRecord, num, safeLabel } from "../util.js";
export const ANTHROPIC_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
function isoMs(value) {
    if (typeof value !== "string")
        return undefined;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
}
function limitKind(kind, group) {
    if (kind === "session" || group === "session")
        return "5h";
    if (group === "weekly" || kind.startsWith("weekly"))
        return "weekly";
    if (group === "monthly")
        return "monthly";
    if (group === "daily")
        return "daily";
    return "other";
}
function limitLabel(kind, scope) {
    if (kind === "session")
        return "Session (5h)";
    if (kind === "weekly_all")
        return "Weekly (all models)";
    if (scope)
        return `Weekly (${scope})`;
    return kind.replace(/_/g, " ");
}
function fromLimitsArray(limits) {
    const windows = [];
    const subLimits = [];
    for (const entry of limits) {
        if (!isRecord(entry))
            continue;
        const kind = typeof entry.kind === "string" ? entry.kind : "limit";
        const group = typeof entry.group === "string" ? entry.group : "";
        const percent = num(entry.percent);
        if (percent === undefined)
            continue;
        const scope = typeof entry.scope === "string" ? entry.scope : undefined;
        const resetsAt = isoMs(entry.resets_at);
        const window = {
            id: scope ? `${kind}:${scope}` : kind,
            label: limitLabel(kind, scope),
            kind: limitKind(kind, group),
            usedPercent: percent,
            ...(resetsAt === undefined ? {} : { resetsAt }),
            ...(scope ? { scope } : {}),
        };
        if (kind === "session" || kind === "weekly_all")
            windows.push(window);
        else if (scope || percent > 0)
            subLimits.push(window);
    }
    return { windows, subLimits };
}
const LEGACY_WINDOWS = [
    ["five_hour", "Session (5h)", "5h"],
    ["seven_day", "Weekly (all models)", "weekly"],
    ["seven_day_opus", "Weekly (Opus)", "weekly", "opus"],
    ["seven_day_sonnet", "Weekly (Sonnet)", "weekly", "sonnet"],
];
function fromLegacyFields(body) {
    const windows = [];
    const subLimits = [];
    for (const [key, label, kind, scope] of LEGACY_WINDOWS) {
        const raw = body[key];
        if (!isRecord(raw))
            continue;
        const usedPercent = num(raw.utilization);
        if (usedPercent === undefined)
            continue;
        const resetsAt = isoMs(raw.resets_at);
        const window = {
            id: key,
            label,
            kind,
            usedPercent,
            ...(resetsAt === undefined ? {} : { resetsAt }),
            ...(scope ? { scope } : {}),
        };
        (scope ? subLimits : windows).push(window);
    }
    return { windows, subLimits };
}
function parseExtraUsage(body) {
    const extra = isRecord(body.extra_usage) ? body.extra_usage : undefined;
    const spend = isRecord(body.spend) ? body.spend : undefined;
    if (!extra && !spend)
        return {};
    const enabled = extra?.is_enabled === true || spend?.enabled === true;
    const usedMinor = isRecord(spend?.used) ? num(spend.used.amount_minor) : undefined;
    const exponent = isRecord(spend?.used) ? (num(spend.used.exponent) ?? 2) : 2;
    const used = usedMinor !== undefined ? usedMinor / 10 ** exponent : num(extra?.used_credits);
    const limit = num(extra?.monthly_limit);
    const currency = (isRecord(spend?.used) && typeof spend.used.currency === "string" ? spend.used.currency : undefined) ??
        (typeof extra?.currency === "string" ? extra.currency : undefined);
    const credits = {
        kind: "extra-usage",
        enabled,
        usable: enabled && extra?.spend_limit_reached !== true,
        ...(used === undefined ? {} : { used }),
        ...(limit === undefined ? {} : { limit }),
        ...(limit !== undefined && used !== undefined ? { balance: Math.max(0, limit - used) } : {}),
        ...(currency ? { currency } : {}),
    };
    const utilization = num(extra?.utilization);
    const monthly = enabled && utilization !== undefined
        ? { id: "extra_usage", label: "Extra usage (monthly)", kind: "monthly", usedPercent: utilization }
        : undefined;
    return { credits, ...(monthly ? { monthly } : {}) };
}
export function parseAnthropicUsage(body, account, displayName, now) {
    const base = { provider: "anthropic-subscription", account, label: safeLabel(displayName, account), source: "subscription" };
    if (!isRecord(body)) {
        return { ...base, windows: [], subLimits: [], models: [], tier: "unknown", fetchedAt: now, error: "malformed usage response" };
    }
    const parsed = Array.isArray(body.limits) && body.limits.length > 0 ? fromLimitsArray(body.limits) : fromLegacyFields(body);
    const { credits, monthly } = parseExtraUsage(body);
    const locked = ["five_hour", "seven_day"].some((key) => {
        const raw = body[key];
        return isRecord(raw) && typeof raw.locked_reason === "string" && raw.locked_reason !== "";
    });
    const reached = locked || parsed.windows.some((w) => w.usedPercent >= 100);
    const tier = !reached ? "included" : credits?.usable ? "paid" : "exhausted";
    return {
        ...base,
        windows: monthly ? [...parsed.windows, monthly] : parsed.windows,
        subLimits: parsed.subLimits,
        ...(credits ? { credits } : {}),
        models: [],
        tier,
        fetchedAt: now,
    };
}
export async function fetchAnthropicUsage(token, signal) {
    const response = await fetch(ANTHROPIC_USAGE_URL, {
        headers: {
            Authorization: `Bearer ${token}`,
            "anthropic-beta": "oauth-2025-04-20",
            Accept: "application/json",
            "User-Agent": "claude-code/2.1.280",
        },
        ...(signal ? { signal } : {}),
    });
    if (!response.ok)
        throw new Error(`usage endpoint returned HTTP ${response.status}`);
    return response.json();
}
