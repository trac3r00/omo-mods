import { describe, expect, test } from "bun:test";
import { parseAnthropicUsage } from "../src/modules/usage/providers/anthropic.ts";
import { parseOpenRouter, parseVercelCredits } from "../src/modules/usage/providers/api-credits.ts";
import { parseWhamUsage, whamHeaders, windowKindForSeconds } from "../src/modules/usage/providers/codex.ts";

const NOW = 1_790_145_000_000;

const whamExhaustedWithReserve = {
	user_id: "user-x",
	account_id: "acct-x",
	email: "someone@example.com",
	plan_type: "pro",
	rate_limit: {
		allowed: false,
		limit_reached: true,
		primary_window: { used_percent: 100, limit_window_seconds: 604800, reset_after_seconds: 265106, reset_at: 1790410550 },
		secondary_window: null,
	},
	code_review_rate_limit: null,
	additional_rate_limits: [
		{
			limit_name: "gpt-reserve",
			metered_feature: "base_model_inference",
			rate_limit: {
				allowed: true,
				limit_reached: false,
				primary_window: { used_percent: 0, limit_window_seconds: 604800, reset_at: 1790750244 },
				secondary_window: null,
			},
			normal_model_slug: "gpt-5.6-luna",
		},
	],
	model_usage: { "gpt-6-astra": { available: false, available_at: "2026-09-26T08:15:50.701011Z", credits_would_enable: true } },
	credits: { has_credits: false, unlimited: false, overage_limit_reached: false, balance: "0" },
	rate_limit_reset_credits: { available_count: 1, applicable_available_count: 1 },
};

describe("codex usage", () => {
	test("maps window lengths to kinds", () => {
		expect(windowKindForSeconds(18000)).toBe("5h");
		expect(windowKindForSeconds(604800)).toBe("weekly");
		expect(windowKindForSeconds(undefined)).toBe("other");
	});

	test("usage is requested for the login's own workspace", () => {
		const jwt = (claims: object): string => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
		expect(whamHeaders(jwt({ "https://api.openai.com/auth": { chatgpt_account_id: "ws-login-3" } }))["chatgpt-account-id"]).toBe("ws-login-3");
		expect(whamHeaders(jwt({}))["chatgpt-account-id"]).toBeUndefined();
		expect(whamHeaders("not-a-jwt").Authorization).toBe("Bearer not-a-jwt");
	});

	test("exhausted main limit without credits is exhausted; sub-model reserve and model availability survive", () => {
		const usage = parseWhamUsage(whamExhaustedWithReserve, "login-2", "someone@example.com", NOW);
		expect(usage.tier).toBe("exhausted");
		expect(usage.label).toBe("login-2");
		expect(usage.windows).toEqual([
			{ id: "primary", label: "Weekly", kind: "weekly", usedPercent: 100, resetsAt: 1790410550000, windowSeconds: 604800 },
		]);
		expect(usage.subLimits[0]).toMatchObject({ id: "gpt-reserve:primary", scope: "gpt-reserve (gpt-5.6-luna)", usedPercent: 0 });
		expect(usage.models).toEqual([
			{ model: "gpt-6-astra", available: false, availableAt: Date.parse("2026-09-26T08:15:50.701011Z"), creditsWouldEnable: true },
		]);
		expect(usage.resetCredits).toBe(1);
		expect(usage.resetCreditsApplicable).toBe(1);
		expect(JSON.stringify(usage)).not.toContain("example.com");
	});

	test("usable credits turn an exhausted account into the paid tier", () => {
		const usage = parseWhamUsage(
			{ ...whamExhaustedWithReserve, credits: { has_credits: true, unlimited: false, overage_limit_reached: false, balance: "12.5" } },
			"login-2",
			undefined,
			NOW,
		);
		expect(usage.tier).toBe("paid");
		expect(usage.credits).toMatchObject({ usable: true, balance: 12.5 });
	});
});

