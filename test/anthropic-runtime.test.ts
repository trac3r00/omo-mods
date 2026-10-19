import { describe, expect, test } from "bun:test";
import type { Context, Model, SimpleStreamOptions, StreamFunction, TranscriptContext } from "@earendil-works/pi-ai";
import { loadNativeAnthropic } from "../src/modules/anthropic/native.ts";
import { loadManagedAnthropicProviders } from "../src/modules/anthropic/index.ts";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Provider } from "@earendil-works/pi-ai";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeContext } from "../.host/deps/@earendil-works/pi-ai/dist/utils/transcript.js";
import type { AnthropicPolicy } from "../src/modules/anthropic/config.ts";
import { buildAnthropicOptions, createAnthropicStream } from "../src/modules/anthropic/runtime.ts";

const policy: AnthropicPolicy = {
	id: "anthropic-test",
	baseUrl: "https://api.anthropic.com",
	keyEnv: "ANTHROPIC_API_KEY",
	models: ["claude-opus-5-5"],
	cacheRetention: "long",
	timeoutMs: 123_000,
	maxRetries: 0,
	maxRetryDelayMs: 2_500,
	serviceTier: "standard_only",
	fallbacks: [],
};

const model: Model<"anthropic-messages"> = {
	id: "claude-opus-5-5",
	name: "Claude Opus",
	api: "anthropic-messages",
	provider: "anthropic",
	baseUrl: "https://api.anthropic.com",
	reasoning: true,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 200_000,
	maxTokens: 8_192,
};

const context = { messages: [] } as unknown as TranscriptContext;

