import type { AccountUsage, UsageWindow } from "../types.ts";
import { isRecord, num } from "../../../shared/data.ts";
import { consoleBudgetFor, readConsoleCache, openCodePlanFor, type ConsoleCache } from "./console.ts";
import { CURSOR_PROVIDER, readCursorUsage } from "./cursor.ts";
import { readOpenGatewayBalance } from "./opengateway.ts";
import { readOpenAiUsage } from "./openai.ts";

export interface ApiCreditReadContext {
	/** The usage store's Console cache; absent in direct reader tests. */
	cachePath?: string;
}

export interface ApiCreditReader {
	provider: string;
	label: string;
	source?: "api" | "subscription";
	/** OAuth readers get the provider's refreshed access token instead of an API key. */
	auth?: "api-key" | "oauth";
	readonly timeoutMs?: number;
	read(key: string, signal?: AbortSignal, context?: ApiCreditReadContext): Promise<Omit<AccountUsage, "provider" | "account" | "label" | "source" | "fetchedAt">>;
}

function consoleCache(context: ApiCreditReadContext | undefined): ConsoleCache {
	return context?.cachePath ? readConsoleCache(context.cachePath) : { version: 1 };
}

function goWindow(id: "rolling" | "weekly" | "monthly", raw: unknown, now: number): UsageWindow | undefined {
	if (!isRecord(raw)) return undefined;
	const used = num(raw.percent) ?? num(raw.usagePercent);
	if (used === undefined) return undefined;
	const resetIn = num(raw.resetInSec) ?? num(raw.reset_in_sec);
	const resetAt = typeof raw.resetsAt === "string" ? Date.parse(raw.resetsAt) : typeof raw.resetAt === "string" ? Date.parse(raw.resetAt) : Number.NaN;
	const meta = { rolling: { label: "5-hour", kind: "5h" as const }, weekly: { label: "Weekly", kind: "weekly" as const }, monthly: { label: "Monthly", kind: "monthly" as const } }[id];
	return {
		id,
		label: meta.label,
		kind: meta.kind,
		usedPercent: used,
		...(resetIn !== undefined ? { resetsAt: now + resetIn * 1_000 } : Number.isFinite(resetAt) ? { resetsAt: resetAt } : {}),
	};
}

/** OpenCode Go's usage API reports percentages (0-100) as `usage.{rolling,weekly,monthly}` or, in older builds, `{rolling,weekly,monthly}Usage`. */
export function parseOpenCodeGo(body: unknown, now: number): Omit<AccountUsage, "provider" | "account" | "label" | "source" | "fetchedAt"> {
	const data = isRecord(body) ? body : {};
	const nested = isRecord(data.usage) ? data.usage : {};
	const windows = (["rolling", "weekly", "monthly"] as const)
		.map((id) => goWindow(id, nested[id] ?? data[`${id}Usage`], now))
		.filter((w): w is UsageWindow => w !== undefined);
	if (windows.length === 0) throw new Error("OpenCode Go usage response had no quota windows");
	return { windows, subLimits: [], models: [], plan: "OpenCode Go", tier: windows.some((w) => w.usedPercent >= 100) ? "exhausted" : "included" };
}

async function getJson(url: string, key: string, signal?: AbortSignal): Promise<unknown> {
	const response = await fetch(url, {
		headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
		...(signal ? { signal } : {}),
	});
	if (!response.ok) throw new Error(`credits endpoint returned HTTP ${response.status}`);
	return response.json();
}

