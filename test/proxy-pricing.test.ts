import { expect, test } from "bun:test";
import {
	createPriceCache,
	currentTier,
	fetchModelPrices,
	findModelPrice,
	parseModelPrices,
	PricingUnavailableError,
	secondsUntilNextChange,
} from "../src/modules/proxy/pricing.ts";

test("the live wrapped envelope parses to a working ultrafast model entry", () => {
	// Mirrors one live entry plus the envelope as fetched on 2026-10-24, when the endpoint
	// started wrapping the model map under `entries` and bare-map parsing returned zero rows.
	const prices = parseModelPrices({
		priceVersion: "d7ce91424770",
		generatedAt: "2026-10-24T23:20:10.852458641Z",
		currency: "USD",
		unit: "USD_PER_TOKEN",
		entries: {
			"sionic-ai/glm-5.3-flash-ultrafast": scheduled(4.5e-8, 1.05e-7, "2026-10-26T01:00:00Z"),
		},
	});
	expect(prices.size).toBe(1);
	const price = prices.get("sionic-ai/glm-5.3-flash-ultrafast");
	expect(price && currentTier(price)).toBe("discounted");
});

/** Shapes mirror live https://opengateway.ai/api/model-prices entries (checked 2026-10-03). */
function entry(overrides: Record<string, unknown>): Record<string, unknown> {
	return {
		provider: "sionic-ai",
		modelOwner: "deepseek",
		modelName: "deepseek-v4.1-flash-ultrafast",
		inputCostPerToken: 3e-7,
		outputCostPerToken: 1.2e-6,
		cacheReadInputTokenCost: 6e-9,
		discountPercent: null,
		axisPrices: {},
		...overrides,
	};
}

function scheduled(currentInput: number, nextInput: number | undefined, at: string | undefined): Record<string, unknown> {
	return entry({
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
				...(at ? { at } : {}),
			},
		},
	});
}

test("a scheduled model bills the normal tier while the cheaper price is still upcoming", () => {
	const prices = parseModelPrices({ "sionic-ai/deepseek-v4.1-flash-ultrafast": scheduled(1.5e-7, 3e-8, "2026-10-03T15:00:00Z") });
	const price = prices.get("sionic-ai/deepseek-v4.1-flash-ultrafast");
	expect(price?.scheduled).toBe(true);
	expect(price && currentTier(price)).toBe("normal");
	expect(price?.current.inputUsdPerMillion).toBeCloseTo(0.15, 9);
	expect(price?.next?.inputUsdPerMillion).toBeCloseTo(0.03, 9);
	expect(price && secondsUntilNextChange(price, Date.parse("2026-10-03T14:00:00Z"))).toBe(3600);
});

test("a scheduled model is discounted once the cheaper price is the current one", () => {
	const prices = parseModelPrices({ "sionic-ai/glm-5.3-flash-ultrafast": scheduled(4.5e-8, 1.05e-7, "2026-10-04T03:00:00Z") });
	const price = prices.get("sionic-ai/glm-5.3-flash-ultrafast");
	expect(price && currentTier(price)).toBe("discounted");
});

test("standing percent discounts are discounted and list prices are normal", () => {
	const prices = parseModelPrices({
		"sionic-ai/glm-5.3-ultrafast": entry({
			modelOwner: "z-ai", modelName: "glm-5.3-ultrafast",
			inputCostPerToken: 2.4e-6, outputCostPerToken: 1.2e-5, discountPercent: 50,
			pricing: { current: { source: "MODEL_PERCENT", effectivePrice: { inputCostPerToken: 1.2e-6, outputCostPerToken: 6e-6 } }, next: null },
		}),
		"openai/gpt-4o": entry({
			modelOwner: "openai", modelName: "gpt-4o", discountPercent: null,
			pricing: { current: { source: "LIST", effectivePrice: { inputCostPerToken: 3e-7, outputCostPerToken: 6e-7 } }, next: null },
		}),
	});
	expect(currentTier(prices.get("sionic-ai/glm-5.3-ultrafast")!)).toBe("discounted");
	expect(currentTier(prices.get("openai/gpt-4o")!)).toBe("normal");
});

test("a scheduled price without an upcoming change fails closed as unknown", () => {
	const prices = parseModelPrices({ "sionic-ai/odd": scheduled(1e-7, undefined, undefined) });
	expect(currentTier(prices.get("sionic-ai/odd")!)).toBe("unknown");
});

test("malformed entries are skipped, never invented", () => {
	const prices = parseModelPrices({
		good: scheduled(1.5e-7, 3e-8, "2026-10-03T15:00:00Z"),
		noPricing: entry({ pricing: null }),
		noBase: entry({ inputCostPerToken: undefined }),
		nonset: "not-a-record",
	});
	expect([...prices.keys()]).toEqual(["good"]);
	expect(parseModelPrices(null).size).toBe(0);
	expect(parseModelPrices({ entries: null, entriesKeyOnly: true }).size).toBe(0);
});

