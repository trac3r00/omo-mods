import { describe, expect, test } from "bun:test";
import { emptyView } from "../src/modules/dashboard/log.ts";
import { pooledWindows, quotaColumnLines, quotaLines, quotaSummaryLines, renderClock, type QuotaApi } from "../src/modules/dashboard/render.ts";
import { emptyAggregate } from "../src/modules/usage/ledger.ts";
import { DEFAULT_CONFIG } from "../src/modules/usage/types.ts";
import { renderDashboard } from "../src/modules/usage/render.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";
import type { DashboardState, ProviderView } from "../src/modules/usage/view.ts";

const NOW = Date.parse("2026-10-25T03:00:00Z");
const strip = (lines: string[]): string => lines.join("\n").replace(/\x1b\[[0-9;]*m/g, "");

function account(label: string, usedPercent: number, options: { plan?: string; tier?: AccountUsage["tier"]; extra?: boolean; credits?: boolean; resetCredits?: number; resetCreditsApplicable?: number } = {}): ProviderView["accounts"][number] {
	return {
		provider: "anthropic-subscription",
		account: label,
		label,
		source: "subscription",
		...(options.plan ? { plan: options.plan } : {}),
		windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent, resetsAt: NOW + 3_600_000 }],
		subLimits: [],
		models: [],
		tier: options.tier ?? (usedPercent >= 100 ? "exhausted" : "included"),
		fetchedAt: NOW - 12_000,
		...(options.credits ? { credits: { kind: "extra-usage" as const, enabled: true, usable: options.extra ?? false, balance: options.extra ? 10 : 0, limit: 50, used: options.extra ? 40 : 50, currency: "USD" } } : {}),
		...(options.resetCredits === undefined ? {} : { resetCredits: options.resetCredits }),
		...(options.resetCreditsApplicable === undefined ? {} : { resetCreditsApplicable: options.resetCreditsApplicable }),
		active: true,
		blockedByUs: false,
		priorityRank: 0,
		provenance: "official",
	};
}

function provider(accounts: ProviderView["accounts"]): ProviderView {
	return { id: "anthropic-subscription", title: "Claude", lastUsed: accounts[0]?.account, pinObserved: false, notes: [], accounts };
}

const PLAIN = { fg: (_color: string, text: string) => text, bold: (text: string) => text };

