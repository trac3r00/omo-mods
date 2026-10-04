import { expect, test } from "bun:test";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
	currentTier,
	parseModelPrices,
	PricingUnavailableError,
	type ModelPrice,
} from "../src/modules/proxy/pricing.ts";
import { gatedModelIds, startProxyServer } from "../src/modules/proxy/server.ts";

function scheduled(currentInput: number, nextInput: number | undefined, at = "2099-10-03T15:00:00Z"): Record<string, unknown> {
	return {
		provider: "sionic-ai",
		modelOwner: "deepseek",
		modelName: "deepseek-v4.1-flash-ultrafast",
		inputCostPerToken: 3e-7,
		outputCostPerToken: 1.2e-6,
		discountPercent: null,
		pricing: {
			current: {
				source: "SCHEDULE_FIXED",
				effectivePrice: { inputCostPerToken: currentInput, outputCostPerToken: currentInput * 4 },
				schedule: { ruleId: "rule-current", ruleType: "RECURRING", priceKind: "FIXED_PRICE" },
			},
			next: nextInput === undefined ? null : {
				source: "SCHEDULE_FIXED",
				effectivePrice: { inputCostPerToken: nextInput, outputCostPerToken: nextInput * 4 },
				schedule: { ruleId: "rule-next", ruleType: "RECURRING", priceKind: "FIXED_PRICE" },
				at,
			},
		},
	};
}

const peakPrices = (): Map<string, ModelPrice> => parseModelPrices({
	"sionic-ai/deepseek-v4.1-flash-ultrafast": scheduled(1.5e-7, 3e-8),
});
const listPrices = (): Map<string, ModelPrice> => parseModelPrices({
	"sionic-ai/deepseek-v4.1-flash-ultrafast": scheduled(3e-7, 3e-8),
});
const discountedPrices = (): Map<string, ModelPrice> => parseModelPrices({
	"sionic-ai/deepseek-v4.1-flash-ultrafast": scheduled(3e-8, 1.5e-7),
});

async function collect(req: IncomingMessage): Promise<Buffer> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	return Buffer.concat(chunks);
}

async function listen(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ server: Server; url: string; close(): Promise<void> }> {
	const server = createServer(handler);
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			server.off("error", reject);
			resolve();
		});
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("test server did not bind a TCP port");
	return {
		server,
		url: `http://127.0.0.1:${address.port}`,
		close: () => new Promise<void>((resolve) => {
			server.close(() => resolve());
			server.closeAllConnections();
		}),
	};
}

async function withServers(
	upstreamHandler: (req: IncomingMessage, res: ServerResponse) => void,
	run: (upstreamUrl: string) => Promise<void>,
	options: { key?: string; prices?: () => Promise<Map<string, ModelPrice>>; now?: () => number; gatedModels?: readonly string[]; retry?: { attempts?: number; backoffMs?: number; idleTimeoutMs?: number } } = {},
): Promise<void> {
	const upstream = await listen(upstreamHandler);
	const proxy = await startProxyServer({
		port: 0,
		upstream: upstream.url,
		key: "test-upstream-key",
		prices: async () => new Map(),
		...options,
		retry: { backoffMs: 0, ...options.retry },
	});
	try {
		await run(`http://${proxy.host}:${proxy.port}`);
	} finally {
		await proxy.close();
		await upstream.close();
	}
}

