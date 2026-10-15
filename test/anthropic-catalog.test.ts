import { expect, test } from "bun:test";
import type { SimpleStreamOptions, TranscriptContext } from "@earendil-works/pi-ai";
import { enrichAnthropicCatalog } from "../src/modules/anthropic/catalog.ts";
import { loadNativeAnthropic, loadNativeAnthropicWith } from "../src/modules/anthropic/native.ts";

test("catalog enrichment adds documented Haiku 5.5 pricing and capabilities", async () => {
	const native = await loadNativeAnthropic();
	const haiku = native.catalog.find((model) => model.id === "claude-haiku-5-5");
	expect(haiku).toMatchObject({
		contextWindow: 1_000_000,
		maxTokens: 128_000,
		reasoning: true,
		input: ["text", "image"],
		cost: {
			input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125,
			tiers: [{ inputTokensAbove: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }],
		},
		defaultThinkingLevel: "medium",
		supportsAssistantPrefill: false,
		compat: {
			forceAdaptiveThinking: true,
			supportsTemperature: false,
			supportsToolReferences: false,
		},
	});
});

test("overlay only refreshes stale Sonnet cache-read price and preserves host metadata", async () => {
	const native = await loadNativeAnthropic();
	const sonnet = native.catalog.find((model) => model.id === "claude-sonnet-5-5");
	if (!sonnet) throw new Error("Missing native Sonnet model");
	const stale = { ...sonnet, cost: { ...sonnet.cost, input: 2, output: 10, cacheRead: 0.2 } };
	const current = { ...sonnet, cost: { ...sonnet.cost, input: 2, output: 10, cacheRead: 0.15 }, name: "Host Sonnet" };
	expect(enrichAnthropicCatalog([stale])[0]).toMatchObject({ cost: { input: 2, output: 10, cacheRead: 0.1 } });
	expect(enrichAnthropicCatalog([current])[0]).toEqual(current);
});

test("injected native loaders receive the same catalog enrichment", async () => {
	const installed = await loadNativeAnthropic();
	const injected = await loadNativeAnthropicWith(async () => ({
		anthropicProvider: () => ({ getModels: () => [...installed.catalog.filter((model) => model.id !== "claude-haiku-5-5")] }),
		streamSimpleAnthropic: installed.streamSimple,
	}));
	expect(injected.catalog.some((model) => model.id === "claude-haiku-5-5")).toBe(true);
});

test("native Haiku stream serializes high reasoning with adaptive thinking", async () => {
	const native = await loadNativeAnthropic();
	const model = native.catalog.find((entry) => entry.id === "claude-haiku-5-5");
	if (!model) throw new Error("Missing enriched Haiku model");
	let payload: unknown;
	const sentinel = new Error("Haiku request captured");
	const options: SimpleStreamOptions = {
		apiKey: "capture-only",
		reasoning: "high",
		onPayload(value) {
			payload = value;
			throw sentinel;
		},
	};
	const capture = native.streamSimple(model, {
		messages: [{ role: "user" as const, content: "capture", timestamp: Date.now() }],
	} as unknown as TranscriptContext, options);
	const captured = await capture.result();
	expect(captured.errorMessage).toContain("Haiku request captured");
	expect(payload).toMatchObject({ thinking: { type: "adaptive" } });
	expect(payload).not.toHaveProperty("thinking.budget_tokens");
});