describe("Anthropic native stream policy", () => {
	test("registered custom provider preserves cache markers before network", async () => {
		const native = await loadNativeAnthropic();
		const agentDir = mkdtempSync(join(tmpdir(), "omo-registered-cache-"));
		let provider: Provider | undefined;
		const pi = {
			registerProvider: (registered: Provider) => { provider = registered; },
			unregisterProvider: () => {},
		} as unknown as ExtensionAPI;
		try {
			await loadManagedAnthropicProviders(pi, agentDir, async () => native);
			if (!provider) throw new Error("Managed provider missing");
			const model = provider.getModels().find((candidate) => candidate.id === "claude-opus-5-5");
			if (!model || model.type !== "chat") throw new Error("Managed chat model missing");
			let payload: Record<string, unknown> | undefined;
			const stream = provider.streamSimple(model, normalizeContext({ messages: [{ role: "user", content: "hello", timestamp: 1 }] }), {
				apiKey: "not-a-real-key",
				onPayload: (body) => {
					payload = body as Record<string, unknown>;
					throw new Error("capture-before-network");
				},
			});
			await stream.result();
			expect(model.provider).toBe("anthropic-api");
			expect(payload?.stream).toBe(true);
			const messages = payload?.messages as { content: { cache_control?: unknown }[] }[];
			const controls = messages.flatMap((message) => message.content.flatMap((block) => block.cache_control ? [block.cache_control] : []));
			expect(controls).toContainEqual({ type: "ephemeral" });
		} finally {
			rmSync(agentDir, { recursive: true, force: true });
		}
	});
	test("overrides policy options and preserves caller request identity", () => {
		const signal = new AbortController().signal;
		const onPayload = () => undefined;
		const onResponse = () => undefined;
		const headers = { "x-test": "value" };
		const extraBody = { service_tier: "caller", custom_field: "kept" };
		const options: SimpleStreamOptions = {
			apiKey: "secret-from-caller",
			signal,
			headers,
			onPayload,
			onResponse,
			reasoning: "high",
			sessionId: "session-1",
			timeoutMs: 1,
			maxRetries: 3,
			maxRetryDelayMs: 9,
			cacheRetention: "none",
			extraBody,
		};
		let captured: { model: Model<"anthropic-messages">; context: TranscriptContext; options?: SimpleStreamOptions } | undefined;
		const fake: StreamFunction<"anthropic-messages"> = (receivedModel, receivedContext, receivedOptions) => {
			captured = { model: receivedModel, context: receivedContext, options: receivedOptions };
			return { [Symbol.asyncIterator]: async function* () {} } as never;
		};

		const stream = createAnthropicStream(policy, fake);
		stream(model, context, options);

		expect(captured?.model).toBe(model);
		expect(captured?.context).toBe(context);
		expect(captured?.options).toMatchObject({
			apiKey: "secret-from-caller",
			signal,
			headers,
			onPayload,
			onResponse,
			reasoning: "high",
			sessionId: "session-1",
			timeoutMs: 123_000,
			maxRetries: 0,
			maxRetryDelayMs: 2_500,
			cacheRetention: "long",
			extraBody: { service_tier: "standard_only", custom_field: "kept" },
		});
		expect(captured?.options).not.toBe(options);
		expect(captured?.options?.extraBody).not.toBe(extraBody);
		expect(options.extraBody).toBe(extraBody);
	});

	test("managed adapter tolerates stream implementations without result eagerly", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-stream-stub-"));
		try {
			const fake: StreamFunction<"anthropic-messages"> = () => ({
				[Symbol.asyncIterator]: async function* () {},
			} as never);
			const stream = createAnthropicStream(policy, fake, dir)(model, context);
			expect(stream).toBeDefined();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("uses default policy values and service tier wins over extra body", () => {
		const defaults: AnthropicPolicy = {
			...policy,
			cacheRetention: "short",
			timeoutMs: 300_000,
			maxRetries: 1,
			maxRetryDelayMs: 10_000,
			serviceTier: "auto",
		};
		const options = buildAnthropicOptions(defaults, { extraBody: { service_tier: "caller", custom: true } });
		expect(options).toMatchObject({
			timeoutMs: 300_000,
			maxRetries: 1,
			maxRetryDelayMs: 10_000,
			cacheRetention: "short",
			extraBody: { service_tier: "auto", custom: true },
		});
	});

	test("native builder captures none, short, and long cache-control before network", async () => {
		const native = await loadNativeAnthropic();
		const nativeModel = native.catalog.find((entry) => entry.id === "claude-opus-5-5");
		if (!nativeModel) throw new Error("native Anthropic fixture model is unavailable");
		const nativeContext: Context = {
			messages: [{ role: "user" as const, content: "cache capture sentinel", timestamp: Date.now() }],
		};
		for (const retention of ["none", "short", "long"] as const) {
			let payload: unknown;
			const sentinel = new Error("payload capture complete");
			const stream = native.streamSimple(nativeModel, nativeContext as unknown as TranscriptContext, {
				apiKey: "capture-only",
				cacheRetention: retention,
				onPayload(value) {
					payload = value;
					throw sentinel;
				},
			});
			const result = await stream.result();
			expect(result.stopReason).toBe("error");
			expect(result.errorMessage).toContain("payload capture complete");
			const params = payload as { messages?: Array<{ content?: Array<{ cache_control?: { type?: string; ttl?: string } }> }> };
			const controls = params.messages?.flatMap((message) =>
				(Array.isArray(message.content) ? message.content : []).flatMap((block) =>
					block.cache_control ? [block.cache_control] : [],
				),
			) ?? [];
			if (retention === "none") {
				expect(controls).toHaveLength(0);
			} else {
				expect(controls.length).toBeGreaterThan(0);
				expect(controls.every((control) => control.type === "ephemeral")).toBe(true);
				expect(controls.some((control) => control.ttl === "1h")).toBe(retention === "long");
			}
			expect(sentinel.message).toBe("payload capture complete");
		}
	});

	test("native stream capture preserves streaming request flag", async () => {
		const native = await loadNativeAnthropic();
		const nativeModel = native.catalog.find((entry) => entry.id === "claude-opus-5-5");
		if (!nativeModel) throw new Error("native Anthropic fixture model is unavailable");
		let payload: unknown;
		const sentinel = new Error("stream capture complete");
		const stream = native.streamSimple(nativeModel, {
			messages: [{ role: "user" as const, content: "stream capture sentinel", timestamp: Date.now() }],
		} as TranscriptContext, {
			apiKey: "capture-only",
			onPayload(value) {
				payload = value;
				throw sentinel;
			},
		});
		const result = await stream.result();
		expect(result.stopReason).toBe("error");
		expect(result.errorMessage).toContain("stream capture complete");
		expect(payload).toMatchObject({ stream: true });
		expect(sentinel.message).toBe("stream capture complete");
	});
});
