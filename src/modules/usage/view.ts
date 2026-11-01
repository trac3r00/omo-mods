import { effectivePriority, forecastAccount, type AccountForecast } from "./forecast.ts";
import { type AnalyticsData, type ApiSpend, apiSpend, buildInsights, capBreach, type Insights, type ReadingProvenance, readingProvenance } from "./insights.ts";
import { cacheHitRate, summarize, type LedgerSummary } from "./ledger.ts";
import { headroomPercent } from "./policy.ts";
import { ANTHROPIC_PROVIDER, CODEX_PROVIDER } from "./pool.ts";
import { type ProviderStatus, StatusCache } from "./providers/status.ts";
import type { SessionIdentity, UsageEvent, UsageStore } from "./store.ts";
import type { AccountUsage, ModelInfo, SteeringReport, UsageConfig } from "./types.ts";
import { CURSOR_PROVIDER } from "./providers/cursor.ts";
import { OPENGATEWAY_BILLING_URL } from "./providers/opengateway.ts";
import { readOmoVersionInfo, type OmoVersionInfo } from "../../shared/version.ts";
import type { RepairStatus } from "../repair/engine.ts";

export { OPENGATEWAY_BILLING_URL } from "./providers/opengateway.ts";

export interface AccountView extends AccountUsage {
	active: boolean;
	headroom?: number;
	blockedUntil?: number;
	blockReason?: string;
	blockedByUs: boolean;
	priorityRank: number;
	forecast?: AccountForecast;
	forecastNote?: string;
	provenance: ReadingProvenance;
}

export interface ProviderView {
	id: string;
	title: string;
	/** Last selected account observed for this session, when the native lane exposes one. */
	lastUsed?: string;
	/** Provider-wide native pin (or the last routing report outside a live OmO session). */
	pin?: string;
	pinObserved?: boolean;
	manualPin?: string;
	pinReason?: string;
	needPercent?: number;
	notes: string[];
	accounts: AccountView[];
}

export interface ApiAccount extends AccountUsage {
	localSpend?: { today: number; month: number; dailyCap?: number; monthlyCap?: number; shared?: boolean };
}

export interface ApiGroup {
	provider: string;
	title: string;
	accounts: ApiAccount[];
}

export interface DashboardState {
	generatedAt: number;
	updatedAt: number;
	config: UsageConfig;
	pollSeconds: number;
	version: OmoVersionInfo;
	steeringAvailable: boolean;
	repairState?: RepairStatus["state"];
	providers: ProviderView[];
	api: ApiAccount[];
	apiGroups?: ApiGroup[];
	tokens: LedgerSummary & { cacheHit: { today?: number; week?: number; month?: number } };
	models: { total: number; available: number; recent: ModelInfo[]; byProvider: Array<{ provider: string; available: number; total: number }> };
	fallbackChains: Record<string, string[]>;
	events: UsageEvent[];
	insights?: Insights;
	spend: ApiSpend & { cap: UsageConfig["spendCap"]; capReached?: string };
	providerStatus: ProviderStatus[];
}

const TITLES: Record<string, string> = {
	[CODEX_PROVIDER]: "ChatGPT / Codex",
	[ANTHROPIC_PROVIDER]: "Claude",
	[CURSOR_PROVIDER]: "Cursor",
	"opencode-go": "OpenCode Go",
};

const SHORT: Record<string, string> = { [CODEX_PROVIDER]: "codex", [ANTHROPIC_PROVIDER]: "claude", [CURSOR_PROVIDER]: "cursor", "opencode-go": "go" };

export function groupApiAccounts(api: readonly ApiAccount[]): ApiGroup[] {
	const groups = new Map<string, ApiGroup>();
	let otherIndex = 0;
	for (const account of api) {
		const key = account.provider === "anthropic" ? "anthropic" : `other\u0000${otherIndex++}`;
		const group = groups.get(key) ?? {
			provider: account.provider,
			title: account.provider === "anthropic" ? "Anthropic API" : account.label,
			accounts: [],
		};
		group.accounts.push(account);
		groups.set(key, group);
	}
	return [...groups.values()];
}

