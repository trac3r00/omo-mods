import { afterEach, describe, expect, test } from "bun:test";
import type { Context, TranscriptContext } from "@earendil-works/pi-ai";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadNativeAnthropic } from "../src/modules/anthropic/native.ts";
import { createAnthropicStream } from "../src/modules/anthropic/runtime.ts";
import { readApiRequestSummary } from "../src/modules/anthropic/metrics.ts";
import { parseAnthropicSetup } from "../src/modules/anthropic/config.ts";
import { AnthropicBudget } from "../src/modules/anthropic/budget.ts";

function successResponse(): Response {
	const events = [
		{ type: "message_start", message: { id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } },
		{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
		{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hello" } },
		{ type: "content_block_stop", index: 0 },
		{ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } },
		{ type: "message_stop" },
	];
	return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}

function setCap(dir: string, dailyUsd: number): void {
	const path = join(dir, "omo-mods", "usage");
	mkdirSync(path, { recursive: true });
	writeFileSync(join(path, "config.json"), JSON.stringify({ spendCap: { dailyUsd } }));
}

const directories: string[] = [];
const policy = parseAnthropicSetup({ id: "anthropic-integration", models: ["claude-opus-5-5"], maxRetries: 0 });

function agentDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "anthropic-request-integration-"));
	directories.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixtureContext(): TranscriptContext {
	return { messages: [{ role: "user", content: "native integration capture", timestamp: Date.now() }] } as Context as TranscriptContext;
}

