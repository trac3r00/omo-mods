import { afterEach, expect, test } from "bun:test";
import { parseAnthropicResetGrants, parseAnthropicUsage } from "../src/modules/usage/providers/anthropic.ts";
import { parseWhamUsage, whamHeaders, windowKindForSeconds } from "../src/modules/usage/providers/codex.ts";
import { parseCursorUsage, readCursorUsage } from "../src/modules/usage/providers/cursor.ts";
import { parseOpenAiCosts, readOpenAiUsage } from "../src/modules/usage/providers/openai.ts";
import { parseOpenCodeGo, parseOpenRouter, parseVercelCredits } from "../src/modules/usage/providers/api-credits.ts";
import { parseOpenGatewayBilling } from "../src/modules/usage/providers/opengateway.ts";

const NOW = Date.UTC(2026, 9, 25, 3);
const RESET = { id: "weekly", label: "Free reset", resets_left: 1, resets_total: 2, usable_now: true, paused: false, clears: ["seven_day"], ends_at: "2026-12-01T04:59:00Z" };

test("Claude reset grants retain availability, pause reasons and expiration without claiming", () => {
	expect(parseAnthropicResetGrants({ cedar_ember: { grants: [RESET, { ...RESET, id: "paused", paused: true }] } })).toEqual([
		{ id: "weekly", label: "Free reset", left: 1, total: 2, usableNow: true, clears: ["seven_day"], endsAt: Date.parse(RESET.ends_at) },
		{ id: "paused", label: "Free reset", left: 1, total: 2, usableNow: false, clears: ["seven_day"], endsAt: Date.parse(RESET.ends_at), unavailableReason: "paused" },
	]);
});

test.each([{ id: 1 }, { resets_left: "1" }, { resets_left: Number.NaN }, { resets_total: 0 }])("Claude ignores malformed grant blocks: %j", (invalid) => {
	expect(parseAnthropicResetGrants({ cedar_ember: { grants: [RESET, { ...RESET, ...invalid }] } })).toBeUndefined();
});
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
function http(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): void {
	globalThis.fetch = Object.assign(
		(input: Parameters<typeof fetch>[0], init?: RequestInit) => Promise.resolve(handler(String(input), init)),
		{ preconnect: originalFetch.preconnect },
	);
}

test("Anthropic normalized limits retain scope, reset units and minor-unit extra usage", () => {
	const reading = parseAnthropicUsage({
		limits: [
			{ kind: "session", group: "session", percent: 20, resets_at: "2026-10-25T04:00:00Z" },
			{ kind: "weekly_all", group: "weekly", percent: 100 },
			{ kind: "weekly_scoped", group: "weekly", percent: 70, scope: { model: { display_name: "Fable" } } },
		],
		spend: { enabled: true, used: { amount_minor: 1250, currency: "USD", exponent: 2 }, limit: { amount_minor: 5000 }, balance: { amount_minor: 3750 }, percent: 25 },
	}, "login-2", "person@example.com", NOW);
	expect(reading).toMatchObject({ account: "login-2", label: "login-2", tier: "paid", credits: { used: 12.5, limit: 50, balance: 37.5, usable: true, currency: "USD" } });
	expect(reading.windows.map(({ id, kind, usedPercent }) => [id, kind, usedPercent])).toEqual([
		["session", "5h", 20], ["weekly_all", "weekly", 100], ["extra_usage", "monthly", 25],
	]);
	expect(reading.windows[0]?.resetsAt).toBe(NOW + 3_600_000);
	expect(reading.subLimits[0]).toMatchObject({ id: "weekly_scoped:Fable", scope: "Fable", usedPercent: 70 });
});

test.each([
	[{ is_enabled: false }, "exhausted", false],
	[{ is_enabled: true, monthly_limit: 50, used_credits: 10, utilization: 20 }, "paid", true],
	[{ is_enabled: true, monthly_limit: 50, used_credits: 50, utilization: 100 }, "exhausted", false],
] as const)("Anthropic legacy quota uses spendability, not enabled alone: %j", (extra_usage, tier, usable) => {
	const reading = parseAnthropicUsage({ five_hour: { utilization: 100 }, seven_day: { utilization: 30 }, seven_day_opus: { utilization: 5 }, extra_usage }, "default", undefined, NOW);
	expect(reading.tier).toBe(tier);
	expect(reading.credits?.usable).toBe(usable);
	expect(reading.windows.slice(0, 2).map((w) => w.kind)).toEqual(["5h", "weekly"]);
	expect(reading.subLimits[0]?.id).toBe("seven_day_opus");
});