export function buildDashboard(input: {
	store: UsageStore;
	ledgerDays: Parameters<typeof summarize>[0];
	steeringAvailable: boolean;
	repairState?: RepairStatus["state"];
	fallbackChains?: Record<string, string[]>;
	analytics?: AnalyticsData;
	agentDir?: string;
	externalDays?: Parameters<typeof buildInsights>[1];
	identity?: Readonly<SessionIdentity["providers"]>;
	now: number;
}): DashboardState {
	const { store, now } = input;
	const config = store.config();
	const snapshot = store.snapshot();
	const owned = store.owned();
	const reports = new Map<string, SteeringReport>(snapshot.steering.map((r) => [r.provider, r]));
	const history = store.history(now - 6 * 3_600_000);
	const providers: ProviderView[] = [];
	const otherSubscriptions = [...new Set(snapshot.accounts.filter((a) => a.source === "subscription" && a.provider !== CODEX_PROVIDER && a.provider !== ANTHROPIC_PROVIDER).map((a) => a.provider))];
	for (const id of [CODEX_PROVIDER, ANTHROPIC_PROVIDER, ...otherSubscriptions]) {
		const identity = input.identity?.[id];
		const cached = snapshot.accounts.filter((a) => a.provider === id);
		const accounts = identity?.accounts?.map<AccountUsage>((member) => {
			const reading = cached.find((a) => a.account === member.name);
			return reading ? { ...reading, ...(member.label ? { label: member.label } : {}) } : {
				provider: id, account: member.name, label: member.label ?? member.name,
				source: "subscription", windows: [], subLimits: [], models: [], tier: "unknown", fetchedAt: 0,
			};
		}) ?? cached;
		if (accounts.length === 0) continue;
		const report = reports.get(id);
		const pin = identity === undefined ? report?.pin : identity.pin;
		const priority = effectivePriority(config.accountPriority[id] ?? [], accounts, config.autopilot);
		const rank = (name: string): number => {
			const index = priority.indexOf(name);
			return index === -1 ? priority.length + accounts.findIndex((a) => a.account === name) : index;
		};
		const views = accounts
			.map((account): AccountView => {
				const ours = owned.find((b) => b.provider === id && b.name === account.account && b.blockedUntil > now);
				const headroom = headroomPercent(account);
				const forecast = account.error ? undefined : forecastAccount(account, history, now);
				const note = forecastNote(forecast, now);
				const subLimits = id === CURSOR_PROVIDER ? account.subLimits.filter((window) => window.id !== "auto") : account.subLimits;
				return {
					...account,
					subLimits,
					...(forecast ? { forecast } : {}),
					...(note ? { forecastNote: note } : {}),
					active: identity?.lastUsed === account.account,
					...(headroom === undefined ? {} : { headroom }),
					...(ours ? { blockedUntil: ours.blockedUntil, blockReason: ours.reason } : {}),
					blockedByUs: ours !== undefined,
					priorityRank: rank(account.account),
					provenance: readingProvenance(account, now, config.pollSeconds),
				};
			})
			.sort((a, b) => a.priorityRank - b.priorityRank);
		providers.push({
			id,
			title: TITLES[id] ?? id,
			...(identity?.lastUsed === undefined ? {} : { lastUsed: identity.lastUsed }),
			...(pin === undefined ? {} : { pin }),
			pinObserved: identity !== undefined,
			...(report?.manualPin === undefined ? {} : { manualPin: report.manualPin }),
			...(report?.pinReason === undefined ? {} : { pinReason: report.pinReason }),
			...(report?.needPercent === undefined ? {} : { needPercent: report.needPercent }),
			notes: report?.notes ?? [],
			accounts: views,
		});
	}
	const summary = summarize(input.ledgerDays, now);
	const models = Object.values(store.models());
	const byProvider = new Map<string, { available: number; total: number }>();
	for (const model of models) {
		const entry = byProvider.get(model.provider) ?? { available: 0, total: 0 };
		entry.total++;
		if (model.available) entry.available++;
		byProvider.set(model.provider, entry);
	}
	const weekAgo = now - 7 * 86_400_000;
	const firstSeenFloor = Math.min(...models.map((m) => m.firstSeen));
	const spend = spendState(input.analytics, config, now);
	const localSpend = (provider: string): { today: number; month: number; dailyCap?: number; monthlyCap?: number; shared?: boolean } => {
		const byProvider = spend.byProvider[provider] ?? { today: 0, month: 0 };
		return {
			today: byProvider.today,
			month: byProvider.month,
			...(config.spendCap.dailyUsd === undefined ? {} : { dailyCap: config.spendCap.dailyUsd }),
			...(config.spendCap.monthlyUsd === undefined ? {} : { monthlyCap: config.spendCap.monthlyUsd }),
		};
	};
	const apiAccounts = snapshot.accounts.filter((a) => a.source === "api");
	const apiCounts = new Map<string, number>();
	for (const account of apiAccounts) apiCounts.set(account.provider, (apiCounts.get(account.provider) ?? 0) + 1);
	const api: ApiAccount[] = apiAccounts.map((account) => ({
		...account,
		localSpend: {
			...localSpend(account.provider),
			...((apiCounts.get(account.provider) ?? 0) > 1 ? { shared: true } : {}),
		},
	}));
	const seenApi = new Set(api.map((a) => a.provider));
	const capReached = (provider: string): boolean => {
		const reading = localSpend(provider);
		return (reading.dailyCap !== undefined && reading.today >= reading.dailyCap) || (reading.monthlyCap !== undefined && reading.month >= reading.monthlyCap);
	};
	const addLocalApiRow = (provider: string, label: string): void => {
		if (seenApi.has(provider)) return;
		const providerModels = models.filter((model) => model.available && model.provider === provider);
		if (providerModels.length === 0 && spend.byProvider[provider] === undefined) return;
		const reading = localSpend(provider);
		api.push({
			provider,
			account: "default",
			label,
			source: "api",
			windows: [],
			subLimits: [],
			models: [],
			tier: capReached(provider) ? "exhausted" : "included",
			fetchedAt: now,
			localSpend: reading,
			...(reading.month === 0 ? {} : { spend: { monthly: reading.month, currency: "USD" } }),
		});
		seenApi.add(provider);
	};
	addLocalApiRow("anthropic", "Anthropic API");
	// OpenGateway keeps its actionable login row when no reading exists; local spend is still real.
	if (!seenApi.has("opengateway") && models.some((model) => model.available && model.provider === "opengateway")) {
		api.push({
			provider: "opengateway",
			account: "default",
			label: "OpenGateway",
			source: "api",
			windows: [],
			subLimits: [],
			models: [],
			tier: "unknown",
			fetchedAt: now,
			localSpend: localSpend("opengateway"),
			error: `Monitor login: /usage opengateway login · ${OPENGATEWAY_BILLING_URL}`,
		});
	}
	return {
		generatedAt: now,
		updatedAt: snapshot.updatedAt,
		config,
		pollSeconds: config.pollSeconds,
		version: readOmoVersionInfo(now),
		steeringAvailable: input.steeringAvailable,
		...(input.repairState === undefined ? {} : { repairState: input.repairState }),
		providers,
		api,
		apiGroups: groupApiAccounts(api),
		tokens: {
			...summary,
			cacheHit: {
				...optional("today", cacheHitRate(summary.today)),
				...optional("week", cacheHitRate(summary.week)),
				...optional("month", cacheHitRate(summary.month)),
			},
		},
		models: {
			total: models.length,
			available: models.filter((m) => m.available).length,
			recent: models
				.filter((m) => m.firstSeen >= weekAgo && m.firstSeen > firstSeenFloor)
				.sort((a, b) => b.firstSeen - a.firstSeen)
				.slice(0, 12),
			byProvider: [...byProvider.entries()]
				.map(([provider, counts]) => ({ provider, ...counts }))
				.sort((a, b) => b.available - a.available),
		},
		fallbackChains: input.fallbackChains ?? {},
		events: store.events(30).reverse(),
		...(input.analytics ? { insights: buildInsights(input.analytics, input.externalDays ?? {}, now) } : {}),
		spend,
		providerStatus: Object.values(new StatusCache(store.path("status.json")).all()).filter((s): s is ProviderStatus => !!s),
	};
}

