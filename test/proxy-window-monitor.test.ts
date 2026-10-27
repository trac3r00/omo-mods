import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseModelPrices, type ModelPrice } from "../src/modules/proxy/pricing.ts";
import { checkOpenGatewayWindows, diffWindowTiers, nextWindowCheckAt, readWindowState, windowLabel } from "../src/modules/proxy/window-monitor.ts";

function scheduled(currentInput: number, nextInput: number | undefined, at?: string): Record<string, unknown> {
	return {
		provider: "sionic-ai",
		modelOwner: "deepseek",
		modelName: "deepseek-v4.1-flash-ultrafast",
		inputCostPerToken: 3e-7,
		outputCostPerToken: 1.2e-6,
		discountPercent: null,
		pricing: {
			current: {
				source: "SCHEDULE_FIXED",
				effectivePrice: { inputCostPerToken: currentInput, outputCostPerToken: currentInput * 4 },
				schedule: { ruleId: "rule-current", ruleType: "RECURRING", priceKind: "FIXED_PRICE" },
			},
			next: nextInput === undefined ? null : {
				source: "SCHEDULE_FIXED",
				effectivePrice: { inputCostPerToken: nextInput, outputCostPerToken: nextInput * 4 },
				schedule: { ruleId: "rule-next", ruleType: "RECURRING", priceKind: "FIXED_PRICE" },
				at,
			},
		},
	};
}

const peakPrices = (): Map<string, ModelPrice> =>
	parseModelPrices({ "sionic-ai/deepseek-v4.1-flash-ultrafast": scheduled(1.5e-7, 3e-8, "2026-10-03T15:00:00Z") });
const offPeakPrices = (): Map<string, ModelPrice> =>
	parseModelPrices({ "sionic-ai/deepseek-v4.1-flash-ultrafast": scheduled(3e-8, 1.5e-7, "2026-10-04T03:00:00Z") });

test("a window change produces exactly one before/after transition, never on first sight", () => {
	expect(diffWindowTiers(peakPrices(), undefined)).toEqual([]);
	const previous = { "sionic-ai/deepseek-v4.1-flash-ultrafast": { tier: "normal" as const, label: "-50%" } };
	const transitions = diffWindowTiers(offPeakPrices(), previous);
	expect(transitions).toHaveLength(1);
	expect(transitions[0]!.message).toBe("sionic-ai/deepseek-v4.1-flash-ultrafast: -90% now (was -50%)");
	expect(windowLabel(offPeakPrices().get("sionic-ai/deepseek-v4.1-flash-ultrafast")!)).toBe("-90%");
});

test("a transition carries its next scheduled price when published", () => {
	const previous = { "sionic-ai/deepseek-v4.1-flash-ultrafast": { tier: "normal" as const, label: "-50%" } };
	const transitions = diffWindowTiers(offPeakPrices(), previous);
	expect(transitions[0]!.nextLabel).toBe("-50%");
	expect(transitions[0]!.nextAt).toBe("2026-10-04T03:00:00Z");

	const noFurtherChange = parseModelPrices({
		"sionic-ai/deepseek-v4.1-flash-ultrafast": scheduled(3e-7, undefined),
	});
	const noNextTransitions = diffWindowTiers(noFurtherChange, {
		"sionic-ai/deepseek-v4.1-flash-ultrafast": { tier: "normal", label: "-50%" },
	});
	expect(noNextTransitions).toEqual([]);
});

test("the next check lands just after the next scheduled change, and idles when nothing is pending", () => {
	const now = Date.parse("2026-10-03T14:00:00Z");
	expect(nextWindowCheckAt(peakPrices(), now)).toBe(Date.parse("2026-10-03T15:00:00Z") + 30_000);
	expect(nextWindowCheckAt(offPeakPrices(), now)).toBe(Date.parse("2026-10-04T03:00:00Z") + 30_000);
	expect(nextWindowCheckAt(new Map(), now)).toBe(now + 4 * 60 * 60_000);
});

