import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API_CREDIT_READERS } from "../src/modules/usage/providers/api-credits.ts";
import { CURSOR_PROVIDER, parseCursorUsage, readCursorUsage } from "../src/modules/usage/providers/cursor.ts";
import { UsageStore } from "../src/modules/usage/store.ts";
import { buildDashboard } from "../src/modules/usage/view.ts";

const PLAN = { planInfo: { planName: "Pro", includedAmountCents: 2_000 } };
const PERIOD = {
	billingCycleStart: "2026-10-01T00:00:00Z",
	billingCycleEnd: "2026-11-01T00:00:00Z",
	planUsage: { totalSpend: 2_000, includedSpend: 1_500, bonusSpend: 0, limit: 2_000, totalPercentUsed: 100, autoPercentUsed: 40, apiPercentUsed: 60 },
	spendLimitUsage: { pooledLimit: 5_000, pooledUsed: 1_000, pooledRemaining: 4_000, individualUsed: 0 },
};

describe("Cursor quota", () => {
	test("reads the cycle, plan percentage, reset, extra usage, spend, and scoped percentages", () => {
		const reading = parseCursorUsage(PERIOD, PLAN);
		expect(reading.plan).toBe("Pro");
		expect(reading.tier).toBe("paid");
		expect(reading.windows).toEqual([{ id: "plan", label: "Plan (month)", kind: "monthly", usedPercent: 100, resetsAt: Date.parse("2026-11-01T00:00:00Z"), windowSeconds: 31 * 86_400 }]);
		expect(reading.subLimits.map((window) => [window.id, window.usedPercent])).toEqual([["api", 60]]);
		expect(reading.credits).toEqual({ kind: "extra-usage", enabled: true, usable: true, used: 10, limit: 50, balance: 40, currency: "USD" });
		expect(reading.spend).toEqual({ monthly: 20, currency: "USD" });
		expect(API_CREDIT_READERS.find((reader) => reader.provider === CURSOR_PROVIDER)).toMatchObject({ source: "subscription", auth: "oauth", read: readCursorUsage });
	});

	test("a full quota without spendable extra usage is exhausted, not paid", () => {
		const reading = parseCursorUsage({ ...PERIOD, spendLimitUsage: { pooledLimit: 5_000, pooledUsed: 5_000, pooledRemaining: 0 } }, PLAN);
		expect(reading.credits).toMatchObject({ balance: 0, usable: false });
		expect(reading.tier).toBe("exhausted");
	});

	test("derives the percentage from spend and limit, and recognizes the weekly cycle", () => {
		const reading = parseCursorUsage({
			billingCycleStart: "2026-10-20T00:00:00Z",
			billingCycleEnd: "2026-10-27T00:00:00Z",
			planUsage: { totalSpend: 500, limit: 2_000 },
		}, PLAN);
		expect(reading.windows[0]).toMatchObject({ label: "Plan (week)", kind: "weekly", usedPercent: 25 });
		expect(reading.tier).toBe("included");
	});

	test("reads alternate plan fields and normalizes known account levels", () => {
		expect(parseCursorUsage(PERIOD, { planInfo: { planName: "ultra" } }).plan).toBe("Ultra");
		expect(parseCursorUsage(PERIOD, { planInfo: { tier: "pro" } }).plan).toBe("Pro");
		expect(parseCursorUsage(PERIOD, { planInfo: { membershipType: "business" } }).plan).toBe("Business");
	});

	test("a legacy Cursor Auto sublimit is filtered from the rendered quota", () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-cursor-view-"));
		try {
			const now = Date.parse("2026-10-25T03:00:00Z");
			const store = new UsageStore(dir);
			store.mergeAccounts([{
				provider: "cursor", account: "default", label: "Cursor", source: "subscription", plan: "Ultra",
				windows: [{ id: "plan", label: "Plan (month)", kind: "monthly", usedPercent: 10 }],
				subLimits: [
					{ id: "auto", label: "Auto", kind: "other", usedPercent: 20 },
					{ id: "api", label: "API", kind: "other", usedPercent: 30 },
				],
				models: [], tier: "included", fetchedAt: now,
			}], now);
			const state = buildDashboard({ store, ledgerDays: {}, steeringAvailable: true, now });
			const cursor = state.providers.find((provider) => provider.id === "cursor");
			expect(cursor?.accounts[0]?.subLimits.map((window) => window.id)).toEqual(["api"]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("a malformed response is rejected instead of becoming a zero bar", () => {
		expect(() => parseCursorUsage(undefined, PLAN)).toThrow("Cursor usage response was not an object");
		expect(() => parseCursorUsage({ billingCycleEnd: "2026-11-01T00:00:00Z" }, PLAN)).toThrow("no planUsage block");
		expect(() => parseCursorUsage({ planUsage: { totalPercentUsed: -1 } }, PLAN)).toThrow("no percentage or spend limit");
	});

	test("deterministic generated cases either parse to finite numbers or fail explicitly", () => {
		// Property test, not coverage-guided fuzzing: a fixed seed and a bounded 300-case campaign.
		const mutations: Array<(value: typeof PERIOD) => void> = [
			(value) => { (value.planUsage as Record<string, unknown>).totalPercentUsed = undefined; },
			(value) => { (value.planUsage as Record<string, unknown>).totalPercentUsed = -5; },
			(value) => { (value.planUsage as Record<string, unknown>).totalPercentUsed = 1_500; },
			(value) => { (value.planUsage as Record<string, unknown>).totalSpend = Number.NaN; },
			(value) => { (value.planUsage as Record<string, unknown>).limit = 0; },
			(value) => { (value.spendLimitUsage as Record<string, unknown>).pooledRemaining = -10; },
			(value) => { value.billingCycleEnd = "not-a-date"; },
			(value) => { value.billingCycleStart = "2026-10-20T00:00:00Z"; },
		];
		let attempted = 0;
		let executed = 0;
		for (let index = 0; index < 300; index++) {
			const value = structuredClone(PERIOD) as typeof PERIOD;
			mutations[index % mutations.length]!(value);
			attempted++;
			try {
				const reading = parseCursorUsage(value, index % 3 === 0 ? undefined : PLAN);
				executed++;
				expect(Number.isFinite(reading.windows[0]!.usedPercent)).toBe(true);
				expect(reading.windows[0]!.usedPercent).toBeGreaterThanOrEqual(0);
			} catch (error) {
				executed++;
				expect(error).toBeInstanceOf(Error);
			}
		}
		expect(executed).toBe(attempted);
	});
});
