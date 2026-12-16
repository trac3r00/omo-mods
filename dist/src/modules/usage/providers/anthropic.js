import { isRecord, num } from "../../../shared/data.js";
import { safeLabel } from "../util.js";
export const ANTHROPIC_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const CLAUDE_VERSION = "2.1.280";
export function parseAnthropicResetGrants(body) {
    if (!isRecord(body) || !isRecord(body.cedar_ember))
        return undefined;
    const block = body.cedar_ember;
    if (block.eligible === false && block.grants === undefined)
        return [];
    if (!Array.isArray(block.grants))
        return undefined;
    const grants = [];
    for (const raw of block.grants) {
        if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.resets_left !== "number" || !Number.isFinite(raw.resets_left))
            return undefined;
        if (raw.resets_left < 0 || typeof raw.resets_total !== "number" || !Number.isFinite(raw.resets_total) || raw.resets_total < raw.resets_left)
            return undefined;
        const endsAt = isoMs(raw.ends_at);
        const usableNow = raw.usable_now === true && raw.paused !== true;
        const reason = raw.paused === true ? "paused" : typeof raw.unavailable_reason === "string" ? raw.unavailable_reason : undefined;
        grants.push({
            id: raw.id,
            label: typeof raw.label === "string" ? raw.label : raw.id,
            left: raw.resets_left,
            total: raw.resets_total,
            ...(endsAt === undefined ? {} : { endsAt }),
            usableNow,
            clears: Array.isArray(raw.clears) ? raw.clears.filter((value) => typeof value === "string") : [],
            ...(reason ? { unavailableReason: reason } : {}),
        });
    }
    return grants;
}
export async function fetchAnthropicResetGrants(token, signal) {
    const response = await fetch(`${ANTHROPIC_USAGE_URL}?cedar_ember=1&skip_spend=1`, {
        headers: {
            Authorization: `Bearer ${token}`,
            "anthropic-beta": "oauth-2025-04-20",
            Accept: "application/json",
            "User-Agent": `claude-cli/${CLAUDE_VERSION} (external, cli)`,
        },
        ...(signal ? { signal } : {}),
    });
    if (!response.ok)
        throw new Error(`reset grants endpoint returned HTTP ${response.status}`);
    const grants = parseAnthropicResetGrants(await response.json());
    if (!grants)
        throw new Error("malformed reset grants response");
    return grants;
}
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
/** Anthropic nests a scoped limit's model as `{ id, display_name }`; older payloads use a plain string. */
function scopeName(value) {
    if (typeof value === "string")
        return value.trim() || undefined;
    if (!isRecord(value))
        return undefined;
    if (typeof value.model === "string")
        return value.model.trim() || undefined;
    if (isRecord(value.model)) {
        for (const key of ["display_name", "displayName", "name", "id"]) {
            const candidate = value.model[key];
            if (typeof candidate === "string" && candidate.trim())
                return candidate.trim();
        }
    }
    if (typeof value.surface === "string")
        return value.surface.trim() || undefined;
    return undefined;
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
        const scope = scopeName(entry.scope);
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
function moneyValue(value) {
    const direct = num(value);
    if (direct !== undefined)
        return direct;
    if (!isRecord(value))
        return undefined;
    const minor = num(value.amount_minor) ?? num(value.amountMinor);
    if (minor !== undefined)
        return minor / 10 ** (num(value.exponent) ?? 2);
    return num(value.amount) ?? num(value.value);
}
function parseExtraUsage(body) {
    const extra = isRecord(body.extra_usage) ? body.extra_usage : undefined;
    const spend = isRecord(body.spend) ? body.spend : undefined;
    if (!extra && !spend)
        return {};
    const enabled = extra?.is_enabled === true || spend?.enabled === true;
    const used = moneyValue(spend?.used) ?? num(extra?.used_credits);
    const limit = moneyValue(spend?.limit) ?? moneyValue(spend?.cap) ?? num(extra?.monthly_limit);
    const balance = moneyValue(spend?.balance) ?? (limit !== undefined && used !== undefined ? Math.max(0, limit - used) : undefined);
    const utilization = num(spend?.percent) ?? num(extra?.utilization);
    const currency = (isRecord(spend?.used) && typeof spend.used.currency === "string" ? spend.used.currency : undefined) ??
        (typeof spend?.currency === "string" ? spend.currency : undefined) ??
        (typeof extra?.currency === "string" ? extra.currency : undefined);
    const reached = extra?.spend_limit_reached === true || spend?.spend_limit_reached === true || (utilization !== undefined && utilization >= 100) || (balance !== undefined && balance <= 0);
    const credits = {
        kind: "extra-usage",
        enabled,
        usable: enabled && !reached,
        ...(used === undefined ? {} : { used }),
        ...(limit === undefined ? {} : { limit }),
        ...(balance === undefined ? {} : { balance }),
        ...(currency ? { currency } : {}),
    };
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
export function anthropicUsageHeaders(token) {
    return { Authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20", Accept: "application/json", "User-Agent": `claude-code/${CLAUDE_VERSION}` };
}
export async function fetchAnthropicUsage(token, signal) {
    const response = await fetch(ANTHROPIC_USAGE_URL, {
        headers: anthropicUsageHeaders(token),
        ...(signal ? { signal } : {}),
    });
    if (!response.ok)
        throw new Error(`usage endpoint returned HTTP ${response.status}`);
    return response.json();
}