test("unreadable subscription payloads never become available quota", () => {
	for (const parse of [parseAnthropicUsage, parseWhamUsage]) {
		expect(parse("<html/>", "default", undefined, NOW)).toMatchObject({ tier: "unknown", windows: [], fetchedAt: NOW });
		expect(parse(null, "default", undefined, NOW).error).toBeDefined();
	}
});

test.each([false, true])("Codex keeps exhausted main windows separate from reserves and credits=%s", (funded) => {
	const reading = parseWhamUsage({
		rate_limit: { allowed: false, primary_window: { used_percent: 100, limit_window_seconds: 18000, reset_at: NOW / 1000 + 60 } },
		additional_rate_limits: [{ limit_name: "reserve", normal_model_slug: "gpt-6-luna", rate_limit: { primary_window: { used_percent: 0, limit_window_seconds: 604800 } } }],
		model_usage: { "gpt-6-astra": { available: false, available_at: "2026-10-26T03:00:00Z", credits_would_enable: true } },
		credits: { has_credits: funded, balance: funded ? "12.5" : "0" },
		rate_limit_reset_credits: { available_count: 3, applicable_available_count: 1 },
	}, "login-2", "person@example.com", NOW);
	expect(reading).toMatchObject({ tier: funded ? "paid" : "exhausted", label: "login-2", resetCredits: 3, resetCreditsApplicable: 1 });
	expect(reading.windows[0]).toMatchObject({ id: "primary", kind: "5h", usedPercent: 100, resetsAt: NOW + 60_000 });
	expect(reading.subLimits[0]).toMatchObject({ id: "reserve:primary", usedPercent: 0, kind: "weekly" });
	expect(reading.models[0]).toMatchObject({ model: "gpt-6-astra", available: false, availableAt: NOW + 86_400_000, creditsWouldEnable: true });
});

test("Codex requests the token workspace and classifies window lengths", () => {
	const jwt = `h.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "workspace-2" } })).toString("base64url")}.s`;
	expect(whamHeaders(jwt)["chatgpt-account-id"]).toBe("workspace-2");
	expect(whamHeaders("opaque")).toMatchObject({ Authorization: "Bearer opaque" });
	expect(whamHeaders("opaque")["chatgpt-account-id"]).toBeUndefined();
	expect([18000, 86400, 604800, 2592000, undefined].map(windowKindForSeconds)).toEqual(["5h", "daily", "weekly", "monthly", "other"]);
});

test.each([0, 4000])("Cursor converts cents and keeps scoped API usage with extra balance %s", (balance) => {
	const reading = parseCursorUsage({
		billingCycleStart: "2026-10-01T00:00:00Z", billingCycleEnd: "2026-11-01T00:00:00Z",
		planUsage: { totalSpend: 2000, limit: 2000, totalPercentUsed: 100, autoPercentUsed: 40, apiPercentUsed: 60 },
		spendLimitUsage: { pooledLimit: 5000, pooledUsed: 5000 - balance, pooledRemaining: balance },
	}, { planInfo: { tier: "ultra" } });
	expect(reading).toMatchObject({ tier: balance ? "paid" : "exhausted", plan: "Ultra", credits: { balance: balance / 100, limit: 50 }, spend: { monthly: 20 } });
	expect(reading.windows[0]).toMatchObject({ kind: "monthly", usedPercent: 100, windowSeconds: 31 * 86400, resetsAt: Date.UTC(2026, 10, 1) });
	expect(reading.subLimits.map((w) => [w.id, w.usedPercent])).toEqual([["api", 60]]);
});

test("Cursor derives weekly percentages and rejects missing measurements", () => {
	const reading = parseCursorUsage({ billingCycleStart: "2026-10-20", billingCycleEnd: "2026-10-27", planUsage: { totalSpend: 500, limit: 2000 } }, undefined);
	expect(reading.windows[0]).toMatchObject({ kind: "weekly", usedPercent: 25 });
	for (const value of [undefined, {}, { planUsage: { totalPercentUsed: -1 } }]) expect(() => parseCursorUsage(value, undefined)).toThrow();
});