function spendState(analytics: AnalyticsData | undefined, config: UsageConfig, now: number): DashboardState["spend"] {
	const spend = analytics ? apiSpend(analytics.models, now) : { today: 0, month: 0, byProvider: {} };
	const capReached = capBreach(config.spendCap, spend);
	return { ...spend, cap: config.spendCap ?? {}, ...(capReached ? { capReached } : {}) };
}

function optional<K extends string>(key: K, value: number | undefined): Partial<Record<K, number>> {
	return value === undefined ? {} : ({ [key]: value } as Record<K, number>);
}

export function clock(at: number, now: number): string {
	const time = new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	return new Date(at).toDateString() === new Date(now).toDateString() ? time : `${new Date(at).toLocaleDateString([], { weekday: "short" })} ${time}`;
}

export function forecastNote(forecast: AccountForecast | undefined, now: number): string | undefined {
	if (!forecast) return undefined;
	if (forecast.runsOutAt !== undefined) {
		const reset = forecast.resetsAt === undefined ? "" : `, resets ${clock(forecast.resetsAt, now)}`;
		return `at this pace ${forecast.windowLabel} runs out ~${clock(forecast.runsOutAt, now)}${reset}`;
	}
	if (forecast.unusedAtReset !== undefined && forecast.resetsAt !== undefined) {
		return `~${forecast.unusedAtReset}% of ${forecast.windowLabel} will reset unused at ${clock(forecast.resetsAt, now)}`;
	}
	return undefined;
}