describe("managed native Anthropic request integration", () => {
	test.each([400, 401, 429])("reconciles a definitive HTTP %i rejection to zero spend", async (status) => {
		const native = await loadNativeAnthropic();
		const model = native.catalog.find(({ id }) => id === "claude-opus-5-5");
		if (!model) throw new Error("Missing model");
		const dir = agentDir();
		setCap(dir, 10);
		const fetch = Object.assign(async () => new Response(JSON.stringify({
			type: "error", error: { type: "invalid_request_error", message: "fixture rejection" },
		}), { status, headers: { "content-type": "application/json" } }), { preconnect: globalThis.fetch.preconnect });
		const result = await createAnthropicStream(policy, native.streamSimple, dir)(model, fixtureContext(), { apiKey: "capture-only", fetch }).result();
		expect(result.stopReason).toBe("error");
		const budget = new AnthropicBudget({ agentDir: dir, limits: { dailyUsd: 10 } });
		try {
			expect(budget.settledEntries()).toMatchObject([{ actualUsd: 0 }]);
			expect(budget.reserve({ requestId: "probe", estimateUsd: 10, timestamp: Date.now(), provider: policy.id, model: model.id })).toMatchObject({ admitted: true });
		} finally { budget.close(); }
	});
	test("retains uncertain dispatch reservations after cancellation", async () => {
		const native = await loadNativeAnthropic();
		const model = native.catalog.find(({ id }) => id === "claude-opus-5-5");
		if (!model) throw new Error("Missing model");
		const dir = agentDir();
		setCap(dir, 10);
		const controller = new AbortController();
		let signalDispatch: () => void = () => {};
		const dispatched = new Promise<void>((resolve) => { signalDispatch = resolve; });
		const fetch = Object.assign(async (_input: RequestInfo | URL, init?: RequestInit) => {
			const signal = init?.signal;
			if (!signal) throw new Error("Missing request signal");
			return new Promise<Response>((_resolve, reject) => {
				signal.addEventListener("abort", () => reject(signal.reason), { once: true });
				signalDispatch();
			});
		}, { preconnect: globalThis.fetch.preconnect });
		const stream = createAnthropicStream(policy, native.streamSimple, dir)(model, fixtureContext(), { apiKey: "capture-only", fetch, signal: controller.signal });
		await dispatched;
		controller.abort();
		expect((await stream.result()).stopReason).toBe("aborted");
		expect(readApiRequestSummary(dir)).toMatchObject({ requests: 1, aborted: 1, httpAttempts: 1 });
		const budget = new AnthropicBudget({ agentDir: dir, limits: { dailyUsd: 10 } });
		try {
			expect(budget.reserve({ requestId: "probe", estimateUsd: 10, timestamp: Date.now(), provider: policy.id, model: model.id })).toMatchObject({ admitted: false });
		} finally { budget.close(); }
	}, 10_000);

	test("counts historical API spend but excludes subscription spend", async () => {
		const native = await loadNativeAnthropic();
		const model = native.catalog.find(({ id }) => id === "claude-opus-5-5");
		if (!model) throw new Error("Missing model");
		const dir = agentDir();
		setCap(dir, 5);
		mkdirSync(join(dir, "sessions"), { recursive: true });
		const at = Date.now();
		const message = (provider: string, cost: number, timestamp: number) => ({
			type: "message", message: { role: "assistant", provider, model: model.id, timestamp,
				usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: { total: cost } }, stopReason: "stop" },
		});
		writeFileSync(join(dir, "sessions", "history.jsonl"), [
			message("anthropic-subscription", 1000, at - 2),
			message("other-api", 5, at - 1),
		].map((entry) => JSON.stringify(entry)).join("\n") + "\n");
		let calls = 0;
		const fetch = Object.assign(async () => { calls++; return successResponse(); }, { preconnect: globalThis.fetch.preconnect });
		const result = await createAnthropicStream(policy, native.streamSimple, dir)(model, fixtureContext(), { apiKey: "capture-only", fetch }).result();
		expect(result.stopReason).toBe("error");
		expect(calls).toBe(0);
		expect(readApiRequestSummary(dir).blocked).toBe(1);
	});
	test("settles once for result-only consumers and memoizes result", async () => {
		const native = await loadNativeAnthropic();
		const model = native.catalog.find(({ id }) => id === "claude-opus-5-5");
		if (!model) throw new Error("Missing model");
		const dir = agentDir();
		setCap(dir, 10);
		const fetch = Object.assign(async () => successResponse(), { preconnect: globalThis.fetch.preconnect });
		const stream = createAnthropicStream(policy, native.streamSimple, dir)(model, fixtureContext(), { apiKey: "capture-only", fetch });
		const first = stream.result();
		expect(stream.result()).toBe(first);
		expect((await first).stopReason).toBe("stop");
		expect(readApiRequestSummary(dir)).toMatchObject({ requests: 1, successes: 1, httpAttempts: 1 });
		const budget = new AnthropicBudget({ agentDir: dir, limits: { dailyUsd: 10 } });
		try {
			expect(budget.settledEntries()).toHaveLength(1);
		} finally { budget.close(); }
	});

	test("settles iterator-only consumers without requiring result calls", async () => {
		const native = await loadNativeAnthropic();
		const model = native.catalog.find(({ id }) => id === "claude-opus-5-5");
		if (!model) throw new Error("Missing model");
		const dir = agentDir();
		setCap(dir, 10);
		const fetch = Object.assign(async () => successResponse(), { preconnect: globalThis.fetch.preconnect });
		const stream = createAnthropicStream(policy, native.streamSimple, dir)(model, fixtureContext(), { apiKey: "capture-only", fetch });
		for await (const _event of stream) { /* Consume native terminal event. */ }
		expect(readApiRequestSummary(dir)).toMatchObject({ requests: 1, successes: 1 });
	});

	test("counts native transport retries as attempts, not duplicate logical requests", async () => {
		const native = await loadNativeAnthropic();
		const model = native.catalog.find(({ id }) => id === "claude-opus-5-5");
		if (!model) throw new Error("Missing model");
		const dir = agentDir();
		let calls = 0;
		const fetch = Object.assign(async () => {
			calls++;
			return calls === 1
				? new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "fixture" } }), { status: 529, headers: { "content-type": "application/json", "retry-after": "0" } })
				: successResponse();
		}, { preconnect: globalThis.fetch.preconnect });
		const stream = createAnthropicStream({ ...policy, maxRetries: 1 }, native.streamSimple, dir)(model, fixtureContext(), { apiKey: "capture-only", fetch });
		expect((await stream.result()).stopReason).toBe("stop");
		expect(readApiRequestSummary(dir)).toMatchObject({ requests: 1, successes: 1, httpAttempts: 2 });
	}, 10_000);

	test("rejects corrupt cap configuration before dispatch", async () => {
		const native = await loadNativeAnthropic();
		const model = native.catalog.find(({ id }) => id === "claude-opus-5-5");
		if (!model) throw new Error("Missing model");
		const dir = agentDir();
		setCap(dir, 1);
		writeFileSync(join(dir, "omo-mods", "usage", "config.json"), "{");
		expect(() => createAnthropicStream(policy, native.streamSimple, dir)(model, fixtureContext(), { apiKey: "capture-only" })).toThrow();
	});
	test("budgets the caller-replaced serialized body and records blocked attempts without network", async () => {
		const native = await loadNativeAnthropic();
		const model = native.catalog.find(({ id }) => id === "claude-opus-5-5");
		if (!model) throw new Error("Anthropic fixture model unavailable");
		const dir = agentDir();
		await Bun.write(join(dir, "omo-mods", "usage", "config.json"), JSON.stringify({ spendCap: { dailyUsd: 0.000001 } }));
		let captured: unknown;
		const stream = createAnthropicStream(policy, native.streamSimple, dir)(model, fixtureContext(), {
			apiKey: "capture-only",
			onPayload(payload) {
				captured = payload;
				return { model: "caller-replacement", messages: [{ role: "user", content: "replacement body" }], max_tokens: 128_000 };
			},
		});
		const result = await stream.result();
		expect(result.stopReason).toBe("error");
		expect(captured).toMatchObject({ stream: true });
		const metrics = readApiRequestSummary(dir);
		expect(metrics).toMatchObject({ requests: 1, blocked: 1, httpAttempts: 0 });
	});

	test("counts injected native fetch calls and settles final streamed usage", async () => {
		const native = await loadNativeAnthropic();
		const model = native.catalog.find(({ id }) => id === "claude-opus-5-5");
		if (!model) throw new Error("Anthropic fixture model unavailable");
		const dir = agentDir();
		const fetch = (async () => new Response([
			'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_test","type":"message","role":"assistant","model":"claude-opus-5-5","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":10,"output_tokens":0,"cache_read_input_tokens":2,"cache_creation_input_tokens":4,"cache_creation":{"ephemeral_5m_input_tokens":1,"ephemeral_1h_input_tokens":3}}}}\n\n',
			'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
			'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hello"}}\n\n',
			'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
			'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":5}}\n\n',
			'event: message_stop\ndata: {"type":"message_stop"}\n\n',
		].join(""), { headers: { "content-type": "text/event-stream" } })) as unknown as typeof globalThis.fetch;
		let payloads = 0;
		const stream = createAnthropicStream(policy, native.streamSimple, dir)(model, fixtureContext(), {
			apiKey: "capture-only",
			fetch,
			onPayload(payload) { payloads++; return payload; },
		});
		const events = (async () => {
			const output = [];
			for await (const event of stream) output.push(event);
			return output;
		})();
		const result = await stream.result();
		await events;
		expect(result.stopReason).toBe("stop");
		expect(payloads).toBeGreaterThanOrEqual(1);
		expect(readApiRequestSummary(dir)).toMatchObject({
			requests: 1, successes: 1, httpAttempts: 1, inputTokens: 10,
			outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 4, cacheWrite1hTokens: 3,
		});
	});

	test("records payload-hook rejection before dispatch as a released request", async () => {
		const native = await loadNativeAnthropic();
		const model = native.catalog.find(({ id }) => id === "claude-opus-5-5");
		if (!model) throw new Error("Anthropic fixture model unavailable");
		const dir = agentDir();
		const stream = createAnthropicStream(policy, native.streamSimple, dir)(model, fixtureContext(), {
			apiKey: "capture-only",
			onPayload() { throw new Error("capture complete"); },
		});
		await stream.result();
		expect(readApiRequestSummary(dir)).toMatchObject({ requests: 1, errors: 1, httpAttempts: 0 });
	});
});
