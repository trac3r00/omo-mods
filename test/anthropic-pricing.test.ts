import { expect, test } from "bun:test";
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