export function parseOpenRouter(keyInfo: unknown, credits: unknown): Omit<AccountUsage, "provider" | "account" | "label" | "source" | "fetchedAt"> {
	const data = isRecord(keyInfo) && isRecord(keyInfo.data) ? keyInfo.data : {};
	const creditData = isRecord(credits) && isRecord(credits.data) ? credits.data : {};
	const totalCredits = num(creditData.total_credits);
	const totalUsage = num(creditData.total_usage);
	const limitRemaining = num(data.limit_remaining);
	const balance = totalCredits !== undefined && totalUsage !== undefined ? Math.max(0, totalCredits - totalUsage) : limitRemaining;
	const usable = (balance === undefined || balance > 0) && (limitRemaining === undefined || limitRemaining > 0);
	const daily = num(data.usage_daily);
	const weekly = num(data.usage_weekly);
	const monthly = num(data.usage_monthly);
	const total = num(data.usage);
	return {
		windows: [],
		subLimits: [],
		credits: {
			kind: "api-balance",
			enabled: true,
			usable,
			...(balance === undefined ? {} : { balance }),
			...(totalUsage === undefined ? {} : { used: totalUsage }),
			...(totalCredits === undefined ? {} : { limit: totalCredits }),
			currency: "USD",
		},
		spend: {
			...(daily === undefined ? {} : { daily }),
			...(weekly === undefined ? {} : { weekly }),
			...(monthly === undefined ? {} : { monthly }),
			...(total === undefined ? {} : { total }),
			currency: "USD",
		},
		models: [],
		tier: usable ? "included" : "exhausted",
	};
}

export function parseVercelCredits(body: unknown): Omit<AccountUsage, "provider" | "account" | "label" | "source" | "fetchedAt"> {
	const data = isRecord(body) ? body : {};
	const balance = num(data.balance);
	const used = num(data.total_used);
	const usable = balance === undefined || balance > 0;
	return {
		windows: [],
		subLimits: [],
		credits: {
			kind: "api-balance",
			enabled: true,
			usable,
			...(balance === undefined ? {} : { balance }),
			...(used === undefined ? {} : { used }),
			currency: "USD",
		},
		...(used === undefined ? {} : { spend: { total: used, currency: "USD" } }),
		models: [],
		tier: usable ? "included" : "exhausted",
	};
}

export const API_CREDIT_READERS: readonly ApiCreditReader[] = [
	{
		provider: CURSOR_PROVIDER,
		label: "Cursor",
		source: "subscription",
		auth: "oauth",
		timeoutMs: 15_000,
		read: readCursorUsage,
	},
	{
		provider: "anthropic",
		label: "Anthropic API",
		async read(key, _signal, context) {
			const cache = consoleCache(context);
			const budget = consoleBudgetFor(cache, key);
			const organization = cache.anthropic?.billing.organization;
			const knownKeys = (cache.anthropic?.keySuffixes.length ?? 0) > 0;
			const capReached = budget?.cap !== undefined && budget.spent !== undefined ? budget.spent >= budget.cap : false;
			return {
				windows: [],
				subLimits: [],
				models: [],
				tier: budget ? (capReached || budget.available <= 0 ? "exhausted" : "included") : "unknown",
				...(budget ? { console: budget } : {}),
				error: budget
					? "Per-key usage requires an Anthropic Admin API key; showing the Console organization budget and shared local spend"
					: knownKeys
						? `Console key not found in ${organization ?? "the connected organization"}; per-key usage requires an Anthropic Admin API key`
						: "Per-key usage requires an Anthropic Admin API key; showing shared local spend",
			};
		},
	},
	{
		provider: "openai",
		label: "OpenAI API",
		read: (key, signal) => readOpenAiUsage(key, signal),
	},
	{
		provider: "opengateway",
		label: "OpenGateway",
		timeoutMs: 30_000,
		read: readOpenGatewayBalance,
	},
	{
		provider: "openrouter",
		label: "OpenRouter",
		async read(key, signal) {
			const [keyInfo, credits] = await Promise.all([
				getJson("https://openrouter.ai/api/v1/key", key, signal),
				getJson("https://openrouter.ai/api/v1/credits", key, signal).catch(() => undefined),
			]);
			return parseOpenRouter(keyInfo, credits);
		},
	},
	{
		provider: "vercel-ai-gateway",
		label: "Vercel AI Gateway",
		async read(key, signal) {
			return parseVercelCredits(await getJson("https://ai-gateway.vercel.sh/v1/credits", key, signal));
		},
	},
	{
		provider: "opencode-go",
		label: "OpenCode Go",
		source: "subscription",
		async read(key, signal, context) {
			const parsed = parseOpenCodeGo(await getJson("https://opencode.ai/zen/go/v1/usage", key, signal), Date.now());
			const plan = openCodePlanFor(consoleCache(context));
			return { ...parsed, ...(plan ? { plan: plan.plan, planSource: "console" as const } : {}) };
		},
	},
];
