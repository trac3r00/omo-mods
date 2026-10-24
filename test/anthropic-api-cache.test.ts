import { describe, expect, test } from "bun:test";
import { anthropicProvider } from "../.host/senpi/node_modules/@earendil-works/pi-ai/dist/providers/anthropic.js";
import { buildAnthropicWarmPromptCacheParams } from "../.host/senpi/node_modules/@earendil-works/pi-ai/dist/api/anthropic-messages.js";
import type { Context, Model } from "../.host/senpi/node_modules/@earendil-works/pi-ai/dist/types.js";

const models = anthropicProvider().getModels();
const model = models.find((entry) => entry.id === "claude-fable-5");
if (!model) {
	throw new Error("Anthropic provider catalog is missing claude-fable-5");
}

const nativeModel: Model<"anthropic-messages"> = model;
const systemPrompt = "Use the provided tool to answer.";
const context: Context = {
	systemPrompt,
	tools: [
		{
			name: "lookup",
			description: "Look up a value",
			parameters: {
				type: "object",
				properties: { key: { type: "string" } },
				required: ["key"],
			},
		},
	],
	messages: [
		{ role: "user", content: "Find the value for alpha.", timestamp: 1 },
		{
			role: "assistant",
			content: [{ type: "text", text: "I will look that up." }],
			api: "anthropic-messages",
			provider: "anthropic",
			model: "claude-fable-5",
			usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			stopReason: "stop",
			timestamp: 2,
		},
		{ role: "user", content: "Please continue.", timestamp: 3 },
	],
};

describe("native Anthropic request cache contract", () => {
	test("provider returns its complete native catalog", () => {
		expect(models.length).toBeGreaterThan(1);
		expect(models).toContain(model);
		expect(model.provider).toBe("anthropic");
		expect(model.api).toBe("anthropic-messages");
	});

	test("default retention marks system and final reusable user prefix", () => {
		const params = buildAnthropicWarmPromptCacheParams(nativeModel, context);

		expect(params.system).toEqual([
			{ type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } },
		]);
		expect(params.messages.at(-1)?.content).toEqual([
			{ type: "text", text: "Please continue.", cache_control: { type: "ephemeral" } },
		]);
	});

	test("long retention sends one-hour TTL on supported direct Anthropic model", () => {
		const params = buildAnthropicWarmPromptCacheParams(nativeModel, context, {
			cacheRetention: "long",
		});

		expect(params.system?.[0]).toMatchObject({
			cache_control: { type: "ephemeral", ttl: "1h" },
		});
		expect(params.messages.at(-1)?.content).toMatchObject([
			{ cache_control: { type: "ephemeral", ttl: "1h" } },
		]);
	});

	test("none retention removes cache markers", () => {
		const params = buildAnthropicWarmPromptCacheParams(nativeModel, context, {
			cacheRetention: "none",
		});

		expect(JSON.stringify(params.system)).not.toContain("cache_control");
		expect(JSON.stringify(params.messages)).not.toContain("cache_control");
	});

	test("preserves supported extra body option", () => {
		const params = buildAnthropicWarmPromptCacheParams(nativeModel, context, {
			extraBody: { service_tier: "priority" },
		});

		expect(params).toMatchObject({ service_tier: "priority" });
	});
});
