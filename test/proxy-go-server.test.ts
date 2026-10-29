import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startGoProxyServer } from "../src/modules/proxy/go-server.ts";
import { AuthStorage } from "../.host/senpi/dist/core/auth-storage.js";
import { ModelRegistry } from "../.host/senpi/dist/core/model-registry.js";

async function body(req: IncomingMessage): Promise<Buffer> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	return Buffer.concat(chunks);
}

async function listen(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ url: string; server: Server; close(): Promise<void> }> {
	const server = createServer(handler);
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			server.off("error", reject);
			resolve();
		});
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("fixture did not bind");
	return {
		url: `http://127.0.0.1:${address.port}`,
		server,
		close: () => new Promise<void>((resolve) => {
			server.close(() => resolve());
			server.closeAllConnections();
		}),
	};
}

async function fixture(
	handler: (req: IncomingMessage, res: ServerResponse) => void,
	run: (url: string) => Promise<void>,
	options: { key?: string; agentDir?: string; retry?: { attempts?: number; backoffMs?: number; firstResponseTimeoutMs?: number; idleTimeoutMs?: number }; auxiliaryRetry?: { attempts?: number; firstResponseTimeoutMs?: number } } = {},
): Promise<void> {
	const upstream = await listen(handler);
	const proxy = await startGoProxyServer({
		port: 0,
		upstream: `${upstream.url}/inference/go`,
		key: "test-key",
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

test("forwards raw request, query, caller headers and upstream prefix", async () => {
	const bytes = Buffer.from([0, 255, 1, 10]);
	await fixture((req, res) => {
		void body(req).then((received) => {
			expect(req.url).toBe("/inference/go/openai/v1/responses?stream=true");
			expect(req.headers.authorization).toBe("Bearer caller");
			expect(req.headers["x-opencode-session"]).toBe("session-1");
			expect(req.headers["user-agent"]).toBe("OpenCode-test");
			expect(received).toEqual(bytes);
			res.writeHead(201, { "content-type": "application/json" });
			res.end('{"ok":true}');
		});
	}, async (url) => {
		const response = await fetch(`${url}/v1/responses?stream=true`, {
			method: "POST",
			headers: { authorization: "Bearer caller", "x-opencode-session": "session-1", "user-agent": "OpenCode-test" },
			body: bytes,
		});
		expect(response.status).toBe(201);
		expect(await response.text()).toBe('{"ok":true}');
	});
});

test("uses Go-specific key override then standard key fallback", async () => {
	const priorGo = process.env.OPENCODE_GO_API_KEY;
	const priorStandard = process.env.OPENCODE_API_KEY;
	try {
		for (const [goKey, standardKey, expected] of [
			["go-env", "standard-env", "Bearer go-env"],
			[undefined, "standard-env", "Bearer standard-env"],
		] as const) {
			if (goKey) process.env.OPENCODE_GO_API_KEY = goKey;
			else delete process.env.OPENCODE_GO_API_KEY;
			if (standardKey) process.env.OPENCODE_API_KEY = standardKey;
			else delete process.env.OPENCODE_API_KEY;
			let authorization: string | undefined;
			await fixture((_req, res) => {
				authorization = _req.headers.authorization;
				res.end("{}");
			}, async (url) => {
				await fetch(`${url}/v1/models`);
				expect(authorization).toBe(expected);
			}, { key: undefined });
		}
	} finally {
		if (priorGo === undefined) delete process.env.OPENCODE_GO_API_KEY;
		else process.env.OPENCODE_GO_API_KEY = priorGo;
		if (priorStandard === undefined) delete process.env.OPENCODE_API_KEY;
		else process.env.OPENCODE_API_KEY = priorStandard;
	}
});

test("uses stored Go credential after both environment keys are absent", async () => {
	const priorGo = process.env.OPENCODE_GO_API_KEY;
	const priorStandard = process.env.OPENCODE_API_KEY;
	const agentDir = mkdtempSync(join(tmpdir(), "omo-go-proxy-test-"));
	delete process.env.OPENCODE_GO_API_KEY;
	delete process.env.OPENCODE_API_KEY;
	writeFileSync(join(agentDir, "auth.json"), JSON.stringify({ "opencode-go": { api_key: "stored-key" } }));
	try {
		let authorization: string | undefined;
		await fixture((_req, res) => {
			authorization = _req.headers.authorization;
			res.end("{}");
		}, async (url) => {
			await fetch(`${url}/v1/models`);
			expect(authorization).toBe("Bearer stored-key");
		}, { key: undefined, agentDir });
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
		if (priorGo === undefined) delete process.env.OPENCODE_GO_API_KEY;
		else process.env.OPENCODE_GO_API_KEY = priorGo;
		if (priorStandard === undefined) delete process.env.OPENCODE_API_KEY;
		else process.env.OPENCODE_API_KEY = priorStandard;
	}
});

test("uses provider health and rejects non-v1 routes", async () => {
	let upstreamCalls = 0;
	await fixture((_req, res) => {
		upstreamCalls += 1;
		res.end("{}");
	}, async (url) => {
		expect(await (await fetch(`${url}/healthz`)).json()).toMatchObject({ ok: true, model: "opencode-go" });
		expect((await fetch(`${url}/anything`)).status).toBe(404);
		expect((await fetch(`${url}/unsupported/v1/messages`)).status).toBe(404);
		expect((await fetch(`${url}/unsupported/v1/models`)).status).toBe(404);
		expect(upstreamCalls).toBe(0);
	});
});

for (const route of [
	{ path: "/anthropic/v1/messages?beta=true", upstream: "/anthropic/v1/messages?beta=true", header: "x-api-key", terminal: 'event: message_stop\ndata: {"type":"message_stop"}\n\n' },
	{ path: "/google/v1beta/models/gemini-4-argon-contributor:streamGenerateContent?alt=sse", upstream: "/google/v1beta/models/gemini-4-argon-contributor:streamGenerateContent?alt=sse", header: "x-goog-api-key", terminal: 'data: {"candidates":[{"finishReason":"STOP"}]}\n\n' },
	{ path: "/openai/v1/responses", upstream: "/openai/v1/responses", header: "authorization", terminal: 'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n' },
]) {
	test(`preserves native ${route.header} auth and terminal frames on ${route.path}`, async () => {
		let receivedPath: string | undefined;
		let receivedAuth: string | string[] | undefined;
		let receivedBearer: string | undefined;
		await fixture((req, res) => {
			receivedPath = req.url;
			receivedAuth = req.headers[route.header];
			receivedBearer = req.headers.authorization;
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.end(route.terminal);
		}, async (url) => {
			const response = await fetch(`${url}${route.path}`, {
				method: "POST", headers: { [route.header]: "caller-key" }, body: "{}",
			});
			expect(response.status).toBe(200);
			expect(await response.text()).toBe(route.terminal);
			expect(receivedPath).toBe(`/inference/go${route.upstream}`);
			expect(receivedAuth).toBe("caller-key");
			if (route.header !== "authorization") expect(receivedBearer).toBeUndefined();
		});
	});
	test(`preserves account throttles without retry on ${route.path}`, async () => {
		let requests = 0;
		await fixture((_req, res) => {
			requests++;
			res.writeHead(429, { "content-type": "application/json", "retry-after": "17" });
			res.end('{"error":{"message":"quota exhausted","code":"rate_limit"}}');
		}, async (url) => {
			const response = await fetch(`${url}${route.path}`, {
				method: "POST", headers: { [route.header]: "caller-key" }, body: "{}",
			});
			expect(response.status).toBe(429);
			expect(response.headers.get("retry-after")).toBe("17");
			expect(await response.json()).toMatchObject({ error: { code: "rate_limit" } });
			expect(requests).toBe(1);
		}, { key: "" });
	});
}

test("retries transient status and initial SSE error, but preserves authorization throttles", async () => {
	let call = 0;
	await fixture((_req, res) => {
		call += 1;
		if (call === 1) {
			res.writeHead(503);
			res.end("busy");
		} else {
			res.end("recovered");
		}
	}, async (url) => {
		expect(await (await fetch(`${url}/v1/models`)).text()).toBe("recovered");
		expect(call).toBe(2);
	});

	for (const status of [401, 403, 429]) {
		let calls = 0;
		await fixture((_req, res) => {
			calls += 1;
			res.writeHead(status, { "retry-after": "17", "content-type": "application/json" });
			res.end('{"error":{"message":"denied"}}');
		}, async (url) => {
			const response = await fetch(`${url}/v1/models`);
			expect(response.status).toBe(status);
			expect(response.headers.get("retry-after")).toBe("17");
			expect((await response.json() as { error: { code: string } }).error.code).toBe("upstream_error");
			expect(calls).toBe(1);
		});
	}
});

test("retries a complete initial SSE error before committing output", async () => {
	let calls = 0;
	await fixture((_req, res) => {
		calls += 1;
		res.writeHead(200, { "content-type": "text/event-stream" });
		if (calls === 1) res.end("event: error\ndata: {\"error\":{\"message\":\"transient\"}}\n\n");
		else res.end("data: [DONE]\n\n");
	}, async (url) => {
		const response = await fetch(`${url}/v1/chat/completions`);
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("data: [DONE]\n\n");
		expect(calls).toBe(2);
	});
});

test("relays UTF-8 SSE and fails a truncated stream without clean success", async () => {
	await fixture((_req, res) => {
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.end('data: {"choices":[{"delta":{"content":"こんにちは"}}]}\n\ndata: [DONE]\n\n');
	}, async (url) => {
		const response = await fetch(`${url}/v1/chat/completions`);
		expect(await response.text()).toContain("こんにちは");
	});
	await fixture((_req, res) => {
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.write('data: {"choices":[{"delta":{"content":"partial"}}]}');
		res.socket?.end();
	}, async (url) => {
		const response = await fetch(`${url}/v1/chat/completions`);
		expect(response.status).toBe(502);
		expect(await response.json()).toMatchObject({ error: { code: "upstream_timeout" } });
	}, { retry: { attempts: 1 } });
});

test("preserves split SSE frames and UTF-8 bytes until each frame is complete", async () => {
	const expected = "data: {\"choices\":[{\"delta\":{\"content\":\"こんにちは\"}}]}\n\ndata: [DONE]\n\n";
	const bytes = Buffer.from(expected);
	await fixture((_req, res) => {
		res.writeHead(200, { "content-type": "text/event-stream" });
		const split = bytes.indexOf(Buffer.from("に")) + 1;
		res.write(bytes.subarray(0, split));
		res.end(bytes.subarray(split));
	}, async (url) => {
		const response = await fetch(`${url}/v1/chat/completions`);
		expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
	});
});

test("preserves Responses completion and token limits while failing failed events", async () => {
	for (const terminal of ["response.completed", "response.failed", "response.incomplete"]) {
		await fixture((_req, res) => {
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.end(`event: ${terminal}\ndata: {"type":"${terminal}"}\n\n`);
		}, async (url) => {
			const response = await fetch(`${url}/v1/responses`);
			if (terminal !== "response.failed") {
				expect(response.status).toBe(200);
				expect(await response.text()).toContain(terminal);
			} else {
				expect(response.status).toBe(502);
				expect(await response.json()).toMatchObject({
					error: { code: "upstream_error" },
				});
			}
		});
	}
});

test("absolute pre-data deadline retries despite heartbeat comments", async () => {
	let calls = 0;
	await fixture((_req, res) => {
		calls += 1;
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.flushHeaders();
		const interval = setInterval(() => res.write(":\n\n"), 5);
		res.once("close", () => clearInterval(interval));
	}, async (url) => {
		const response = await fetch(`${url}/v1/chat/completions`);
		expect(response.status).toBe(502);
		expect(await response.json()).toMatchObject({ error: { code: "upstream_timeout" } });
		expect(calls).toBe(2);
	}, { retry: { attempts: 2, backoffMs: 0, firstResponseTimeoutMs: 30 } });
});

test("bounds an unterminated SSE comment before it can grow without limit", async () => {
	await fixture((_req, res) => {
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.write(`:${"x".repeat(70 * 1024)}`);
	}, async (url) => {
		const response = await fetch(`${url}/v1/chat/completions`);
		expect(response.status).toBe(502);
		expect(await response.json()).toMatchObject({ error: { code: "upstream_timeout" } });
	}, { retry: { attempts: 1 } });
});

test("preserves plain-text 401 and 429 error bodies and status", async () => {
	for (const status of [401, 429]) {
		await fixture((_req, res) => {
			res.writeHead(status, { "content-type": "text/plain", "retry-after": "9" });
			res.end("provider says no");
		}, async (url) => {
			const response = await fetch(`${url}/v1/models`);
			expect(response.status).toBe(status);
			expect(response.headers.get("retry-after")).toBe("9");
			expect(await response.text()).toBe("provider says no");
		});
	}
});

test("client cancellation aborts upstream before another attempt", async () => {
	let requests = 0;
	let upstreamClosed!: () => void;
	const closed = new Promise<void>((resolve) => { upstreamClosed = resolve; });
	let resolveHeaders!: () => void;
	const headers = new Promise<void>((resolve) => { resolveHeaders = resolve; });
	await fixture((_req, res) => {
		requests += 1;
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.flushHeaders();
		resolveHeaders();
		res.once("close", upstreamClosed);
		res.write(":\n\n");
	}, async (url) => {
		const controller = new AbortController();
		const fetching = fetch(`${url}/v1/chat/completions`, { signal: controller.signal }).catch(() => undefined);
		await headers;
		controller.abort();
		const response = await fetching;
		await response?.body?.cancel();
		await closed;
		expect(requests).toBe(1);
	}, { retry: { attempts: 3, backoffMs: 0 } });
});

test("cancellation during backoff prevents another upstream attempt", async () => {
	let calls = 0;
	let retryableReceived!: () => void;
	const firstAttemptComplete = new Promise<void>((resolve) => { retryableReceived = resolve; });
	await fixture((_req, res) => {
		calls += 1;
		res.writeHead(503);
		res.end("retry");
		retryableReceived();
	}, async (url) => {
		const controller = new AbortController();
		const request = fetch(`${url}/v1/models`, { signal: controller.signal }).catch(() => undefined);
		await firstAttemptComplete;
		controller.abort();
		await request;
		expect(calls).toBe(1);
	}, { retry: { attempts: 3, backoffMs: 10_000 } });
});

test("bounds silence before headers and while reading an error body", async () => {
	for (const status of [undefined, 503]) {
		let calls = 0;
		await fixture((_req, res) => {
			calls++;
			if (status) {
				res.writeHead(status, { "content-type": "application/json" });
				res.flushHeaders();
				res.write('{"error":');
			}
		}, async (url) => {
			const response = await fetch(`${url}/v1/chat/completions`, { signal: AbortSignal.timeout(1_000) });
			expect(response.status).toBe(502);
			expect(await response.json()).toMatchObject({ error: { code: "upstream_timeout" } });
			expect(calls).toBe(2);
		}, { retry: { attempts: 2, firstResponseTimeoutMs: 30 } });
	}
});

test("preserves an initial SSE provider error code when attempts are exhausted", async () => {
	await fixture((_req, res) => {
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.end('data: {"error":{"message":"capacity","code":"capacity_exceeded"}}\n\n');
	}, async (url) => {
		const response = await fetch(`${url}/v1/chat/completions`);
		expect(response.status).toBe(502);
		expect(await response.json()).toMatchObject({ error: { code: "capacity_exceeded" } });
	}, { retry: { attempts: 1 } });
});

test("never replays a stream after reasoning output", async () => {
	let calls = 0;
	await fixture((_req, res) => {
		calls++;
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.end('data: {"choices":[{"delta":{"reasoning_content":"thinking"}}]}\n\ndata: {"error":{"code":"overloaded","message":"busy"}}\n\n');
	}, async (url) => {
		const response = await fetch(`${url}/v1/chat/completions`);
		const text = await response.text();
		expect(text).toContain('"reasoning_content":"thinking"');
		expect(text).toContain('"code":"overloaded"');
		expect(calls).toBe(1);
	});
});

test("returns a coded SSE error without replay when output goes idle", async () => {
	let calls = 0;
	await fixture((_req, res) => {
		calls++;
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.write('data: {"choices":[{"delta":{"reasoning_content":"thinking"}}]}\n\n');
	}, async (url) => {
		const response = await fetch(`${url}/v1/chat/completions`, { signal: AbortSignal.timeout(2_000) });
		const frames = (await response.text()).trim().split("\n\n").map((frame) => JSON.parse(frame.slice(6)));
		expect(frames[0].choices[0].delta.reasoning_content).toBe("thinking");
		expect(frames[1].error).toMatchObject({ code: "upstream_timeout", type: "proxy_upstream" });
		expect(calls).toBe(1);
	}, { retry: { idleTimeoutMs: 30 } });
});

test("returns a coded SSE error without replay when output ends prematurely", async () => {
	let calls = 0;
	await fixture((_req, res) => {
		calls++;
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.end('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n');
	}, async (url) => {
		const response = await fetch(`${url}/v1/chat/completions`);
		const frames = (await response.text()).trim().split("\n\n").map((frame) => JSON.parse(frame.slice(6)));
		expect(frames[0].choices[0].delta.content).toBe("partial");
		expect(frames[1].error).toMatchObject({ code: "upstream_incomplete", type: "proxy_upstream" });
		expect(calls).toBe(1);
	});
});

test("native GLM streaming receives the gateway timeout after reasoning", async () => {
	let calls = 0;
	await fixture((_req, res) => {
		calls++;
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.write('data: {"id":"chatcmpl-idle","object":"chat.completion.chunk","created":1,"model":"glm-5.3-flash","choices":[{"index":0,"delta":{"reasoning_content":"thinking"},"finish_reason":null}]}\n\n');
	}, async (url) => {
		const registry = ModelRegistry.inMemory(AuthStorage.inMemory({
			"opencode-go": { type: "api_key", key: "test-key" },
		}));
		const model = registry.find("opencode-go", "glm-5.3-flash");
		if (!model) throw new Error("Native GLM model is missing");
		const result = await registry.modelRuntime.streamSimple(
			{ ...model, baseUrl: `${url}/v1` }, { messages: [] }, { sessionId: "glm-idle-regression" },
		).result();
		expect(result.stopReason).toBe("error");
		expect(result.errorMessage).toContain("upstream_timeout");
		expect(calls).toBe(1);
	}, { retry: { idleTimeoutMs: 30 } });
});

test("retries a successful JSON response stalled before its first body byte", async () => {
	let calls = 0;
	await fixture((_req, res) => {
		calls++;
		res.writeHead(200, { "content-type": "application/json" });
		res.flushHeaders();
		if (calls === 2) res.end('{"recovered":true}');
	}, async (url) => {
		const response = await fetch(`${url}/v1/chat/completions`, { signal: AbortSignal.timeout(1_000) });
		expect(await response.json()).toEqual({ recovered: true });
		expect(calls).toBe(2);
	}, { retry: { firstResponseTimeoutMs: 30 } });
});

test("never retries permanent statuses even when their error bodies stall", async () => {
	for (const status of [401, 403, 429]) {
		let calls = 0;
		await fixture((_req, res) => {
			calls++;
			res.writeHead(status, { "content-type": "application/json", "retry-after": "17" });
			res.flushHeaders();
			res.write('{"error":');
		}, async (url) => {
			const response = await fetch(`${url}/v1/chat/completions`, { signal: AbortSignal.timeout(1_000) });
			expect(response.status).toBe(status);
			expect(response.headers.get("retry-after")).toBe("17");
			expect(await response.json()).toMatchObject({ error: { code: "upstream_timeout" } });
			expect(calls).toBe(1);
		}, { retry: { firstResponseTimeoutMs: 30 } });
	}
});

test("preserves Retry-After when a permanent SSE error becomes JSON", async () => {
	let calls = 0;
	await fixture((_req, res) => {
		calls++;
		res.writeHead(429, { "content-type": "text/event-stream", "retry-after": "17" });
		res.end('data: {"error":{"code":"rate_limit","message":"busy"}}\n\n');
	}, async (url) => {
		const response = await fetch(`${url}/v1/chat/completions`);
		expect(response.status).toBe(429);
		expect(response.headers.get("retry-after")).toBe("17");
		expect(await response.json()).toMatchObject({ error: { code: "rate_limit" } });
		expect(calls).toBe(1);
	});
});

for (const auxiliary of [false, true]) {
	test(`${auxiliary ? "auxiliary compaction waits" : "normal turns fail promptly"} for a slow first response`, async () => {
		let calls = 0;
		await fixture((req, res) => {
			calls++;
			expect(req.headers["x-omo-go-timeout-profile"]).toBeUndefined();
			const timer = setTimeout(() => {
				res.writeHead(200, { "content-type": "text/event-stream" });
				res.end("data: [DONE]\n\n");
			}, 60);
			res.once("close", () => clearTimeout(timer));
		}, async (url) => {
			const response = await fetch(`${url}/v1/chat/completions`, {
				headers: auxiliary ? { "x-omo-go-timeout-profile": "auxiliary" } : {},
				signal: AbortSignal.timeout(2_000),
			});
			expect(response.status).toBe(auxiliary ? 200 : 502);
			if (auxiliary) expect(await response.text()).toBe("data: [DONE]\n\n");
			else expect(await response.json()).toMatchObject({ error: { code: "upstream_timeout" } });
			expect(calls).toBe(1);
		}, { retry: { attempts: 1, firstResponseTimeoutMs: 20 }, auxiliaryRetry: { attempts: 1, firstResponseTimeoutMs: 300 } });
	});
}
