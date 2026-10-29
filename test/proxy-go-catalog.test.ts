import { expect, test } from "bun:test";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRegistry } from "../.host/senpi/dist/core/model-registry.js";
import { AuthStorage } from "../.host/senpi/dist/core/auth-storage.js";
import { GO_PROXY_APIS, installGoProxyRouting } from "../src/modules/proxy/go-routing.ts";
import { startGoProxyServer } from "../src/modules/proxy/go-server.ts";
import { writeProxyState } from "../src/modules/proxy/state.ts";
import type { ProxyServer } from "../src/modules/proxy/server.ts";
import type { AssistantMessage } from "@earendil-works/pi-ai";

const catalog = ModelRegistry.inMemory(AuthStorage.inMemory({
	"opencode-go": { type: "api_key", key: "catalog-fixture" },
})).getAll().filter((model) => model.provider === "opencode-go");
type NativeModel = (typeof catalog)[number];
type Behavior = "success" | "idle" | "truncated" | "error" | "length";

function frames(api: string, model: string, complete: boolean, length = false): string {
	const data = (value: unknown): string => {
		const event = api === "anthropic-messages" && typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"
			? `event: ${value.type}\n` : "";
		return `${event}data: ${JSON.stringify(value)}\n\n`;
	};
	switch (api) {
		case "openai-completions":
			return data({ id: "chatcmpl-fixture", object: "chat.completion.chunk", created: 1, model,
				choices: [{ index: 0, delta: { content: "ready" }, finish_reason: complete ? "stop" : null }],
				...(complete ? { usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } } : {}),
			}) + (complete ? "data: [DONE]\n\n" : "");
		case "anthropic-messages":
			return data({ type: "message_start", message: { id: "msg-fixture", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } })
				+ data({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } })
				+ data({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ready" } })
				+ (complete ? data({ type: "content_block_stop", index: 0 })
					+ data({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } })
					+ data({ type: "message_stop" }) : "");
		case "google-generative-ai":
			return data({ candidates: [{ index: 0, content: { role: "model", parts: [{ text: "ready" }] }, ...(complete ? { finishReason: "STOP" } : {}) }],
				usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } });
		case "openai-responses": {
			const item = { id: "msg-fixture", type: "message", status: "completed", role: "assistant", content: [{ type: "output_text", text: "ready", annotations: [] }] };
			return data({ type: "response.created", response: { id: "resp-fixture" } })
				+ data({ type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } })
				+ data({ type: "response.output_text.delta", output_index: 0, content_index: 0, item_id: item.id, delta: "ready" })
				+ (complete ? data({ type: "response.output_item.done", output_index: 0, item })
					+ data({ type: length ? "response.incomplete" : "response.completed", response: {
						id: "resp-fixture", object: "response", model, status: length ? "incomplete" : "completed",
						...(length ? { incomplete_details: { reason: "max_output_tokens" } } : {}),
						output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
					} }) : "");
		}
		default: throw new Error(`Uncovered native Go API: ${api}`);
	}
}

