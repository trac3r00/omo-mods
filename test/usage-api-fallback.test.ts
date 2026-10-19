import { describe, expect, test } from "bun:test";
import { createAssistantMessageEventStream } from "../.host/deps/@earendil-works/pi-ai/dist/utils/event-stream.js";
import type { AssistantMessage, AssistantMessageEvent, Model } from "@earendil-works/pi-ai";
import { installApiFallback, type FallbackRuntime } from "../src/modules/usage/api-fallback.ts";
import { DEFAULT_CONFIG } from "../src/modules/usage/types.ts";
import { runFailover } from "../.host/senpi/dist/core/extensions/builtin/anthropic-subscription/failover.js";

const subscription: Model<"anthropic-messages"> = {
	id: "claude-opus-5-5", provider: "anthropic-subscription", api: "anthropic-messages",
	name: "Opus", baseUrl: "https://api.anthropic.com", reasoning: true, input: ["text"],
	contextWindow: 1_000_000, maxTokens: 128_000, cost: { input: 4, output: 20, cacheRead: .2, cacheWrite: 5 },
};
const api = { ...subscription, provider: "anthropic-api" };
function message(provider: string, errorMessage?: string): AssistantMessage {
	return {
		role: "assistant", api: "anthropic-messages", provider, model: subscription.id, timestamp: 1,
		content: [], stopReason: errorMessage ? "error" : "stop", ...(errorMessage ? { errorMessage } : {}),
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	};
}
function stream(events: AssistantMessageEvent[]) {
	const result = createAssistantMessageEventStream();
	for (const event of events) result.push(event);
	return result;
}
function harness(events: AssistantMessageEvent[], enabled = true) {
	const calls: Array<{ provider: string; context: unknown; options: unknown }> = [];
	let notices = 0;
	const runtime: FallbackRuntime = {
		getModel: () => api,
		streamSimple(model, context, options) {
			calls.push({ provider: model.provider, context, options });
			return model.provider === "anthropic-subscription"
				? stream(events)
				: stream([{ type: "done", reason: "stop", message: message("anthropic-api") }]);
		},
	};
	const original = runtime.streamSimple;
	const cleanup = installApiFallback(runtime, () => ({ ...DEFAULT_CONFIG, anthropicApiFallback: enabled, spendCap: { dailyUsd: 200 } }), () => { notices++; }, createAssistantMessageEventStream);
	return { runtime, calls, cleanup, original, notices: () => notices };
}
describe("quota-only managed API fallback", () => {
	test("mixed quota and non-quota account failures fail closed", async () => {
		const h = harness([{ type: "error", reason: "error", error: message("anthropic-subscription", "Usage limit reached") }]);
		h.cleanup();
		const cleanup = installApiFallback(h.runtime, () => ({ ...DEFAULT_CONFIG, anthropicApiFallback: true, spendCap: { dailyUsd: 200 } }), () => {}, createAssistantMessageEventStream, async () => false);
		try {
			expect((await h.runtime.streamSimple(subscription, { messages: [] }).result()).provider).toBe("anthropic-subscription");
			expect(h.calls).toHaveLength(1);
		} finally { cleanup(); }
	});
	test("the shipped subscription failover tries every eligible account before API dispatch", async () => {
		const order: string[] = [];
		const runtime: FallbackRuntime = {
			getModel: () => api,
			streamSimple(model) {
				if (model.provider === "anthropic-api") {
					order.push("API");
					return stream([{ type: "done", reason: "stop", message: message("anthropic-api") }]);
				}
				const result = createAssistantMessageEventStream();
				void (async () => {
					try {
						for await (const _event of runFailover({
							accounts: [
								{ name: "first", source: "env", access: "fake-first", refresh: "", expires: 100 },
								{ name: "second", source: "env", access: "fake-second", refresh: "", expires: 100 },
							],
							providerId: "anthropic-subscription", model: subscription.id,
							store: { read: async () => undefined, list: async () => [], modify: async () => undefined, delete: async () => {} },
							selectFn: (accounts) => { const account = accounts.find((candidate) => candidate.blockedUntil === undefined && candidate.blockReason === undefined); if (!account) throw new Error("No account"); return account; },
							runAttempt: async function* (account) { order.push(account.name); throw new Error("Usage limit reached"); },
							classify: () => ({ kind: "rate_limit", retryable: true }),
							now: () => 1,
						})) { /* All account attempts reject before producing output. */ }
					} catch (error) {
						result.push({ type: "error", reason: "error", error: message("anthropic-subscription", error instanceof Error ? error.message : String(error)) });
					}
				})();
				return result;
			},
		};
		const cleanup = installApiFallback(runtime, () => ({ ...DEFAULT_CONFIG, anthropicApiFallback: true, spendCap: { dailyUsd: 200 } }), () => {}, createAssistantMessageEventStream);
		try {
			expect((await runtime.streamSimple(subscription, { messages: [] }).result()).provider).toBe("anthropic-api");
			expect(order).toEqual(["first", "second", "API"]);
		} finally { cleanup(); }
	});
	test("waits for native terminal quota exhaustion and keeps transcript and same model", async () => {
		const partial = message("anthropic-subscription");
		const h = harness([{ type: "start", partial }, { type: "error", reason: "error", error: message("anthropic-subscription", "Usage limit reached") }]);
		const context = { messages: [{ role: "user" as const, content: "keep this turn", timestamp: 1 }] };
		const signal = new AbortController().signal;
		const onPayload = async (body: unknown) => body;
		try {
			const result = await h.runtime.streamSimple(subscription, context, { apiKey: "subscription-secret", headers: { authorization: "subscription-only" }, signal, onPayload }).result();
			expect(result.provider).toBe("anthropic-api");
			expect(h.calls.map(({ provider }) => provider)).toEqual(["anthropic-subscription", "anthropic-api"]);
			expect(h.calls[1]?.context).toBe(context);
			expect(h.calls[1]?.options).toEqual({ signal, onPayload });
			expect(h.notices()).toBe(1);
		} finally { h.cleanup(); }
		expect(h.runtime.streamSimple).toBe(h.original);
	});
	test.each(["429 rate limit", "Unauthorized", "context too long", "timeout", "overloaded", "credits_required", "senpi:no-turn-retry:Usage limit reached"])("does not fallback for %s", async (error) => {
		const h = harness([{ type: "error", reason: "error", error: message("anthropic-subscription", error) }]);
		try {
			await h.runtime.streamSimple(subscription, { messages: [] }).result();
			expect(h.calls).toHaveLength(1);
		} finally { h.cleanup(); }
	});
	test("never falls back after a delta or tool execution output", async () => {
		const partial = message("anthropic-subscription");
		const h = harness([
			{ type: "text_delta", contentIndex: 0, delta: "committed", partial },
			{ type: "error", reason: "error", error: message("anthropic-subscription", "Usage limit reached") },
		]);
		try {
			await h.runtime.streamSimple(subscription, { messages: [] }).result();
			expect(h.calls).toHaveLength(1);
		} finally { h.cleanup(); }
	});
	test("disabled fallback leaves the native stream untouched", async () => {
		const h = harness([{ type: "error", reason: "error", error: message("anthropic-subscription", "Usage limit reached") }], false);
		try {
			await h.runtime.streamSimple(subscription, { messages: [] }).result();
			expect(h.calls).toHaveLength(1);
			expect(h.notices()).toBe(0);
		} finally { h.cleanup(); }
	});
	test("quota exhaustion cannot bypass an API budget rejection", async () => {
		const calls: string[] = [];
		const runtime: FallbackRuntime = {
			getModel: () => api,
			streamSimple(model) {
				calls.push(model.provider);
				return stream([{ type: "error", reason: "error", error: message(model.provider,
					model.provider === "anthropic-subscription" ? "Usage limit reached" : "Anthropic API request blocked by daily-limit") }]);
			},
		};
		const cleanup = installApiFallback(runtime, () => ({ ...DEFAULT_CONFIG, anthropicApiFallback: true, spendCap: { dailyUsd: 200 } }), () => {}, createAssistantMessageEventStream);
		try {
			expect((await runtime.streamSimple(subscription, { messages: [] }).result()).errorMessage).toContain("daily-limit");
			expect(calls).toEqual(["anthropic-subscription", "anthropic-api"]);
		} finally { cleanup(); }
	});
	test("a successful subscription response never dispatches API", async () => {
		const h = harness([{ type: "done", reason: "stop", message: message("anthropic-subscription") }]);
		try {
			expect((await h.runtime.streamSimple(subscription, { messages: [] }).result()).provider).toBe("anthropic-subscription");
			expect(h.calls).toHaveLength(1);
		} finally { h.cleanup(); }
	});
});
