import { isRecord, num } from "../../../shared/data.js";
import { safeLabel } from "../util.js";
export const WHAM_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
export function windowKindForSeconds(seconds) {
    if (seconds === undefined)
        return "other";
    const hours = seconds / 3600;
    if (hours >= 4 && hours <= 6)
        return "5h";
    if (hours >= 20 && hours <= 28)
        return "daily";
    if (hours >= 24 * 6 && hours <= 24 * 8)
        return "weekly";
    if (hours >= 24 * 27 && hours <= 24 * 32)
        return "monthly";
    return "other";
}
const KIND_LABEL = {
    "5h": "5h window",
    daily: "Daily",
    weekly: "Weekly",
    monthly: "Monthly",
    other: "Window",
};
function parseWindow(raw, id, scope) {
    if (!isRecord(raw))
        return undefined;
    const usedPercent = num(raw.used_percent);
    if (usedPercent === undefined)
        return undefined;
    const windowSeconds = num(raw.limit_window_seconds);
    const kind = windowKindForSeconds(windowSeconds);
    const resetAt = num(raw.reset_at);
    return {
        id,
        label: scope ? `${scope} ${KIND_LABEL[kind].toLowerCase()}` : KIND_LABEL[kind],
        kind,
        usedPercent,
        ...(resetAt === undefined ? {} : { resetsAt: resetAt * 1000 }),
        ...(windowSeconds === undefined ? {} : { windowSeconds }),
        ...(scope ? { scope } : {}),
    };
}
function parseRateLimit(raw, idPrefix, scope) {
    if (!isRecord(raw))
        return { windows: [], reached: false };
    const windows = [
        parseWindow(raw.primary_window, `${idPrefix}primary`, scope),
        parseWindow(raw.secondary_window, `${idPrefix}secondary`, scope),
    ].filter((w) => w !== undefined);
    const stillAllowed = raw.limit_reached === false && raw.allowed === true;
    const reached = raw.limit_reached === true || raw.allowed === false || (!stillAllowed && windows.some((w) => w.usedPercent >= 100));
    return { windows, reached };
}
function parseCredits(raw) {
    if (!isRecord(raw))
        return undefined;
    const balance = num(raw.balance);
    const unlimited = raw.unlimited === true;
    const enabled = raw.has_credits === true;
    return {
        kind: "codex-credits",
        enabled,
        usable: enabled && raw.overage_limit_reached !== true && (unlimited || (balance ?? 0) > 0),
        ...(balance === undefined ? {} : { balance }),
        unlimited,
    };
}
function parseModels(raw) {
    if (!isRecord(raw))
        return [];
    return Object.entries(raw).flatMap(([model, value]) => {
        if (!isRecord(value))
            return [];
        const availableAt = typeof value.available_at === "string" ? Date.parse(value.available_at) : undefined;
        return [
            {
                model,
                available: value.available !== false,
                ...(availableAt !== undefined && Number.isFinite(availableAt) ? { availableAt } : {}),
                ...(typeof value.credits_would_enable === "boolean" ? { creditsWouldEnable: value.credits_would_enable } : {}),
            },
        ];
    });
}
export function parseWhamUsage(body, account, displayName, now) {
    const base = { provider: "chatgpt-subscription", account, label: safeLabel(displayName, account), source: "subscription" };
    if (!isRecord(body)) {
        return { ...base, windows: [], subLimits: [], models: [], tier: "unknown", fetchedAt: now, error: "malformed usage response" };
    }
    const main = parseRateLimit(body.rate_limit, "");
    const subLimits = [];
    if (Array.isArray(body.additional_rate_limits)) {
        for (const entry of body.additional_rate_limits) {
            if (!isRecord(entry))
                continue;
            const name = typeof entry.limit_name === "string" ? entry.limit_name : "extra";
            const slug = typeof entry.normal_model_slug === "string" ? entry.normal_model_slug : undefined;
            const scope = slug ? `${name} (${slug})` : name;
            subLimits.push(...parseRateLimit(entry.rate_limit, `${name}:`, scope).windows);
        }
    }
    const review = parseRateLimit(body.code_review_rate_limit, "code-review:", "code review");
    subLimits.push(...review.windows);
    const credits = parseCredits(body.credits);
    const resetCreditsRaw = isRecord(body.rate_limit_reset_credits) ? body.rate_limit_reset_credits : undefined;
    const resetCredits = resetCreditsRaw ? num(resetCreditsRaw.available_count) : undefined;
    const resetCreditsApplicable = resetCreditsRaw ? num(resetCreditsRaw.applicable_available_count) : undefined;
    let tier = "included";
    if (main.reached)
        tier = credits?.usable ? "paid" : "exhausted";
    return {
        ...base,
        ...(typeof body.plan_type === "string" ? { plan: body.plan_type } : {}),
        windows: main.windows,
        subLimits,
        ...(credits ? { credits } : {}),
        models: parseModels(body.model_usage),
        ...(resetCredits === undefined ? {} : { resetCredits }),
        ...(resetCreditsApplicable === undefined ? {} : { resetCreditsApplicable }),
        tier,
        fetchedAt: now,
    };
}
/**
 * The workspace a login belongs to, from its token's claims. Without it the usage endpoint answers for
 * the user's default workspace, so two logins of one person in different workspaces both read the
 * other workspace's quota (seen live: 100% instead of 50% and 65%). OmO's own quota check sends it too.
 */
export function whamHeaders(token) {
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/json", "User-Agent": "codex_cli_rs" };
    try {
        const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
        const auth = isRecord(claims) ? claims["https://api.openai.com/auth"] : undefined;
        if (isRecord(auth) && typeof auth.chatgpt_account_id === "string" && auth.chatgpt_account_id)
            headers["chatgpt-account-id"] = auth.chatgpt_account_id;
    }
    catch {
        // Not a JWT: the endpoint still answers, for the default workspace.
    }
    return headers;
}
export async function fetchWhamUsage(token, signal) {
    const response = await fetch(WHAM_USAGE_URL, {
        headers: whamHeaders(token),
        ...(signal ? { signal } : {}),
    });
    if (!response.ok)
        throw new Error(`usage endpoint returned HTTP ${response.status}`);
    return response.json();
}
