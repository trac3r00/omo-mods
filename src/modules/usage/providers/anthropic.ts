import type { AccountUsage, CreditsInfo, UsageWindow, WindowKind } from "../types.ts";
import { isRecord, num, safeLabel } from "../util.ts";

export const ANTHROPIC_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

function isoMs(value: unknown): number | undefined {
	if (typeof value !== "string") return undefined;
	const parsed = Date.parse(value);
	return Number.isFinite(parsed) ? parsed : undefined;
}

function limitKind(kind: string, group: string): WindowKind {
	if (kind === "session" || group === "session") return "5h";
	if (group === "weekly" || kind.startsWith("weekly")) return "weekly";
	if (group === "monthly") return "monthly";
	if (group === "daily") return "daily";
	return "other";
}

function limitLabel(kind: string, scope: string | undefined): string {
	if (kind === "session") return "Session (5h)";
	if (kind === "weekly_all") return "Weekly (all models)";
	if (scope) return `Weekly (${scope})`;
	return kind.replace(/_/g, " ");
}

interface ParsedLimits {
	windows: UsageWindow[];
	subLimits: UsageWindow[];
}

function fromLimitsArray(limits: unknown[]): ParsedLimits {
	const windows: UsageWindow[] = [];
	const subLimits: UsageWindow[] = [];
	for (const entry of limits) {
		if (!isRecord(entry)) continue;
		const kind = typeof entry.kind === "string" ? entry.kind : "limit";
		const group = typeof entry.group === "string" ? entry.group : "";
		const percent = num(entry.percent);
		if (percent === undefined) continue;
		const scope = typeof entry.scope === "string" ? entry.scope : undefined;
		const resetsAt = isoMs(entry.resets_at);
		const window: UsageWindow = {
			id: scope ? `${kind}:${scope}` : kind,
			label: limitLabel(kind, scope),
			kind: limitKind(kind, group),
			usedPercent: percent,
			...(resetsAt === undefined ? {} : { resetsAt }),
			...(scope ? { scope } : {}),
		};
		if (kind === "session" || kind === "weekly_all") windows.push(window);
		else if (scope || percent > 0) subLimits.push(window);
	}
	return { windows, subLimits };
}

const LEGACY_WINDOWS: Array<[key: string, label: string, kind: WindowKind, scope?: string]> = [
	["five_hour", "Session (5h)", "5h"],
	["seven_day", "Weekly (all models)", "weekly"],
	["seven_day_opus", "Weekly (Opus)", "weekly", "opus"],
	["seven_day_sonnet", "Weekly (Sonnet)", "weekly", "sonnet"],
];

function fromLegacyFields(body: Record<string, unknown>): ParsedLimits {
	const windows: UsageWindow[] = [];
	const subLimits: UsageWindow[] = [];
	for (const [key, label, kind, scope] of LEGACY_WINDOWS) {
		const raw = body[key];
		if (!isRecord(raw)) continue;
		const usedPercent = num(raw.utilization);
		if (usedPercent === undefined) continue;
		const resetsAt = isoMs(raw.resets_at);
		const window: UsageWindow = {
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

function parseExtraUsage(body: Record<string, unknown>): { credits?: CreditsInfo; monthly?: UsageWindow } {
	const extra = isRecord(body.extra_usage) ? body.extra_usage : undefined;
	const spend = isRecord(body.spend) ? body.spend : undefined;
	if (!extra && !spend) return {};
	const enabled = extra?.is_enabled === true || spend?.enabled === true;
	const usedMinor = isRecord(spend?.used) ? num(spend.used.amount_minor) : undefined;
	const exponent = isRecord(spend?.used) ? (num(spend.used.exponent) ?? 2) : 2;
	const used = usedMinor !== undefined ? usedMinor / 10 ** exponent : num(extra?.used_credits);
	const limit = num(extra?.monthly_limit);
	const currency =
		(isRecord(spend?.used) && typeof spend.used.currency === "string" ? spend.used.currency : undefined) ??
		(typeof extra?.currency === "string" ? extra.currency : undefined);
	const credits: CreditsInfo = {
		kind: "extra-usage",
		enabled,
		usable: enabled && extra?.spend_limit_reached !== true,
		...(used === undefined ? {} : { used }),
		...(limit === undefined ? {} : { limit }),
		...(limit !== undefined && used !== undefined ? { balance: Math.max(0, limit - used) } : {}),
		...(currency ? { currency } : {}),
	};
	const utilization = num(extra?.utilization);
	const monthly: UsageWindow | undefined =
		enabled && utilization !== undefined
			? { id: "extra_usage", label: "Extra usage (monthly)", kind: "monthly", usedPercent: utilization }
			: undefined;
	return { credits, ...(monthly ? { monthly } : {}) };
}

export function parseAnthropicUsage(body: unknown, account: string, displayName: unknown, now: number): AccountUsage {
	const base = { provider: "anthropic-subscription", account, label: safeLabel(displayName, account), source: "subscription" as const };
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

export async function fetchAnthropicUsage(token: string, signal?: AbortSignal): Promise<unknown> {
	const response = await fetch(ANTHROPIC_USAGE_URL, {
		headers: {
			Authorization: `Bearer ${token}`,
			"anthropic-beta": "oauth-2025-04-20",
			Accept: "application/json",
			"User-Agent": "claude-code/2.1.280",
		},
		...(signal ? { signal } : {}),
	});
	if (!response.ok) throw new Error(`usage endpoint returned HTTP ${response.status}`);
	return response.json();
}
