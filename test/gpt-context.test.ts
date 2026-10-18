import { expect, test } from "bun:test";
import type { Api, Model } from "@earendil-works/pi-ai";
import { AuthStorage } from "../.host/senpi/dist/core/auth-storage.js";
import { ModelRegistry } from "../.host/senpi/dist/core/model-registry.js";
import { shouldCompact } from "../.host/senpi/dist/core/compaction/compaction.js";
import { applyGptContext, withGptContext } from "../src/modules/gpt-context/runtime.ts";

function model(overrides: Partial<Model<Api>> = {}): Model<Api> {
	return {
		id: "gpt-5.4", name: "GPT", provider: "openai", api: "openai-responses",
		baseUrl: "https://api.openai.com/v1", reasoning: true, input: ["text"],
		contextWindow: 272000, maxTokens: 128000,
		cost: { input: 2.5, output: 15, cacheRead: 0.25, cacheWrite: 0 },
		...overrides,
	};
}

test.each([
	"gpt-5.4", "gpt-5.4-fast", "gpt-5.4-2026-03-05", "gpt-5.4-pro",
	"gpt-5.5", "gpt-5.5-fast", "gpt-5.5-2026-04-23", "gpt-5.5-pro",
	"gpt-5.6-sol", "gpt-5.6-luna", "gpt-5.6-terra",
	"gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-6.1-sol-ultrafast",
])("admits large prompts for verified OpenAI API model %s", (id) => {
	// Given
	const original = model({ id });
	const settings = { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 };
	// When
	const selected = withGptContext(original);
	// Then: compaction uses the real input budget, preserving output capacity.
	expect(shouldCompact(500000, original.contextWindow, settings)).toBe(true);
	expect(shouldCompact(500000, selected.contextWindow, settings)).toBe(false);
	expect(selected.contextWindow).toBe(922000);
	expect(selected.maxTokens).toBe(128000);
});

test.each([
	{ id: "gpt-5.4-mini" }, { id: "gpt-5.4-nano" }, { id: "gpt-5.3-codex" },
	{ id: "gpt-7" }, { id: "gpt-5.6-unknown" }, { id: "claude-opus-5-5" },
	{ provider: "chatgpt-subscription", api: "openai-codex-responses" },
	{ provider: "cursor", api: "cursor-agent" },
	{ provider: "github-copilot" }, { baseUrl: "https://gateway.example/v1" },
	{ upstreamModelId: "gpt-5.4-mini" },
] satisfies Partial<Model<Api>>[])("preserves unsupported or unverified route %j", (overrides) => {
	// Given
	const original = model(overrides);
	// When
	const selected = withGptContext(original);
	// Then
	expect(selected).toBe(original);
});

test("preserves an already larger catalog capability", () => {
	// Given
	const original = model({ contextWindow: 1047576 });
	// When
	const selected = withGptContext(original);
	// Then
	expect(selected).toBe(original);
});

test("catalog refresh retains capacity without changing subscription limits or image models", async () => {
	// Given
	const registry = ModelRegistry.inMemory(AuthStorage.inMemory());
	const subscription = registry.find("chatgpt-subscription", "gpt-5.5");
	const images = registry.getModelsOfType("image", "openai");
	await applyGptContext(registry);
	const provider = registry.getProvider("openai");
	await applyGptContext(registry);
	// When
	await registry.refresh({ allowNetwork: false });
	// Then
	expect(registry.find("openai", "gpt-5.4")?.contextWindow).toBe(922000);
	expect(registry.find("openai", "gpt-6.1-sol")?.contextWindow).toBe(922000);
	expect(registry.find("chatgpt-subscription", "gpt-5.5")).toEqual(subscription);
	expect(registry.getModelsOfType("image", "openai")).toEqual(images);
	expect(registry.getProvider("openai")).toBe(provider);
});

test.each(["stream", "streamSimple"] as const)("%s sends a large transcript through native HTTP with a stale model", async (method) => {
	// Given: a real host runtime and transport, only the HTTP response is synthetic.
	const registry = ModelRegistry.inMemory(AuthStorage.inMemory());
	const stale = registry.find("openai", "gpt-5.4");
	if (!stale) throw new Error("Missing host GPT-5.4 fixture");
	const prompt = "x".repeat(1_200_000);
	const context = { messages: [{ role: "user" as const, content: prompt, timestamp: 0 }] };
	let captured: unknown;
	let effectiveWindow: number | undefined;
	const fetch = Object.assign(async (_input: RequestInfo | URL, init?: RequestInit) => {
		if (typeof init?.body !== "string") throw new Error("Missing native serialized body");
		captured = JSON.parse(init.body);
		return new Response('{"error":{"message":"capture-only"}}', {
			status: 400, headers: { "content-type": "application/json" },
		});
	}, { preconnect: globalThis.fetch.preconnect });
	await applyGptContext(registry);
	// When
	const result = await registry[method](stale, context, {
		apiKey: "capture-only", fetch, transport: "sse", maxRetries: 0, maxTokens: 128000,
		onPayload: (_payload, effective) => { effectiveWindow = effective.contextWindow; },
	}).result();
	// Then: the full >272K-token input reaches the native wire builder and HTTP.
	expect(effectiveWindow).toBe(922000);
	expect(captured).toMatchObject({
		model: "gpt-5.4", max_output_tokens: 128000,
		input: [{ role: "user", content: [{ type: "input_text", text: prompt }] }],
	});
	expect(result.stopReason).toBe("error");
	expect(result.errorMessage).toContain("capture-only");
});