test("findModelPrice matches owner/model, provider/model and exact keys, and refuses ambiguous bare names", () => {
	const prices = parseModelPrices({
		"sionic-ai/deepseek-v4.1-flash-ultrafast": scheduled(1.5e-7, 3e-8, "2026-10-03T15:00:00Z"),
		"alibaba/x-model": entry({ provider: "alibaba", modelOwner: "deepseek", modelName: "x-model", pricing: { current: { source: "LIST", effectivePrice: { inputCostPerToken: 3e-7, outputCostPerToken: 6e-7 } }, next: null } }),
		"azure/x-model": entry({ provider: "azure", modelOwner: "openai", modelName: "x-model", pricing: { current: { source: "LIST", effectivePrice: { inputCostPerToken: 3e-7, outputCostPerToken: 6e-7 } }, next: null } }),
	});
	expect(findModelPrice(prices, "deepseek/deepseek-v4.1-flash-ultrafast")?.key).toBe("sionic-ai/deepseek-v4.1-flash-ultrafast");
	expect(findModelPrice(prices, "sionic-ai/deepseek-v4.1-flash-ultrafast")?.key).toBe("sionic-ai/deepseek-v4.1-flash-ultrafast");
	expect(findModelPrice(prices, "alibaba/x-model")?.key).toBe("alibaba/x-model");
	expect(findModelPrice(prices, "deepseek/x-model")?.key).toBe("alibaba/x-model");
	expect(findModelPrice(prices, "x-model")).toBeUndefined();
	expect(findModelPrice(prices, "unknown/model")).toBeUndefined();
	expect(findModelPrice(prices, "  ")).toBeUndefined();
});

test("secondsUntilNextChange ignores missing or already-passed instants", () => {
	const price = parseModelPrices({ m: scheduled(3e-8, 1.5e-7, "2026-10-03T15:00:00Z") }).get("m")!;
	expect(secondsUntilNextChange(price, Date.parse("2026-10-03T15:00:00Z"))).toBeUndefined();
	expect(secondsUntilNextChange(price, Date.parse("2026-10-03T16:00:00Z"))).toBeUndefined();
	const noAt = parseModelPrices({ m: scheduled(1.5e-7, 3e-8, undefined) }).get("m")!;
	expect(secondsUntilNextChange(noAt)).toBeUndefined();
});

test("fetchModelPrices reports unreachable and unusable sources instead of returning an empty table", async () => {
	const ok = await fetchModelPrices({
		url: "https://prices.test/table",
		fetchImpl: (async () => new Response(JSON.stringify({ m: scheduled(1.5e-7, 3e-8, "2026-10-03T15:00:00Z") }), { status: 200 })) as unknown as typeof fetch,
	});
	expect(ok.size).toBe(1);
	const reject = async (impl: typeof fetch) => {
		try {
			await fetchModelPrices({ url: "https://prices.test/table", fetchImpl: impl, timeoutMs: 50 });
			return "resolved";
		} catch (error) {
			return error instanceof PricingUnavailableError ? "pricing-unavailable" : "other";
		}
	};
	expect(await reject((async () => new Response("nope", { status: 503 })) as unknown as typeof fetch)).toBe("pricing-unavailable");
	expect(await reject((async () => { throw new Error("offline"); }) as unknown as typeof fetch)).toBe("pricing-unavailable");
	expect(await reject((async () => new Response("{}", { status: 200 })) as unknown as typeof fetch)).toBe("pricing-unavailable");
	expect(await reject((async () => new Response("not json", { status: 200 })) as unknown as typeof fetch)).toBe("pricing-unavailable");
});

test("the price cache serves one fetch per ttl and refreshes after it", async () => {
	let fetches = 0;
	let clock = 1_000;
	const cache = createPriceCache({
		ttlMs: 60_000,
		now: () => clock,
		url: "https://prices.test/table",
		fetchImpl: (async () => {
			fetches += 1;
			return new Response(JSON.stringify({ m: scheduled(1.5e-7, 3e-8, "2026-10-03T15:00:00Z") }), { status: 200 });
		}) as unknown as typeof fetch,
	});
	const [first, second] = await Promise.all([cache.get(), cache.get()]);
	expect(first).toBe(second);
	expect(fetches).toBe(1);
	expect(cache.peek()).toBe(first);
	clock += 60_000;
	await cache.get();
	expect(fetches).toBe(2);
});

test("the price cache serves the last table through a refresh failure until it is too stale", async () => {
	let clock = 1_000;
	let online = true;
	const cache = createPriceCache({
		ttlMs: 60_000,
		maxStaleMs: 600_000,
		now: () => clock,
		url: "https://prices.test/table",
		fetchImpl: (async () => {
			if (!online) throw new Error("offline");
			return new Response(JSON.stringify({ m: scheduled(1.5e-7, 3e-8, "2026-10-03T15:00:00Z") }), { status: 200 });
		}) as unknown as typeof fetch,
	});
	const fresh = await cache.get();
	online = false;
	clock += 120_000;
	expect(await cache.get()).toBe(fresh);
	clock += 600_000;
	let failure: unknown;
	try {
		await cache.get();
	} catch (error) {
		failure = error;
	}
	expect(failure).toBeInstanceOf(PricingUnavailableError);
});