test("forwards method, path, raw body and caller headers, then returns upstream response", async () => {
	const bytes = Buffer.from([0, 255, 1, 10, 128]);
	await withServers((req, res) => {
		void collect(req).then((body) => {
			expect(req.method).toBe("PUT");
			expect(req.url).toBe("/v1/responses?stream=true&x=1");
			expect(req.headers.authorization).toBe("Bearer caller-key");
			expect(req.headers["content-type"]).toBe("application/octet-stream");
			expect(req.headers.accept).toBe("application/x-test");
			expect(body).toEqual(bytes);
			res.writeHead(201, { "content-type": "application/json", "x-upstream": "yes" });
			res.end('{"forwarded":true}');
		});
	}, async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/v1/responses?stream=true&x=1`, {
			method: "PUT",
			headers: {
				Authorization: "Bearer caller-key",
				"Content-Type": "application/octet-stream",
				Accept: "application/x-test",
			},
			body: bytes,
		});
		expect(response.status).toBe(201);
		expect(response.headers.get("x-upstream")).toBe("yes");
		expect(response.headers.get("content-type")).toBe("application/json");
		expect(await response.text()).toBe('{"forwarded":true}');
	});
});

test("injects the configured key and rejects requests when no key exists", async () => {
	let receivedAuthorization: string | undefined;
	await withServers((_req, res) => {
		receivedAuthorization = _req.headers.authorization;
		res.end("{}");
	}, async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/v1/models`);
		expect(response.status).toBe(200);
		expect(receivedAuthorization).toBe("Bearer test-upstream-key");
	}, { key: "test-upstream-key" });

	await withServers((_req, res) => res.end("{}"), async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/v1/models`);
		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({
			error: { message: "OpenGateway API key is not configured.", type: "proxy_auth", code: "missing_key" },
		});
	}, { key: "" });
});

test("forwards the peak window because it is still below list price", async () => {
	let upstreamCalls = 0;
	await withServers((_req, res) => {
		upstreamCalls += 1;
		res.end("ok");
	}, async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/v1/chat/completions`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ model: "deepseek/deepseek-v4.1-flash-ultrafast", messages: [] }),
		});
		expect(response.status).toBe(200);
		expect(upstreamCalls).toBe(1);
	}, { prices: async () => peakPrices(), now: () => Date.parse("2099-10-03T14:00:00Z") });
});

test("refuses scheduled models at list price with retry timing without calling upstream", async () => {
	let upstreamCalls = 0;
	await withServers((_req, res) => {
		upstreamCalls += 1;
		res.end("{}");
	}, async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/v1/chat/completions`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ model: "deepseek/deepseek-v4.1-flash-ultrafast", messages: [] }),
		});
		expect(response.status).toBe(429);
		expect(response.headers.get("retry-after")).toBe("3600");
		const body = (await response.json()) as { error: Record<string, unknown> };
		expect(body.error.message).toMatch(/is not discounted right now \(list price\); the discount \(-90%\) starts at 2099-10-03T15:00:00Z \(\d{2}:\d{2} [^)]+\)\.$/);
		expect(body.error).toMatchObject({
			type: "proxy_pricing",
			code: "peak_pricing",
			model: "deepseek/deepseek-v4.1-flash-ultrafast",
			currentUsdPerMillion: 0.3,
			discountedUsdPerMillion: 0.03,
			nextChangeAt: "2099-10-03T15:00:00Z",
		});
		expect(upstreamCalls).toBe(0);
	}, { prices: async () => listPrices(), now: () => Date.parse("2099-10-03T14:00:00Z") });
});

test("forwards discounted scheduled prices and ungated models", async () => {
	let upstreamCalls = 0;
	await withServers((_req, res) => {
		upstreamCalls += 1;
		res.end("ok");
	}, async (proxyUrl) => {
		const discounted = await fetch(`${proxyUrl}/v1/chat/completions`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ model: "deepseek/deepseek-v4.1-flash-ultrafast" }),
		});
		expect(discounted.status).toBe(200);
		const ordinary = await fetch(`${proxyUrl}/v1/chat/completions`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ model: "unknown/model" }),
		});
		expect(ordinary.status).toBe(200);
		expect(upstreamCalls).toBe(2);
	}, { prices: async () => discountedPrices() });
});

test("fails closed for unknown tiers and unavailable model prices", async () => {
	let upstreamCalls = 0;
	await withServers((_req, res) => {
		upstreamCalls += 1;
		res.end("ok");
	}, async (proxyUrl) => {
		const unknown = await fetch(`${proxyUrl}/v1/messages`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ model: "deepseek/deepseek-v4.1-flash-ultrafast" }),
		});
		expect(unknown.status).toBe(503);
		expect((await unknown.json() as { error: { code: string } }).error.code).toBe("pricing_unknown");
	}, { prices: async () => parseModelPrices({
		"sionic-ai/deepseek-v4.1-flash-ultrafast": scheduled(3e-7, undefined),
	}) });
	expect(currentTier(peakPrices().values().next().value!)).toBe("normal");

	await withServers((_req, res) => {
		upstreamCalls += 1;
		res.end("ok");
	}, async (proxyUrl) => {
		const unavailable = await fetch(`${proxyUrl}/v1/chat/completions`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ model: "ordinary/model" }),
		});
		expect(unavailable.status).toBe(503);
		expect((await unavailable.json() as { error: { code: string } }).error.code).toBe("pricing_unavailable");
		const health = await fetch(`${proxyUrl}/healthz`);
		expect(health.status).toBe(200);
		expect(await health.json()).toEqual({ ok: true, model: "proxy", port: Number(new URL(proxyUrl).port), gatedModels: [] });
		const noModel = await fetch(`${proxyUrl}/v1/models`);
		expect(noModel.status).toBe(200);
		expect(upstreamCalls).toBe(1);
	}, { prices: async () => { throw new PricingUnavailableError("offline"); } });
});

test("health is local and lists scheduled ultrafast model ids", async () => {
	let upstreamCalls = 0;
	await withServers((_req, res) => {
		upstreamCalls += 1;
		res.end("upstream");
	}, async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/health`);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			ok: true,
			model: "proxy",
			port: Number(new URL(proxyUrl).port),
			gatedModels: ["sionic-ai/deepseek-v4.1-flash-ultrafast"],
		});
		expect(gatedModelIds(peakPrices())).toEqual(["sionic-ai/deepseek-v4.1-flash-ultrafast"]);
		expect(upstreamCalls).toBe(0);
	}, { prices: async () => peakPrices() });
});