async function withNativeGateway(model: NativeModel, raw: boolean, behavior: Behavior, run: (result: AssistantMessage, requests: { path: string; headers: IncomingMessage["headers"] }[]) => void): Promise<void> {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-go-catalog-"));
	const requests: { path: string; headers: IncomingMessage["headers"] }[] = [];
	const upstream = createServer((req, res) => {
		requests.push({ path: req.url ?? "", headers: req.headers });
		void (async () => {
			for await (const _chunk of req) { /* Consume the native request before responding. */ }
			res.writeHead(200, { "content-type": "text/event-stream" });
			const complete = behavior === "success" || behavior === "length";
			res.write(frames(model.api, model.id, complete, behavior === "length"));
			if (behavior === "idle") return;
			if (behavior === "error") res.write(`data: ${JSON.stringify({ error: { type: "api_error", code: "provider_busy", message: "provider busy" } })}\n\n`);
			res.end();
		})().catch((error: unknown) => res.destroy(error instanceof Error ? error : undefined));
	});
	let proxy: ProxyServer | undefined;
	const originalFetch = globalThis.fetch;
	try {
		const listening = once(upstream, "listening");
		upstream.listen(0, "127.0.0.1");
		await listening;
		const address = upstream.address();
		if (!address || typeof address === "string") throw new Error("Catalog upstream did not bind");
		proxy = await startGoProxyServer({
			port: 0, upstream: `http://127.0.0.1:${address.port}/inference/go`, key: "must-not-replace-caller",
			retry: { backoffMs: 0, idleTimeoutMs: 30 }, auxiliaryRetry: { idleTimeoutMs: 30 },
		});
		writeProxyState({ pid: process.pid, port: proxy.port, startedAt: new Date(0).toISOString(),
			url: `http://127.0.0.1:${proxy.port}`, protocols: GO_PROXY_APIS }, agentDir, "opencode-go");
		const registry = ModelRegistry.inMemory(AuthStorage.inMemory({
			"opencode-go": { type: "api_key", key: "catalog-fixture" },
		}));
		const before = registry.getAll();
		installGoProxyRouting(registry.modelRuntime, agentDir);
		// A routing regression must fail locally, never call the real service.
		globalThis.fetch = Object.assign((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
			const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
			if (url.hostname !== "127.0.0.1") return Promise.reject(new Error(`Native request escaped the fixture: ${url.origin}`));
			return originalFetch(input, init);
		}, { preconnect: originalFetch.preconnect });
		const context = { messages: [{ role: "user" as const, content: "Say ready.", timestamp: 0 }] };
		const options = { apiKey: "catalog-fixture", sessionId: "catalog-session", maxTokens: 32, signal: AbortSignal.timeout(5_000) };
		const stream = raw ? registry.modelRuntime.stream(model, context, options) : registry.modelRuntime.streamSimple(model, context, options);
		run(await stream.result(), requests);
		expect(registry.getAll()).toEqual(before);
	} finally {
		globalThis.fetch = originalFetch;
		await proxy?.close();
		upstream.closeAllConnections();
		await new Promise<void>((resolve) => upstream.close(() => resolve()));
		rmSync(agentDir, { recursive: true, force: true });
	}
}

test("every installed Go API has an explicitly supported gateway protocol", () => {
	expect([...new Set(catalog.map((model) => model.api))].sort()).toEqual([...GO_PROXY_APIS].sort());
});

for (const model of catalog) {
	for (const raw of [false, true]) {
		test(`${model.id} completes through the native ${raw ? "raw" : "simple"} ${model.api} adapter`, async () => {
			await withNativeGateway(model, raw, "success", (result, requests) => {
				expect(result.stopReason).toBe("stop");
				expect(result.content.some((part) => part.type === "text" && part.text === "ready")).toBe(true);
				expect(result.usage.totalTokens).toBeGreaterThan(0);
				expect(requests).toHaveLength(1);
				const request = requests[0];
				expect(request?.headers["x-opencode-session"]).toBe("catalog-session");
				expect(request?.headers["x-omo-go-timeout-profile"]).toBeUndefined();
				if (model.api === "anthropic-messages") {
					expect(request?.path).toBe("/inference/go/anthropic/v1/messages?beta=true");
					expect(request?.headers["x-api-key"]).toBe("catalog-fixture");
				} else if (model.api === "google-generative-ai") {
					expect(request?.path).toBe(`/inference/go/google/v1beta/models/${model.id}:streamGenerateContent?alt=sse`);
					expect(request?.headers["x-goog-api-key"]).toBe("catalog-fixture");
				} else {
					expect(request?.path).toBe(`/inference/go/openai/v1/${model.api === "openai-responses" ? "responses" : "chat/completions"}`);
					expect(request?.headers.authorization).toBe("Bearer catalog-fixture");
				}
			});
		});
	}
}

for (const api of GO_PROXY_APIS) {
	for (const behavior of ["idle", "truncated", "error"] as const) {
		test(`${api} reports ${behavior} after output without replay`, async () => {
			const model = catalog.find((candidate) => candidate.api === api);
			if (!model) throw new Error(`Native Go model missing for ${api}`);
			await withNativeGateway(model, false, behavior, (result, requests) => {
				expect(result.stopReason).toBe("error");
				expect(requests).toHaveLength(1);
				if (behavior === "idle" && api !== "google-generative-ai") expect(result.errorMessage).toContain("upstream_timeout");
			});
		});
	}
}

test("Responses preserves a native token-limit completion instead of reporting an outage", async () => {
	const model = catalog.find((candidate) => candidate.api === "openai-responses");
	if (!model) throw new Error("Native Go Responses model missing");
	await withNativeGateway(model, false, "length", (result) => expect(result.stopReason).toBe("length"));
});
