import { describe, expect, test } from "bun:test";
import { loadNativeAnthropic, loadNativeAnthropicWith } from "../src/modules/anthropic/native.ts";
import { anthropicModelMetadata } from "../src/modules/anthropic/store.ts";

describe("native Anthropic bridge", () => {
	test("loads the installed host catalog and native stream", async () => {
		const native = await loadNativeAnthropic();
		const opus = native.catalog.find((model) => model.id === "claude-opus-5-5");

		expect(opus).toBeDefined();
		expect(opus).toMatchObject({
			api: "anthropic-messages",
			provider: "anthropic",
			id: "claude-opus-5-5",
		});
		expect(opus?.name).toBeTruthy();
		expect(opus?.contextWindow).toBeGreaterThan(0);
		expect(opus?.maxTokens).toBeGreaterThan(0);
		expect(typeof native.streamSimple).toBe("function");
	});

	test("injected loader does not contaminate the cached installed bridge", async () => {
		const installed = await loadNativeAnthropic();
		let calls = 0;
		const injected = async () => {
			calls++;
			return {
				anthropicProvider: () => ({ getModels: () => [...installed.catalog] }),
				streamAnthropic: installed.streamSimple,
				streamSimpleAnthropic: installed.streamSimple,
			};
		};

		const injectedNative = await loadNativeAnthropicWith(injected);
		const installedNative = await loadNativeAnthropic();
		expect(calls).toBe(1);
		expect(injectedNative.stream).toBe(installed.streamSimple);
		expect(installedNative.catalog.some((model) => model.id === "claude-opus-5-5")).toBe(true);
		expect(installedNative).not.toBe(injectedNative);
		expect(injectedNative.catalog).not.toBe(installedNative.catalog);
	});

	test("managed tool references follow native model capabilities and endpoint support", async () => {
		const native = await loadNativeAnthropic();
		for (const [id, supported] of [["claude-opus-5-5", true], ["claude-haiku-4-5", false]] as const) {
			const model = native.catalog.find((entry) => entry.id === id);
			if (!model) throw new Error(`Missing installed model ${id}`);
			const policy = { keyEnv: "ANTHROPIC_API_KEY", baseUrl: "https://api.anthropic.com", cacheRetention: "short", serviceTier: "standard_only" } as const;
			expect(anthropicModelMetadata(model, policy).compat?.supportsToolReferences).toBe(supported);
			expect(anthropicModelMetadata(model, { ...policy, baseUrl: "https://proxy.example" }).compat?.supportsToolReferences).toBe(false);
		}
	});
});