describe("quota precision and exhaustion", () => {
	test("Claude Max plans are weighted by their documented 5x and 20x capacity", () => {
		const pools = pooledWindows([account("a", 100, { plan: "max 5x" }), account("b", 12, { plan: "max 20x" }), account("c", 44, { plan: "max 20x" })]);
		expect(pools[0]).toMatchObject({ kind: "weekly", usedPercent: 36, accounts: 3 });
	});

	test("the quota header names the reading age and the poll interval", () => {
		const text = strip(quotaColumnLines({ view: emptyView(), quota: { providers: [provider([account("default", 40)])], api: [], pollSeconds: 300 }, ended: false, now: NOW }, 100, 20));
		expect(text).toContain("refreshed 12s ago");
		expect(text).toContain("every 5m");
	});

	test("a 100% subscription states its reset, extra usage, and reset credit", () => {
		const exhausted = account("default", 100, { tier: "paid", credits: true, extra: true, resetCredits: 1 });
		const text = strip(quotaLines({ providers: [provider([exhausted])], api: [] }, 110, NOW));
		expect(text).toContain("reached · resets 1h 0m · using extra usage · 1 reset credit");
		const summary = strip(quotaSummaryLines({ providers: [provider([exhausted])], api: [] }, 110, NOW));
		expect(summary).toContain("using extra");
	});

	test("Cursor's plan percentage and scoped API percentage are both visible", () => {
		const cursor = {
			provider: "cursor", account: "default", label: "Cursor", source: "subscription" as const, plan: "Ultra",
			windows: [{ id: "plan", label: "Plan (month)", kind: "monthly" as const, usedPercent: 0.375, resetsAt: NOW + 30 * 86_400_000 }],
			subLimits: [{ id: "api", label: "API", kind: "other" as const, scope: "api", usedPercent: 11.5 }],
			models: [], tier: "included" as const, fetchedAt: NOW, active: true, blockedByUs: false, priorityRank: 0, provenance: "official" as const,
		};
		const text = strip(quotaLines({ providers: [{ id: "cursor", title: "Cursor", lastUsed: "default", notes: [], accounts: [cursor] }], api: [] }, 120, NOW));
		expect(text).toContain("Ultra");
		expect(text).toContain("0.4%");
		expect(text).toContain("api");
		expect(text).toContain("11.5%");
	});

	test("a 100% subscription shows applicable/available reset credits", () => {
		const exhausted = account("default", 100, { tier: "paid", credits: true, extra: true, resetCredits: 3, resetCreditsApplicable: 1 });
		const quota = strip(quotaLines({ providers: [provider([exhausted])], api: [] }, 110, NOW));
		expect(quota).toContain("1/3 reset credits applicable");
		const state = {
			generatedAt: NOW, updatedAt: NOW, config: DEFAULT_CONFIG, pollSeconds: 300,
			version: { current: "5.1.45" }, steeringAvailable: true,
			providers: [provider([exhausted])], api: [], tokens: { today: emptyAggregate(), week: emptyAggregate(), month: emptyAggregate(), all: emptyAggregate(), byModel: [], daily: [], cacheHit: {} },
			models: { total: 0, available: 0, recent: [], byProvider: [] }, fallbackChains: {}, events: [],
			spend: { today: 0, month: 0, byProvider: {}, cap: {} }, providerStatus: [],
		} as unknown as DashboardState;
		const dashboard = strip(renderDashboard(state, 160, PLAIN, { keyHints: false, steeringNote: false }));
		expect(dashboard).toContain("1/3 reset credits applicable");
	});

	test("a non-spendable extra-usage pool is named, not hidden", () => {
		const exhausted = account("default", 100, { tier: "exhausted", credits: true, extra: false });
		const text = strip(quotaLines({ providers: [provider([exhausted])], api: [] }, 110, NOW));
		expect(text).toContain("extra usage not spendable");
	});

	test("Anthropic API spend uses the shared cap explicitly and never invents a balance", () => {
		const api: QuotaApi = {
			provider: "anthropic", account: "default", label: "Anthropic API", source: "api", windows: [], subLimits: [], models: [], tier: "included", fetchedAt: NOW - 12_000,
			localSpend: { today: 0.2, month: 4, monthlyCap: 200 },
		};
		const text = strip(quotaLines({ providers: [], api: [api] }, 120, NOW));
		expect(text).toContain("$4.00 / 30d");
		expect(text).toContain("of $200.00 shared cap");
		expect(text).toContain("2.0%");
	});

	test("multi-account API spend is grouped under one provider and keeps the Console cap visible", () => {
		const row = (account: string): QuotaApi => ({
			provider: "anthropic", account, label: `Anthropic API · ${account}`, source: "api", windows: [], subLimits: [], models: [], tier: "unknown", fetchedAt: NOW,
			error: "Per-key usage requires an Anthropic Admin API key; showing shared local spend",
			localSpend: { today: 0.2, month: 4, monthlyCap: 200, shared: true },
		});
		const login = {
			...row("login-2"),
			tier: "included" as const,
			console: {
				available: 200, cap: 200, spent: 0, percentUsed: 0, currency: "USD", organization: "Example Org",
				fetchedAt: NOW - 60_000, source: "anthropic-console" as const,
			},
		};
		const api = [row("default"), login];
		const text = strip(quotaLines({ providers: [], api }, 120, NOW));
		expect(text).toContain("Anthropic API");
		expect(text).toContain("default");
		expect(text).toContain("login-2");
		expect(text).toContain("$200 available");
		expect(text).toContain("$200 cap");
		expect(text).toContain("0.0% used");
		expect(text).toContain("shared");
		expect(text).toContain("Per-key usage");
		const summary = strip(quotaSummaryLines({ providers: [], api }, 120, NOW));
		expect(summary).toContain("Anthropic API");
		expect(summary).toContain("$200 avail");
		expect(summary).toContain("$200 cap");
	});

	test("OpenGateway login still shows recorded spend, and a real balance is not hidden by local spend", () => {
		const gateway: QuotaApi = {
			provider: "opengateway", account: "default", label: "OpenGateway", source: "api", windows: [], subLimits: [], models: [], tier: "unknown", fetchedAt: NOW,
			error: "Monitor login: /usage opengateway login · https://opengateway.ai/billing",
			localSpend: { today: 0.1, month: 3.5 },
		};
		const funded: QuotaApi = {
			provider: "openrouter", account: "default", label: "OpenRouter", source: "api", windows: [], subLimits: [], models: [], tier: "included", fetchedAt: NOW,
			credits: { kind: "api-balance", enabled: true, usable: true, balance: 16.69, used: 263.31, limit: 280, currency: "USD" },
			localSpend: { today: 0, month: 1 },
		};
		const text = strip(quotaLines({ providers: [], api: [gateway, funded] }, 120, NOW));
		expect(text).toContain("Monitor login");
		expect(text).toContain("$3.50 / 30d");
		expect(text).toContain("$16.69 left");
	});

	test("the clock and usage dashboard name the installed version and the next available release", () => {
		expect(strip(renderClock({ now: NOW, omoVersion: "5.1.45", omoUpdateVersion: "5.1.46" }, 100, 8))).toContain("OmO 5.1.45 (available 5.1.46)");
		const state = {
			generatedAt: NOW, updatedAt: NOW, config: DEFAULT_CONFIG, pollSeconds: 300,
			version: { current: "5.1.45", available: "5.1.46" }, steeringAvailable: true,
			providers: [], api: [], tokens: { today: emptyAggregate(), week: emptyAggregate(), month: emptyAggregate(), all: emptyAggregate(), byModel: [], daily: [], cacheHit: {} },
			models: { total: 0, available: 0, recent: [], byProvider: [] }, fallbackChains: {}, events: [],
			spend: { today: 0, month: 0, byProvider: {}, cap: {} }, providerStatus: [],
		} as unknown as DashboardState;
		const text = strip(renderDashboard(state, 160, PLAIN, { keyHints: false, steeringNote: false }));
		expect(text).toContain("OmO 5.1.45 (available 5.1.46)");
		expect(text).toContain("poll 5m");
	});
});