export function quotaLines(state: DashboardState): string[] {
	return state.providers.flatMap((provider) => {
		const active = provider.accounts.find((a) => a.active);
		if (!active) return [`${provider.title}: last used unknown · native pin ${provider.pin ?? "none"}`];
		const usable = provider.accounts.filter((a) => a.tier === "included").length;
		const left = active.headroom === undefined ? "?" : `${Math.round(active.headroom)}% left`;
		return [`${provider.title}: ${active.label} ${left} · ${usable}/${provider.accounts.length} usable${active.forecastNote ? ` · ${active.forecastNote}` : ""}`];
	});
}

export function statusLine(state: DashboardState): string | undefined {
	const parts = state.providers.map((provider) => {
		const short = SHORT[provider.id] ?? provider.id;
		const active = provider.accounts.find((a) => a.active);
		if (!active) return provider.pin ? `${short} last ? · ${provider.pinObserved ? "pin" : "reported pin"} ${provider.pin}` : `${short} last ?`;
		const usable = provider.accounts.filter((a) => a.tier === "included").length;
		const left = active.headroom === undefined ? "?" : `${Math.round(active.headroom)}%`;
		const tail = provider.accounts.length > 1 ? ` ${usable}/${provider.accounts.length}` : "";
		const runsOut = active.forecast?.runsOutAt;
		const pace = runsOut !== undefined && runsOut - state.generatedAt < 12 * 3_600_000 ? ` → out ~${clock(runsOut, state.generatedAt)}` : "";
		return `${short} last ${active.label} ${left}${tail}${pace}${provider.pin && provider.pin !== active.account ? ` · pin ${provider.pin}` : ""}`;
	});
	const text = parts.filter(Boolean).join(" · ");
	return text ? `⛁ ${text}` : undefined;
}

