import { expect, test } from "bun:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { ModelRegistry } from "../.host/senpi/dist/core/model-registry.js";
import { AuthStorage } from "../.host/senpi/dist/core/auth-storage.js";
import { generateSummaryMessage } from "../.host/senpi/dist/core/extensions/builtin/compaction/speculative-summary.js";
import { applyGoSessionHeader } from "../src/modules/proxy/session-header.ts";
import { installGoAuxiliaryPolicy } from "../src/modules/proxy/auxiliary.ts";

test("missing Go header receives the actual conversation identity", () => {
	const headers = {};
	applyGoSessionHeader(headers, "opencode-go", "conversation-a");
	expect(headers["x-opencode-session"]).toBe("conversation-a");
});

test("explicit Go identity survives regardless of header casing", () => {
	const headers = { "X-OpenCode-Session": "explicit-session" };
	applyGoSessionHeader(headers, "opencode-go", "conversation-b");
	expect(headers).toEqual({ "X-OpenCode-Session": "explicit-session" });
});

test("other providers do not receive a Go session header", () => {
	const headers = {};
	applyGoSessionHeader(headers, "opengateway", "conversation-a");
	expect(headers).toEqual({});
});

test("the native compaction generator sends session identity through the shared header hook", async () => {
	const received = [];
	const server = createServer((req, res) => {
		received.push(req.headers["x-opencode-session"]);
		expect(req.headers["x-omo-go-timeout-profile"]).toBe("auxiliary");
		if (req.headers["x-opencode-session"] !== "compaction-conversation") {
			res.writeHead(400, { "content-type": "application/json" });
			res.end(JSON.stringify({ error: { code: "MissingSessionID", message: "missing session" } }));
			return;
		}
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.end('data: {"id":"summary","object":"chat.completion.chunk","created":1,"model":"deepseek-v4.1-flash","choices":[{"index":0,"delta":{"content":"Summary ready."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
	});
	const listening = once(server, "listening");
	server.listen(0, "127.0.0.1");
	await listening;
	try {
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("Fixture did not bind");
		const registry = ModelRegistry.inMemory(AuthStorage.inMemory({ "opencode-go": { type: "api_key", key: "fixture-key" } }));
		installGoAuxiliaryPolicy(registry.modelRuntime);
		const native = registry.find("opencode-go", "deepseek-v4.1-flash");
		if (!native) throw new Error("Native Go model missing");
		const model = { ...native, baseUrl: `http://127.0.0.1:${address.port}/v1` };
		const result = await generateSummaryMessage({
			context: {
				modelRegistry: registry,
				prepareProviderRequest: async (messages) => ({
					messages,
					transformPayload: async (payload) => payload,
					transformHeaders: async (headers) => {
						applyGoSessionHeader(headers, model.provider, "compaction-conversation");
						return headers;
					},
				}),
			},
			messages: [{ role: "user", content: "Implement an addition function.", timestamp: 0 }],
			prompt: { system: "Summarize the coding task.", user: "Summarize the task in one sentence." },
			snapshot: { model, contextWindow: model.contextWindow },
			auth: { apiKey: "fixture-key" },
			maxDurationMs: 5_000,
			signal: AbortSignal.timeout(5_000),
		});
		expect(result?.stopReason).toBe("stop");
		expect(received).toEqual(["compaction-conversation"]);
		expect(result?.content.some((part) => part.type === "text" && part.text === "Summary ready.")).toBe(true);
	} finally {
		server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
	}
});
