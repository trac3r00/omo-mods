import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPriceCache, currentTier, fetchModelPrices, findModelPrice, parseModelPrices, PricingUnavailableError, secondsUntilNextChange } from "../src/modules/usage/opengateway-pricing.ts";
import { checkOpenGatewayWindows, diffWindowTiers, nextWindowCheckAt, readWindowState } from "../src/modules/usage/opengateway-windows.ts";
import { formatActiveModelNotice, formatWindowBanner, formatWindowNotice } from "../src/modules/usage/opengateway-notice.ts";
import { formatOpenGatewayStatus, openGatewayWindowLines } from "../src/modules/usage/opengateway-status.ts";

const NOW = Date.UTC(2026, 9, 25, 3);
const AT = new Date(NOW + 3600000).toISOString();
const ID = "sionic-ai/fixture-ultrafast";
function entry(current: number, next?: number, at = AT) {
	return {
		provider: "sionic-ai", modelOwner: "deepseek", modelName: "fixture-ultrafast",
		inputCostPerToken: 3e-7, outputCostPerToken: 1.2e-6,
		pricing: {
			current: { source: "SCHEDULE_FIXED", effectivePrice: { inputCostPerToken: current, outputCostPerToken: current * 4 }, schedule: { ruleId: "current" } },
			next: next === undefined ? null : { source: "SCHEDULE_FIXED", effectivePrice: { inputCostPerToken: next, outputCostPerToken: next * 4 }, at },
		},
	};
}
function fetcher(run: () => Response | Promise<Response>): typeof fetch {
	return Object.assign(async () => run(), { preconnect: fetch.preconnect });
}
test.each([[1.5e-7, 3e-8, "normal"], [3e-8, 1.5e-7, "discounted"], [3e-7, undefined, "unknown"]] as const)("wrapped and bare prices classify %s -> %s as %s", (current, next, tier) => {
	const bare = { [ID]: entry(current, next), malformed: { pricing: null } };
	const table = parseModelPrices({ entries: bare, currency: "USD", unit: "USD_PER_TOKEN" });
	expect(table).toEqual(parseModelPrices(bare));
	expect(table.size).toBe(1);
	const price = table.get(ID);
	if (!price) throw new Error("Missing fixture price");
	expect(currentTier(price)).toBe(tier);
	expect(price.current.inputUsdPerMillion).toBeCloseTo(current * 1e6);
	expect(secondsUntilNextChange(price, NOW)).toBe(next === undefined ? undefined : 3600);
	expect(secondsUntilNextChange(price, NOW + 3600000)).toBeUndefined();
});
test("model resolution permits owner aliases but refuses ambiguous bare names", () => {
	const table = parseModelPrices({
		[ID]: entry(1.5e-7, 3e-8),
		"other/fixture-ultrafast": { ...entry(1.5e-7, 3e-8), provider: "other", modelOwner: "other" },
	});
	expect(findModelPrice(table, "deepseek/fixture-ultrafast")?.key).toBe(ID);
	expect(findModelPrice(table, ID)?.key).toBe(ID);
	expect(findModelPrice(table, "fixture-ultrafast")).toBeUndefined();
	expect(parseModelPrices(null).size).toBe(0);
});
test.each([503, "invalid-json", "empty", "offline"] as const)("unusable pricing sources fail explicitly: %s", async (failure) => {
	const fetchImpl = fetcher(() => {
		if (failure === "offline") throw new Error("offline");
		return new Response(failure === "invalid-json" ? "invalid" : "{}", { status: typeof failure === "number" ? failure : 200 });
	});
	await expect(fetchModelPrices({ fetchImpl, url: "https://fixture.invalid/prices" })).rejects.toBeInstanceOf(PricingUnavailableError);
});
test("price cache coalesces requests and bounds stale fallback without wall-clock waits", async () => {
	let now = NOW;
	let calls = 0;
	let online = true;
	const cache = createPriceCache({
		now: () => now, ttlMs: 60000, maxStaleMs: 600000, url: "https://fixture.invalid/prices",
		fetchImpl: fetcher(() => {
			calls++;
			if (!online) throw new Error("offline");
			return Response.json({ [ID]: entry(1.5e-7, 3e-8) });
		}),
	});
	const [a, b] = await Promise.all([cache.get(), cache.get()]);
	expect(a).toBe(b);
	expect(cache.peek()).toBe(a);
	expect(calls).toBe(1);
	now += 60000;
	const refreshed = await cache.get();
	expect(calls).toBe(2);
	online = false;
	now += 120000;
	expect(await cache.get()).toBe(refreshed);
	now += 600000;
	await expect(cache.get()).rejects.toBeInstanceOf(PricingUnavailableError);
});
test("window transitions ignore first sight and unknown tiers, and identify a finished schedule", () => {
	const peak = parseModelPrices({ [ID]: entry(1.5e-7, 3e-8) });
	const offPeak = parseModelPrices({ [ID]: entry(3e-8, 1.5e-7) });
	const previous = { [ID]: { tier: "normal" as const, label: "-50%" } };
	expect(diffWindowTiers(peak, undefined)).toEqual([]);
	expect(diffWindowTiers(parseModelPrices({ [ID]: entry(3e-7) }), previous)).toEqual([]);
	expect(diffWindowTiers(offPeak, previous)).toMatchObject([{ model: ID, from: { tier: "normal" }, to: { tier: "discounted" }, nextAt: AT }]);
	const standing = parseModelPrices({ [ID]: {
		...entry(3e-7), pricing: { current: { source: "LIST", effectivePrice: { inputCostPerToken: 3e-7, outputCostPerToken: 1.2e-6 } }, next: null },
	} });
	expect(diffWindowTiers(standing, { [ID]: { tier: "discounted", label: "-90%" } })).toMatchObject([{ model: ID, ended: true, to: { tier: "normal" } }]);
	expect(nextWindowCheckAt(peak, NOW)).toBe(NOW + 3630000);
	expect(nextWindowCheckAt(peak, NOW + 3600000)).toBe(NOW + 3660000);
});
test("window checks persist transitions once, skip early polls and retain state on fetch failure", async () => {
	const dir = mkdtempSync(join(tmpdir(), "usage-prices-"));
	let calls = 0;
	let current = 1.5e-7;
	let next = 3e-8;
	const options = { agentDir: dir, now: NOW, pricesUrl: "https://fixture.invalid/prices", fetchImpl: fetcher(() => {
		calls++;
		return Response.json({ [ID]: entry(current, next, new Date(NOW + 7200000).toISOString()) });
	}) };
	try {
		expect(await checkOpenGatewayWindows(options)).toEqual([]);
		expect(readWindowState(dir)?.windows[ID]?.tier).toBe("normal");
		expect(await checkOpenGatewayWindows({ ...options, now: NOW + 60000 })).toEqual([]);
		expect(calls).toBe(1);
		current = 3e-8; next = 1.5e-7;
		const transitions = await checkOpenGatewayWindows({ ...options, now: NOW + 3630000, force: true });
		expect(transitions).toMatchObject([{ model: ID, to: { tier: "discounted" } }]);
		expect(await checkOpenGatewayWindows({ ...options, force: true })).toEqual([]);
		await checkOpenGatewayWindows({ ...options, now: NOW + 4000000, force: true, fetchImpl: fetcher(() => { throw new Error("offline"); }) });
		expect(readWindowState(dir)).toMatchObject({ nextCheckAt: NOW + 4600000, windows: { [ID]: { tier: "discounted" } } });
	} finally { rmSync(dir, { recursive: true, force: true }); }
});
test("notices and status expose window severity, next instant and countdown alongside the balance", () => {
	const peak = parseModelPrices({ [ID]: entry(1.5e-7, 3e-8) });
	const offPeak = parseModelPrices({ [ID]: entry(3e-8, 1.5e-7) });
	expect(formatActiveModelNotice(ID, peak)).toMatchObject({ urgent: true, level: "error" });
	expect(formatActiveModelNotice(ID, offPeak)).toMatchObject({ urgent: false, level: "info" });
	expect(formatWindowBanner(ID, peak, NOW + 3600001)?.tone).toBe("success");
	const lines = openGatewayWindowLines(peak, NOW);
	expect(lines[0]).toMatchObject({ model: ID, tier: "normal", secondsUntilChange: 3600, nextChangeAt: AT });
	const status = formatOpenGatewayStatus({ lines, balance: { currency: "USD", balance: 29.02 }, timeZone: "UTC" });
	expect(status.split("\n")).toEqual(["Balance: USD 29.02", expect.stringContaining("then -90% at 04:00 UTC (in 1h 00m)")]);
	expect(formatWindowNotice([])).toBeUndefined();
	expect(formatActiveModelNotice("missing", peak)).toBeUndefined();
});