test("checks fetch only when due, remember the transition, and never notify it twice", async () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-ogwin-"));
	try {
		const now = Date.parse("2026-10-03T14:00:00Z");
		let fetches = 0;
		const peakFetch = (async () => {
			fetches += 1;
			return new Response(JSON.stringify({ "sionic-ai/deepseek-v4.1-flash-ultrafast": scheduled(1.5e-7, 3e-8, "2026-10-03T15:00:00Z") }), { status: 200 });
		}) as unknown as typeof fetch;
		const options = { agentDir: dir, now, fetchImpl: peakFetch, pricesUrl: "https://prices.test/table" };

		expect(await checkOpenGatewayWindows(options)).toEqual([]);
		expect(fetches).toBe(1);
		expect(readWindowState(dir)?.nextCheckAt).toBe(Date.parse("2026-10-03T15:00:00Z") + 30_000);

		expect(await checkOpenGatewayWindows({ ...options, now: now + 60_000 })).toEqual([]);
		expect(fetches).toBe(1);

		const after = Date.parse("2026-10-03T15:01:00Z");
		const offFetch = (async () => {
			fetches += 1;
			return new Response(JSON.stringify({ "sionic-ai/deepseek-v4.1-flash-ultrafast": scheduled(3e-8, 1.5e-7, "2026-10-04T03:00:00Z") }), { status: 200 });
		}) as unknown as typeof fetch;
		const transitions = await checkOpenGatewayWindows({ ...options, now: after, fetchImpl: offFetch });
		expect(transitions.map((transition) => transition.message)).toEqual(["sionic-ai/deepseek-v4.1-flash-ultrafast: -90% now (was -50%)"]);
		expect(fetches).toBe(2);

		expect(await checkOpenGatewayWindows({ ...options, now: after, force: true, fetchImpl: offFetch })).toEqual([]);
		expect(fetches).toBe(3);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a failed fetch backs off without throwing and keeps the recorded windows", async () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-ogwin-fail-"));
	try {
		const now = Date.parse("2026-10-03T14:00:00Z");
		const failing = (async () => {
			throw new Error("offline");
		}) as unknown as typeof fetch;
		expect(await checkOpenGatewayWindows({ agentDir: dir, now, fetchImpl: failing, pricesUrl: "https://prices.test/table" })).toEqual([]);
		const state = readWindowState(dir)!;
		expect(state.nextCheckAt).toBe(now + 10 * 60_000);
		expect(state.windows).toEqual({});
		const stored = JSON.parse(readFileSync(join(dir, "omo-mods", "proxy", "windows.json"), "utf8")) as { nextCheckAt: number };
		expect(stored.nextCheckAt).toBe(now + 10 * 60_000);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a table that has not rolled past its change instant is re-read within a minute instead of idling", () => {
	const now = Date.parse("2026-10-03T15:00:30Z");
	expect(nextWindowCheckAt(peakPrices(), now)).toBe(now + 60_000);
});

test("a model that leaves the schedule reports its standing price once", () => {
	const ended = parseModelPrices({
		"sionic-ai/deepseek-v4.1-flash-ultrafast": {
			provider: "sionic-ai",
			modelOwner: "deepseek",
			modelName: "deepseek-v4.1-flash-ultrafast",
			inputCostPerToken: 3e-7,
			outputCostPerToken: 1.2e-6,
			pricing: { current: { source: "LIST", effectivePrice: { inputCostPerToken: 3e-7, outputCostPerToken: 1.2e-6 } }, next: null },
		},
	});
	const transitions = diffWindowTiers(ended, { "sionic-ai/deepseek-v4.1-flash-ultrafast": { tier: "discounted", label: "-90%" } });
	expect(transitions).toEqual([{
		model: "sionic-ai/deepseek-v4.1-flash-ultrafast",
		from: { tier: "discounted", label: "-90%" },
		to: { tier: "normal", label: "list price" },
		ended: true,
		message: "sionic-ai/deepseek-v4.1-flash-ultrafast: list price now (discount schedule ended, was -90%)",
	}]);
	expect(diffWindowTiers(ended, {})).toEqual([]);
});
