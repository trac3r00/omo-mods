import { addPerf, dayKey, emptyPerf, hourKey, type PerfAggregate, type PerfSummary, type SessionSummary, summarizePerf, type UsageBlock, usageBlocks } from "./analytics.ts";
import { type ExternalSummary, summarizeExternal } from "./external.ts";
import type { AccountUsage, UsageConfig } from "./types.ts";

export const SUBSCRIPTION_PROVIDERS = [
	"anthropic-subscription",
	"chatgpt-subscription",
	"cursor",
	"openai-codex",
	"opencode-go",
	"github-copilot",
	"google-gemini-cli",
	"google-antigravity",
	"kimi-coding",
	"zai-coding-plan",
	"minimax-coding-plan",
] as const;

export interface AnalyticsData {
	hourly: Record<string, Record<string, PerfAggregate>>;
	projects: Record<string, Record<string, PerfAggregate>>;
	models: Record<string, Record<string, PerfAggregate>>;
	sessions: Record<string, SessionSummary>;
}

export interface Insights {
	today: PerfSummary;
	week: PerfSummary;
	month: PerfSummary;
	byModel: Array<{ bucket: string; summary: PerfSummary }>;
	byProject: Array<{ project: string; summary: PerfSummary }>;
	sessions: Array<{ sessionId: string; title?: string; project: string; last: number; summary: PerfSummary }>;
	hourly: Array<{ hour: string; requests: number; errors: number; output: number; cost: number }>;
	blocks: UsageBlock[];
	external: ExternalSummary[];
}

function sumDays(models: AnalyticsData["models"], fromDay: string): { total: PerfAggregate; byModel: Record<string, PerfAggregate> } {
	let total = emptyPerf();
	const byModel: Record<string, PerfAggregate> = {};
	for (const [day, buckets] of Object.entries(models)) {
		if (day < fromDay) continue;
		for (const [bucket, perf] of Object.entries(buckets)) {
			total = addPerf(total, perf);
			byModel[bucket] = addPerf(byModel[bucket] ?? emptyPerf(), perf);
		}
	}
	return { total, byModel };
}

export function buildInsights(data: AnalyticsData, externalDays: Parameters<typeof summarizeExternal>[0], now: number): Insights {
	const today = sumDays(data.models, dayKey(now));
	const week = sumDays(data.models, dayKey(now - 6 * 86_400_000));
	const month = sumDays(data.models, dayKey(now - 29 * 86_400_000));
	const monthStart = dayKey(now - 29 * 86_400_000);
	const byProject = Object.entries(data.projects)
		.map(([project, days]) => {
			let total = emptyPerf();
			for (const [day, perf] of Object.entries(days)) if (day >= monthStart) total = addPerf(total, perf);
			return { project, summary: summarizePerf(total) };
		})
		.filter((row) => row.summary.requests > 0)
		.sort((a, b) => b.summary.cost - a.summary.cost)
		.slice(0, 8);
	const sessions = Object.values(data.sessions)
		.sort((a, b) => b.last - a.last)
		.slice(0, 8)
		.map((s) => ({ sessionId: s.sessionId, ...(s.title ? { title: s.title } : {}), project: s.project, last: s.last, summary: summarizePerf(s.perf) }));
	const hourly: Insights["hourly"] = [];
	for (let i = 47; i >= 0; i--) {
		const key = hourKey(now - i * 3_600_000);
		const perf = Object.values(data.hourly[key] ?? {}).reduce(addPerf, emptyPerf());
		hourly.push({ hour: key, requests: perf.requests, errors: perf.errors, output: perf.output, cost: perf.cost });
	}
	return {
		today: summarizePerf(today.total, today.byModel),
		week: summarizePerf(week.total, week.byModel),
		month: summarizePerf(month.total, month.byModel),
		byModel: Object.entries(month.byModel)
			.map(([bucket, perf]) => ({ bucket, summary: summarizePerf(perf, { [bucket]: perf }) }))
			.sort((a, b) => b.summary.cost - a.summary.cost)
			.slice(0, 6),
		byProject,
		sessions,
		hourly,
		blocks: usageBlocks(data.hourly, now, SUBSCRIPTION_PROVIDERS).slice(0, 6),
		external: summarizeExternal(externalDays, now),
	};
}

export interface ApiSpend {
	today: number;
	month: number;
	byProvider: Record<string, { today: number; month: number }>;
}

export function isApiProvider(provider: string): boolean {
	return !(SUBSCRIPTION_PROVIDERS as readonly string[]).includes(provider);
}