describe("anthropic usage", () => {
	const body = {
		five_hour: { utilization: 18, resets_at: "2026-09-23T07:19:59.982887+00:00" },
		seven_day: { utilization: 3, resets_at: "2026-09-27T16:59:59.982913+00:00" },
		seven_day_opus: null,
		extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, utilization: null, spend_limit_reached: false },
		limits: [
			{ kind: "session", group: "session", percent: 18, resets_at: "2026-09-23T07:19:59.904931+00:00", scope: null },
			{ kind: "weekly_all", group: "weekly", percent: 3, resets_at: "2026-09-27T16:59:59.904952+00:00", scope: null },
			{ kind: "weekly_scoped", group: "weekly", percent: 0, resets_at: null, scope: null },
		],
		spend: { used: { amount_minor: 0, currency: "USD", exponent: 2 }, enabled: false },
	};

	test("normalized limits become session and weekly windows", () => {
		const usage = parseAnthropicUsage(body, "default", undefined, NOW);
		expect(usage.tier).toBe("included");
		expect(usage.windows.map((w) => [w.id, w.kind, w.usedPercent])).toEqual([
			["session", "5h", 18],
			["weekly_all", "weekly", 3],
		]);
		expect(usage.credits).toMatchObject({ kind: "extra-usage", enabled: false, usable: false, used: 0 });
	});

	test("a full session window with extra usage enabled is the paid tier", () => {
		const usage = parseAnthropicUsage(
			{
				...body,
				limits: [{ kind: "session", group: "session", percent: 100, resets_at: "2026-09-23T07:19:59Z" }],
				extra_usage: { is_enabled: true, monthly_limit: 50, used_credits: 10, utilization: 20, spend_limit_reached: false },
				spend: { used: { amount_minor: 1000, currency: "USD", exponent: 2 }, enabled: true },
			},
			"default",
			undefined,
			NOW,
		);
		expect(usage.tier).toBe("paid");
		expect(usage.credits).toMatchObject({ usable: true, used: 10, limit: 50, balance: 40 });
		expect(usage.windows.find((w) => w.id === "extra_usage")?.kind).toBe("monthly");
	});
});

describe("anthropic legacy and malformed responses", () => {
	test("falls back to the older five_hour / seven_day fields when the limits array is absent", () => {
		const usage = parseAnthropicUsage(
			{ five_hour: { utilization: 40, resets_at: "2026-09-23T12:00:00Z" }, seven_day: { utilization: 100 }, seven_day_opus: { utilization: 10 } },
			"default",
			undefined,
			NOW,
		);
		expect(usage.windows.map((w) => [w.id, w.kind, w.usedPercent])).toEqual([
			["five_hour", "5h", 40],
			["seven_day", "weekly", 100],
		]);
		expect(usage.subLimits.map((w) => w.id)).toEqual(["seven_day_opus"]);
		expect(usage.tier).toBe("exhausted");
	});

	test("an unreadable body is reported as unknown, never as quota", () => {
		const usage = parseAnthropicUsage("<html>maintenance</html>", "default", undefined, NOW);
		expect(usage.tier).toBe("unknown");
		expect(usage.error).toBe("malformed usage response");
	});
});

describe("api credits", () => {
	test("openrouter balance comes from total credits minus usage", () => {
		const parsed = parseOpenRouter(
			{ data: { usage: 250, limit: null, limit_remaining: null, usage_daily: 1, usage_weekly: 5, usage_monthly: 20 } },
			{ data: { total_credits: 260, total_usage: 250.07 } },
		);
		expect(parsed.credits?.balance).toBeCloseTo(9.93, 2);
		expect(parsed.spend).toMatchObject({ daily: 1, weekly: 5, monthly: 20 });
		expect(parsed.tier).toBe("included");
	});

	test("vercel empty balance is exhausted", () => {
		expect(parseVercelCredits({ balance: "0", total_used: "5" }).tier).toBe("exhausted");
	});
});
