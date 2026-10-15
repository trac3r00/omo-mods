import { expect, test } from "bun:test";
import { calculateCost } from "../.host/deps/@earendil-works/pi-ai/dist/models.js";
import { anthropicModelCost, anthropicModelMetadata } from "../src/modules/anthropic/model-metadata.ts";
import { loadNativeAnthropic } from "../src/modules/anthropic/native.ts";

test("catalog pricing refreshes only unchanged first-party defaults", async () => {
	const native = await loadNativeAnthropic();
	const model = native.catalog[0];
	if (!model) throw new Error("Missing native model");
	const policy = { baseUrl: "https://api.anthropic.com", keyEnv: "ANTHROPIC_API_KEY", cacheRetention: "short", serviceTier: "standard_only" } as const;
	const saved = anthropicModelMetadata(model, policy);
	const refreshed = { ...model, cost: { ...model.cost, input: model.cost.input + 1 } };
	expect(anthropicModelCost(refreshed, saved, true)).toEqual(refreshed.cost);
	expect(anthropicModelCost(refreshed, saved, false)).toEqual(model.cost);
	const overridden = { ...saved, cost: { ...model.cost, input: 99 } };
	expect(anthropicModelCost(refreshed, overridden, true).input).toBe(99);
	expect(anthropicModelCost(refreshed, { cost: model.cost }, true)).toEqual(model.cost);
	expect(anthropicModelMetadata(refreshed, policy, overridden).cost.input).toBe(99);
});

test("catalog cost provenance preserves custom tiers and baseline tier equality", async () => {
	const native = await loadNativeAnthropic();
	const model = native.catalog.find((entry) => entry.id === "claude-haiku-5-5");
	if (!model) throw new Error("Missing enriched Haiku model");
	const policy = { baseUrl: "https://api.anthropic.com", keyEnv: "ANTHROPIC_API_KEY", cacheRetention: "short", serviceTier: "standard_only" } as const;
	const metadata = anthropicModelMetadata(model, policy);
	expect(metadata.cost).toEqual(model.cost);
	const changed = {
		...model,
		cost: {
			...model.cost,
			tiers: [{ inputTokensAbove: 42, input: 9, output: 8, cacheRead: 7, cacheWrite: 6 }],
		},
	};
	const custom = { ...metadata, cost: changed.cost };
	expect(anthropicModelCost(model, custom, true)).toEqual(changed.cost);
	expect(anthropicModelMetadata(model, policy, custom).cost).toEqual(changed.cost);
	const reorderedCost = {
		cacheWrite: model.cost.cacheWrite,
		cacheRead: model.cost.cacheRead,
		output: model.cost.output,
		input: model.cost.input,
		tiers: model.cost.tiers?.map((tier) => ({
			cacheWrite: tier.cacheWrite,
			cacheRead: tier.cacheRead,
			output: tier.output,
			input: tier.input,
			inputTokensAbove: tier.inputTokensAbove,
		})),
	};
	const reordered = { ...metadata, cost: reorderedCost };
	expect(anthropicModelMetadata(model, policy, reordered).cost).toEqual(model.cost);
	const removedTiers = { ...metadata, cost: { ...model.cost, tiers: undefined } };
	expect(anthropicModelMetadata(model, policy, removedTiers).cost).toEqual(removedTiers.cost);
	const baselineTier = model.cost.tiers?.[0];
	if (!baselineTier) throw new Error("Missing Haiku price tier");
	const withoutTierModel = { ...model, cost: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 } };
	const withoutTierMetadata = anthropicModelMetadata(withoutTierModel, policy);
	expect(anthropicModelMetadata(withoutTierModel, policy, withoutTierMetadata).cost).toEqual(withoutTierModel.cost);
	for (const [promptTokens, inputRate] of [[100_000, 0.1], [100_001, 0.5]] as const) {
		const usage = {
			input: promptTokens,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: promptTokens,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		};
		calculateCost(model, usage);
		expect(usage.cost.input).toBeCloseTo((inputRate * promptTokens) / 1_000_000, 12);
	}
	const tierEdited = {
		...metadata,
		cost: { ...model.cost, tiers: [{ ...baselineTier, input: 0.55 }] },
	};
	expect(anthropicModelMetadata(model, policy, tierEdited).cost).toEqual(tierEdited.cost);
	const proxyCost = { ...model.cost, tiers: [{ inputTokensAbove: 42, input: 9, output: 8, cacheRead: 7, cacheWrite: 6 }] };
	expect(anthropicModelCost(model, { cost: proxyCost }, false)).toEqual(proxyCost);
});