/** Money actually charged through API-billed providers, from OmO's own per-message cost records. */
export function apiSpend(models: AnalyticsData["models"], now: number): ApiSpend {
	const today = dayKey(now);
	const monthStart = dayKey(now.valueOf() - 29 * 86_400_000);
	const spend: ApiSpend = { today: 0, month: 0, byProvider: {} };
	for (const [day, buckets] of Object.entries(models)) {
		if (day < monthStart) continue;
		for (const [bucket, perf] of Object.entries(buckets)) {
			const provider = bucket.split("/")[0] ?? bucket;
			if (!isApiProvider(provider)) continue;
			const entry = (spend.byProvider[provider] ??= { today: 0, month: 0 });
			entry.month += perf.cost;
			spend.month += perf.cost;
			if (day === today) {
				entry.today += perf.cost;
				spend.today += perf.cost;
			}
		}
	}
	return spend;
}

export interface SpendCap {
	dailyUsd?: number;
	monthlyUsd?: number;
}

function usd(amount: number): string {
	return amount === 0 || amount >= 0.01 ? amount.toFixed(2) : String(Number(amount.toPrecision(2)));
}

export function capBreach(cap: SpendCap | undefined, spend: ApiSpend): string | undefined {
	if (cap?.dailyUsd !== undefined && spend.today >= cap.dailyUsd) return `API spend today $${usd(spend.today)} reached the daily cap of $${usd(cap.dailyUsd)}`;
	if (cap?.monthlyUsd !== undefined && spend.month >= cap.monthlyUsd) return `API spend over 30 days $${usd(spend.month)} reached the cap of $${usd(cap.monthlyUsd)}`;
	return undefined;
}

export type ReadingProvenance = "official" | "stale" | "unavailable";

/** Quota numbers come straight from the provider; they turn stale when the latest refresh failed or the reading is older than two poll intervals. */
export function readingProvenance(account: AccountUsage, now: number, pollSeconds: number): ReadingProvenance {
	if (account.error && account.windows.length === 0) return "unavailable";
	if (account.refreshError || now - account.fetchedAt > pollSeconds * 2_000) return "stale";
	return "official";
}

export const SNAPSHOT_SCHEMA = "omo-mods.usage/v1";

export const EXIT = { ok: 0, staleData: 3, allExhausted: 4, spendCapReached: 5 } as const;

export interface PublicSnapshot {
	schema: typeof SNAPSHOT_SCHEMA;
	generatedAt: string;
	status: keyof typeof EXIT;
	exitCode: number;
	accounts: Array<{
		provider: string;
		account: string;
		label: string;
		tier: string;
		provenance: ReadingProvenance;
		fetchedAt: string;
		resetCredits?: number;
		resetCreditsApplicable?: number;
		resetGrants?: AccountUsage["resetGrants"];
		windows: Array<{ id: string; label: string; usedPercent: number; resetsAt?: string; provenance: ReadingProvenance }>;
		forecast?: { note: string; provenance: "estimate" };
	}>;
	spend: ApiSpend & { cap: SpendCap; capReached?: string; provenance: "official" };
	performance?: { month: PerfSummary; today: PerfSummary };
}

export function publicSnapshot(input: {
	accounts: ReadonlyArray<AccountUsage & { forecastNote?: string }>;
	config: UsageConfig;
	spend: ApiSpend;
	insights?: Insights;
	now: number;
}): PublicSnapshot {
	const accounts = input.accounts
		.filter((a) => a.source === "subscription")
		.map((a) => {
			const provenance = readingProvenance(a, input.now, input.config.pollSeconds);
			return {
				provider: a.provider,
				account: a.account,
				label: a.label,
				tier: a.tier,
				provenance,
				fetchedAt: new Date(a.fetchedAt).toISOString(),
				...(a.resetCredits === undefined ? {} : { resetCredits: a.resetCredits }),
				...(a.resetCreditsApplicable === undefined ? {} : { resetCreditsApplicable: a.resetCreditsApplicable }),
				...(a.resetGrants ? { resetGrants: a.resetGrants } : {}),
				windows: a.windows.map((w) => ({ id: w.id, label: w.label, usedPercent: w.usedPercent, ...(w.resetsAt ? { resetsAt: new Date(w.resetsAt).toISOString() } : {}), provenance })),
				...(a.forecastNote ? { forecast: { note: a.forecastNote, provenance: "estimate" as const } } : {}),
			};
		});
	const capReached = capBreach(input.config.spendCap, input.spend);
	const status: keyof typeof EXIT = capReached
		? "spendCapReached"
		: accounts.length > 0 && accounts.every((a) => a.tier === "exhausted")
			? "allExhausted"
			: accounts.some((a) => a.provenance !== "official")
				? "staleData"
				: "ok";
	return {
		schema: SNAPSHOT_SCHEMA,
		generatedAt: new Date(input.now).toISOString(),
		status,
		exitCode: EXIT[status],
		accounts,
		spend: { ...input.spend, cap: input.config.spendCap ?? {}, ...(capReached ? { capReached } : {}), provenance: "official" },
		...(input.insights ? { performance: { month: input.insights.month, today: input.insights.today } } : {}),
	};
}
