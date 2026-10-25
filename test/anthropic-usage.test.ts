import { describe, expect, test } from "bun:test";
import { parseAnthropicUsage } from "../src/modules/usage/providers/anthropic.ts";

const NOW = Date.parse("2026-10-25T03:00:00Z");

function body(spend: Record<string, unknown>, extra: Record<string, unknown> = {}) {
	return {
		limits: [
			{ kind: "session", group: "session", percent: 0, resets_at: null },
			{ kind: "weekly_all", group: "weekly", percent: 100, resets_at: "2026-10-25T17:00:00Z" },
			{ kind: "weekly_scoped", group: "weekly", percent: 100, scope: { model: "claude-opus-5-5", surface: "cli" }, resets_at: "2026-10-25T17:00:00Z" },
		],
		extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, utilization: null, currency: null, spend_limit_reached: false, ...extra },
		spend,
	};
}

describe("Anthropic subscription spend and extra usage", () => {
	test("reads the current spend block: used, limit, balance, percentage, and usable extra usage", () => {
		const reading = parseAnthropicUsage(body({
			enabled: true,
			used: { amount_minor: 1_250, currency: "USD", exponent: 2 },
			limit: { amount_minor: 5_000, exponent: 2 },
			balance: { amount_minor: 3_750, exponent: 2 },
			percent: 25,
		}), "default", "Default", NOW);
		expect(reading.credits).toEqual({ kind: "extra-usage", enabled: true, usable: true, used: 12.5, limit: 50, balance: 37.5, currency: "USD" });
		expect(reading.windows).toContainEqual({ id: "extra_usage", label: "Extra usage (monthly)", kind: "monthly", usedPercent: 25 });
		expect(reading.tier).toBe("paid");
		expect(reading.subLimits).toContainEqual({ id: "weekly_scoped:claude-opus-5-5", label: "Weekly (claude-opus-5-5)", kind: "weekly", usedPercent: 100, resetsAt: Date.parse("2026-10-25T17:00:00Z"), scope: "claude-opus-5-5" });
	});

	test("extra usage disabled or exhausted leaves the account exhausted at 100%", () => {
		const disabled = parseAnthropicUsage(body({ enabled: false, used: { amount_minor: 0, currency: "USD" }, percent: 0 }), "default", "Default", NOW);
		expect(disabled.credits).toMatchObject({ enabled: false, usable: false });
		expect(disabled.tier).toBe("exhausted");
		const exhausted = parseAnthropicUsage(body({ enabled: true, used: { amount_minor: 5_000, currency: "USD" }, limit: { amount_minor: 5_000, exponent: 2 }, balance: { amount_minor: 0, exponent: 2 }, percent: 100 }), "default", "Default", NOW);
		expect(exhausted.credits).toMatchObject({ usable: false, balance: 0 });
		expect(exhausted.tier).toBe("exhausted");
	});

	test("a scoped weekly limit uses the model display name", () => {
		const reading = parseAnthropicUsage({
			limits: [
				{ kind: "weekly_all", group: "weekly", percent: 100, resets_at: "2026-10-25T17:00:00Z" },
				{ kind: "weekly_scoped", group: "weekly", percent: 100, scope: { model: { id: null, display_name: "Fable" }, surface: null }, resets_at: "2026-10-25T17:00:00Z" },
			],
		}, "default", "Default", NOW);
		expect(reading.subLimits).toContainEqual({ id: "weekly_scoped:Fable", label: "Weekly (Fable)", kind: "weekly", usedPercent: 100, resetsAt: Date.parse("2026-10-25T17:00:00Z"), scope: "Fable" });
	});

	test("the legacy extra_usage fields still parse", () => {
		const reading = parseAnthropicUsage(body({ enabled: false }, { is_enabled: true, monthly_limit: 100, used_credits: 10, utilization: 10, currency: "USD" }), "default", "Default", NOW);
		expect(reading.credits).toEqual({ kind: "extra-usage", enabled: true, usable: true, used: 10, limit: 100, balance: 90, currency: "USD" });
		expect(reading.windows).toContainEqual({ id: "extra_usage", label: "Extra usage (monthly)", kind: "monthly", usedPercent: 10 });
	});
});