test("Cursor reader authenticates both Connect requests and tolerates unavailable plan metadata", async () => {
	const paths: string[] = [];
	http((url, init) => {
		paths.push(new URL(url).pathname);
		expect(init?.method).toBe("POST");
		expect(new Headers(init?.headers).get("authorization")).toBe("Bearer cursor-token");
		expect(new Headers(init?.headers).get("connect-protocol-version")).toBe("1");
		return url.endsWith("GetPlanInfo") ? new Response("", { status: 403 }) : Response.json({ planUsage: { totalPercentUsed: 12 } });
	});
	expect((await readCursorUsage("cursor-token")).windows[0]?.usedPercent).toBe(12);
	expect(paths).toHaveLength(2);
});

test("API credit parsers preserve balances, key limits and UTC cost buckets", () => {
	const router = parseOpenRouter({ data: { usage_daily: 1, usage_monthly: 20, limit_remaining: 0 } }, { data: { total_credits: 260, total_usage: 250.07 } });
	expect(router.credits?.balance).toBeCloseTo(9.93);
	expect(router.tier).toBe("exhausted");
	expect(router.spend).toMatchObject({ daily: 1, monthly: 20 });
	expect(parseVercelCredits({ balance: "0", total_used: "5" })).toMatchObject({ tier: "exhausted", credits: { balance: 0, used: 5 } });
	const start = Date.UTC(2026, 9, 25) / 1000;
	expect(parseOpenAiCosts({ data: [
		{ start_time: start - 86400, results: [{ amount: { value: 2, currency: "usd" } }] },
		{ start_time: start, results: [{ amount: { value: 3, currency: "usd" } }, { amount: { value: 99, currency: "eur" } }, { amount: { value: "bad", currency: "usd" } }] },
	] }, NOW)).toEqual({ daily: 3, monthly: 5 });
	expect(parseOpenCodeGo({ usage: { rolling: { percent: 17, resetInSec: 60 }, weekly: { percent: 100 } } }, NOW)).toMatchObject({ tier: "exhausted", windows: [expect.objectContaining({ kind: "5h", usedPercent: 17, resetsAt: NOW + 60_000 }), expect.objectContaining({ kind: "weekly" })] });
	expect(() => parseOpenCodeGo({}, NOW)).toThrow();
});

test.each([200, 401, 403])("OpenAI reader distinguishes auth failure from unavailable admin costs (%s)", async (status) => {
	const seen: string[] = [];
	http((url, init) => {
		seen.push(url);
		const models = url.endsWith("/models");
		expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${models ? "sk-project-fixture" : "sk-admin-fixture"}`);
		return new Response("{}", { status: models ? (status === 401 ? 401 : 200) : status });
	});
	if (status === 401) await expect(readOpenAiUsage("sk-project-fixture", undefined, "sk-admin-fixture")).rejects.toThrow();
	else {
		const result = await readOpenAiUsage("sk-project-fixture", undefined, "sk-admin-fixture");
		expect(seen).toHaveLength(2);
		expect(result.spend).toEqual(status === 200 ? { daily: 0, monthly: 0, currency: "USD" } : undefined);
		expect(Boolean(result.error)).toBe(status !== 200);
	}
});

test.each([["Current balance $1,234.56", 1234.56], ["Current balance$0.00", 0], ["Current balance -$0.04", -0.04], ["Current balance$-0.04", -0.04]] as const)("Billing reads only its labeled balance: %s", (balanceText, balance) => {
	expect(parseOpenGatewayBilling({ balanceText })).toMatchObject({ credits: { balance, usable: balance > 0 }, tier: balance > 0 ? "included" : "exhausted" });
});
test("Billing login and malformed markup never invent a zero balance", () => {
	for (const input of [{ loginRequired: true }, { balanceText: "$10 $30" }, { balanceText: "Current balance Loading..." }]) expect(() => parseOpenGatewayBilling(input)).toThrow();
});

test.each([
	[{ allowed: true, limit_reached: false }, "included"],
	[{ allowed: true, limit_reached: true }, "exhausted"],
	[{ allowed: false, limit_reached: false }, "exhausted"],
	[{}, "exhausted"],
])("a full Codex window with %j reads as %s", (verdict, tier) => {
	const reading = parseWhamUsage({ rate_limit: { ...verdict, primary_window: { used_percent: 100, limit_window_seconds: 18000 } } }, "one", undefined, NOW);
	expect(reading.tier).toBe(tier as typeof reading.tier);
});