const chatBody = JSON.stringify({ model: "ordinary/model", messages: [{ role: "user", content: "hi" }] });

test("replays a gateway 5xx with the identical body and relays the recovered answer", async () => {
	const bodies: string[] = [];
	await withServers((req, res) => {
		void collect(req).then((body) => {
			bodies.push(body.toString("utf8"));
			if (bodies.length === 1) {
				res.writeHead(500, { "content-type": "application/json" });
				res.end('{"error":{"message":"An internal error occurred while processing your request."}}');
				return;
			}
			res.writeHead(200, { "content-type": "application/json" });
			res.end('{"ok":true}');
		});
	}, async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: chatBody });
		expect(response.status).toBe(200);
		expect(await response.text()).toBe('{"ok":true}');
		expect(bodies).toEqual([chatBody, chatBody]);
	});
});

test("replays a stream whose first event is an error", async () => {
	let calls = 0;
	await withServers((req, res) => {
		void collect(req).then(() => {
			calls += 1;
			res.writeHead(200, { "content-type": "text/event-stream" });
			if (calls === 1) res.end('data: {"error":{"message":"An internal error occurred while processing your request."}}\n\n');
			else res.end('data: {"choices":[]}\n\ndata: [DONE]\n\n');
		});
	}, async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: chatBody });
		expect(response.status).toBe(200);
		expect(await response.text()).toBe('data: {"choices":[]}\n\ndata: [DONE]\n\n');
		expect(calls).toBe(2);
	});
});

const reasoning = (text: string): string => `data: {"choices":[{"index":0,"delta":{"reasoning_content":"${text}"}}]}`;
const answer = (text: string): string => `data: {"choices":[{"index":0,"delta":{"content":"${text}"}}]}`;
const finish = 'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}';
const midError = 'data: {"error":{"message":"An internal error occurred while processing your request."}}';

test("continues the same open stream when it fails after reasoning but before any answer", async () => {
	let calls = 0;
	await withServers((req, res) => {
		void collect(req).then(() => {
			calls += 1;
			res.writeHead(200, { "content-type": "text/event-stream" });
			if (calls === 1) res.end(`${reasoning("thinking")}\n\n${midError}\n\n`);
			else if (calls === 2) {
				// Cut the connection with the stream open (no chunked terminator).
				res.socket?.end();
			} else res.end(`${reasoning("fresh")}\n\n${answer("OK")}\n\n${finish}\n\ndata: [DONE]\n\n`);
		});
	}, async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: chatBody });
		expect(response.status).toBe(200);
		const text = await response.text();
		expect(text).toBe(`${reasoning("thinking")}\n\n${reasoning("fresh")}\n\n${answer("OK")}\n\n${finish}\n\ndata: [DONE]\n\n`);
		expect(text).not.toContain("internal error");
		expect(calls).toBe(3);
	});
});

test("never replays once answer text was relayed, and surfaces the failure", async () => {
	let calls = 0;
	await withServers((req, res) => {
		void collect(req).then(() => {
			calls += 1;
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.end(`${answer("partial")}\n\n${midError}\n\n`);
		});
	}, async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: chatBody });
		expect(await response.text()).toBe(`${answer("partial")}\n\n${midError}\n\n`);
		expect(calls).toBe(1);
	});
});

test("relays the last failure once attempts run out and never replays client errors", async () => {
	let calls = 0;
	await withServers((req, res) => {
		void collect(req).then(() => {
			calls += 1;
			res.writeHead(503, { "content-type": "application/json" });
			res.end(`{"attempt":${calls}}`);
		});
	}, async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: chatBody });
		expect(response.status).toBe(503);
		expect(await response.text()).toBe('{"attempt":2}');
		expect(calls).toBe(2);
	}, { retry: { attempts: 2 } });

	for (const status of [400, 429]) {
		let hits = 0;
		await withServers((req, res) => {
			void collect(req).then(() => {
				hits += 1;
				res.writeHead(status);
				res.end("no");
			});
		}, async (proxyUrl) => {
			const response = await fetch(`${proxyUrl}/v1/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: chatBody });
			expect(response.status).toBe(status);
			expect(hits).toBe(1);
		});
	}
});

test("answers 502 after repeated connection failures and abandons a silent upstream", async () => {
	const closed = await listen((_req, res) => res.end());
	const deadUrl = closed.url;
	await closed.close();
	const proxy = await startProxyServer({ port: 0, upstream: deadUrl, key: "k", prices: async () => new Map(), retry: { attempts: 2, backoffMs: 0 } });
	try {
		const response = await fetch(`http://${proxy.host}:${proxy.port}/v1/models`);
		expect(response.status).toBe(502);
		expect((await response.json() as { error: { code: string } }).error.code).toBe("upstream_unavailable");
	} finally {
		await proxy.close();
	}

	let calls = 0;
	await withServers((_req, _res) => {
		calls += 1; // never answers
	}, async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/v1/models`);
		expect(response.status).toBe(502);
		expect(calls).toBe(2);
	}, { retry: { attempts: 2, idleTimeoutMs: 50 } });
});

test("streams upstream response chunks before the upstream response ends", async () => {
	let releaseUpstream!: () => void;
	let upstreamEnded = false;
	const waitForRelease = new Promise<void>((resolve) => {
		releaseUpstream = resolve;
	});
	await withServers((_req, res) => {
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.flushHeaders();
		res.write("data: first\n\n");
		void waitForRelease.then(() => {
			upstreamEnded = true;
			res.end("data: second\n\n");
		});
	}, async (proxyUrl) => {
		const response = await fetch(`${proxyUrl}/v1/chat/completions`);
		const reader = response.body!.getReader();
		try {
			const first = await reader.read();
			expect(new TextDecoder().decode(first.value)).toContain("data: first");
			expect(upstreamEnded).toBe(false);
			releaseUpstream();
			const second = await reader.read();
			expect(new TextDecoder().decode(second.value)).toContain("data: second");
			expect((await reader.read()).done).toBe(true);
		} finally {
			releaseUpstream();
			reader.releaseLock();
		}
	});
});
