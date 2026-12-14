import { expect, test } from "bun:test";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureProxy } from "../src/modules/proxy/auto.ts";
import { readProxyState, writeProxyState } from "../src/modules/proxy/state.ts";
import { spawn } from "node:child_process";
import { startProxyServer, type ProxyServer } from "../src/modules/proxy/server.ts";
import { startGoProxyServer } from "../src/modules/proxy/go-server.ts";
import { parseModelPrices, PricingUnavailableError, type ModelPrice } from "../src/modules/proxy/pricing.ts";
import { applyGoSessionHeader } from "../src/modules/proxy/session-header.ts";
import { dropForeignThinking } from "../src/modules/proxy/foreign-thinking.ts";

test("a live proxy of another build is replaced; the same build or an unknown one is kept", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "proxy-build-"));
	// Stands in for a proxy started by an older omo-mods: a real process the replacement has to stop.
	const old = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
	const exited = new Promise((resolve) => old.once("exit", resolve));
	try {
		const oldState = { pid: old.pid ?? 0, port: 1, startedAt: "2026-11-23T00:00:00Z", url: "http://127.0.0.1:1", build: "old" };
		writeProxyState(oldState, agentDir);
		const keep = (build: string | null) => ensureProxy({ agentDir, build, spawnDetached: () => { throw new Error("must not spawn"); } });
		expect(await keep("old")).toMatchObject({ status: "running", pid: old.pid, started: false });
		expect(await keep(null)).toMatchObject({ status: "running", pid: old.pid, started: false });
		const spawned: string[][] = [];
		const result = await ensureProxy({ agentDir, build: "new", spawnDetached: (argv) => {
			spawned.push([...argv]);
			writeProxyState({ pid: process.pid, port: 2, startedAt: "2026-12-14T00:00:00Z", url: "http://127.0.0.1:2", build: "new" }, agentDir);
			return process.pid;
		} });
		await exited;
		expect(result).toEqual({ status: "running", url: "http://127.0.0.1:2", port: 2, pid: process.pid, started: true });
		expect(spawned).toHaveLength(1);
		expect(readProxyState(agentDir)?.build).toBe("new");
	} finally {
		old.kill();
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("a proxy start still waiting when the session ends stops waiting at once", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "proxy-abort-"));
	try {
		const session = new AbortController();
		const started = ensureProxy({ agentDir, spawnDetached: () => 4242, now: () => 0, signal: session.signal });
		session.abort();
		expect(await started).toEqual({ status: "unavailable", reason: "the session ended before the proxy came up" });
		const late = await ensureProxy({ agentDir, spawnDetached: () => { throw new Error("must not spawn after the session ended"); }, signal: session.signal });
		expect(late).toEqual({ status: "unavailable", reason: "the session ended before the proxy came up" });
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

type Kind = "go" | "gateway";
type Options = {
	key?: string;
	prices?: () => Promise<Map<string, ModelPrice>>;
	now?: () => number;
	retry?: { attempts?: number; backoffMs?: number; idleTimeoutMs?: number };
};
async function fixture(
	kind: Kind,
	handler: (request: Request) => Response | Promise<Response>,
	run: (url: string) => Promise<void>,
	options: Options = {},
): Promise<void> {
	const upstream = createServer((req, res) => {
		const abort = new AbortController();
		res.once("close", () => { if (!res.writableFinished) abort.abort(); });
		void (async () => {
			const chunks: Buffer[] = [];
			for await (const chunk of req) chunks.push(Buffer.from(chunk));
			const headers = new Headers();
			for (const [key, value] of Object.entries(req.headers)) {
				for (const part of Array.isArray(value) ? value : value === undefined ? [] : [value]) headers.append(key, part);
			}
			const response = await handler(new Request(`http://127.0.0.1${req.url}`, {
				method: req.method, headers, signal: abort.signal,
				...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
			}));
			response.headers.forEach((value, key) => res.setHeader(key, value));
			res.writeHead(response.status);
			const reader = response.body?.getReader();
			if (reader) {
				const cancel = () => { void reader.cancel(); };
				abort.signal.addEventListener("abort", cancel, { once: true });
				try {
					for (;;) {
						const next = await reader.read();
						if (next.done) break;
						res.write(next.value);
					}
				} finally {
					abort.signal.removeEventListener("abort", cancel);
					reader.releaseLock();
				}
			}
			res.end();
		})().catch((error: unknown) => res.destroy(error instanceof Error ? error : undefined));
	});
	let proxy: ProxyServer | undefined;
	try {
		await new Promise<void>((resolve, reject) => { upstream.once("error", reject); upstream.listen(0, "127.0.0.1", resolve); });
		const address = upstream.address();
		if (!address || typeof address === "string") throw new Error("Fixture listener did not bind");
		const shared = { port: 0, upstream: `http://127.0.0.1:${address.port}${kind === "go" ? "/fixture" : ""}`, key: "fixture-key", ...options, retry: { attempts: 2, backoffMs: 0, ...options.retry } };
		proxy = kind === "go"
			? await startGoProxyServer(shared)
			: await startProxyServer({ prices: async () => new Map(), ...shared });
		await run(`http://${proxy.host}:${proxy.port}`);
	} finally {
		await proxy?.close();
		upstream.closeAllConnections();
		await new Promise<void>((resolve) => upstream.close(() => resolve()));
	}
}
const request = (url: string, path: string, init?: RequestInit) => fetch(url + path, { ...init, signal: AbortSignal.timeout(2000) });
const sse = (text: string) => new Response(text, { headers: { "content-type": "text/event-stream" } });
const data = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const frames = (text: string): unknown[] => text.split("\n\n").filter(Boolean).map((block) => JSON.parse(block.split("\n").find((line) => line.startsWith("data:"))?.slice(5) ?? "null"));

test.each(["go", "gateway"] as const)("%s proxy preserves raw bytes, caller authentication, path, query and response status", async (kind) => {
	const bytes = new Uint8Array([0, 255, 1, 128]);
	let received: unknown;
	await fixture(kind, async (req) => {
		received = { method: req.method, path: new URL(req.url).pathname, query: new URL(req.url).search, auth: req.headers.get("authorization"), session: req.headers.get("x-opencode-session"), bytes: new Uint8Array(await req.arrayBuffer()) };
		return Response.json({ id: 42 }, { status: 201, headers: { "x-upstream": "kept" } });
	}, async (url) => {
		const response = await request(url, "/v1/responses?stream=true", { method: "PUT", body: bytes, headers: { authorization: "Bearer caller", "x-opencode-session": "s1" } });
		expect(response.status).toBe(201);
		expect(response.headers.get("x-upstream")).toBe("kept");
		expect(await response.json()).toEqual({ id: 42 });
		expect(received).toEqual({ method: "PUT", path: kind === "go" ? "/fixture/openai/v1/responses" : "/v1/responses", query: "?stream=true", auth: "Bearer caller", session: "s1", bytes });
	});
});

const protocols = [
	{ path: "/v1/chat/completions", upstream: "/openai/v1/chat/completions", header: "authorization", terminal: "data: [DONE]\n\n" },
	{ path: "/openai/v1/responses", upstream: "/openai/v1/responses", header: "authorization", terminal: 'event: response.incomplete\ndata: {"type":"response.incomplete"}\n\n' },
	{ path: "/anthropic/v1/messages?beta=true", upstream: "/anthropic/v1/messages", header: "x-api-key", terminal: 'event: message_stop\ndata: {"type":"message_stop"}\n\n' },
	{ path: "/google/v1beta/models/fixture:streamGenerateContent?alt=sse", upstream: "/google/v1beta/models/fixture:streamGenerateContent", header: "x-goog-api-key", terminal: 'data: {"candidates":[{"finishReason":"STOP"}]}\n\n' },
] as const;
for (const route of protocols) {
	test(`Go preserves ${route.header} and native terminal frames on ${route.path}`, async () => {
		let received: unknown;
		await fixture("go", (req) => {
			received = { path: new URL(req.url).pathname, auth: req.headers.get(route.header), profile: req.headers.get("x-omo-go-timeout-profile"), encoding: req.headers.get("accept-encoding") };
			return sse(route.terminal);
		}, async (url) => {
			const response = await request(url, route.path, { method: "POST", body: "{}", headers: { [route.header]: "caller-key", "x-omo-go-timeout-profile": "auxiliary" } });
			expect(response.status).toBe(200);
			expect(await response.text()).toBe(route.terminal);
			expect(received).toEqual({ path: `/fixture${route.upstream}`, auth: "caller-key", profile: null, encoding: "identity" });
		});
	});
}

test.each(["go", "gateway"] as const)("%s retries transient failures with an identical body before output", async (kind) => {
	const bodies: string[] = [];
	await fixture(kind, async (req) => {
		bodies.push(await req.text());
		return bodies.length === 1 ? new Response("", { status: 503 }) : Response.json({ recovered: true });
	}, async (url) => {
		const response = await request(url, "/v1/chat/completions", { method: "POST", body: '{"model":"fixture","messages":[]}' });
		expect(await response.json()).toEqual({ recovered: true });
		expect(bodies).toEqual(['{"model":"fixture","messages":[]}', '{"model":"fixture","messages":[]}']);
	});
});

for (const kind of ["go", "gateway"] as const) {
	test.each([401, 403, 429])(`${kind} preserves permanent status %s and Retry-After without replay`, async (status) => {
		let calls = 0;
		await fixture(kind, () => { calls++; return Response.json({ error: { code: "denied" } }, { status, headers: { "retry-after": "17" } }); }, async (url) => {
			const response = await request(url, "/v1/models");
			expect(response.status).toBe(status);
			expect(response.headers.get("retry-after")).toBe("17");
			expect(await response.json()).toMatchObject({ error: { code: "denied" } });
			expect(calls).toBe(1);
		});
	});
}

test("Go retries initial SSE errors, preserves UTF-8 frames and never replays committed output", async () => {
	let calls = 0;
	const output = data({ choices: [{ delta: { content: "fixture-\u65e5" } }] });
	await fixture("go", () => {
		calls++;
		return calls === 1 ? sse(data({ error: { code: "busy" } })) : sse(output + "data: [DONE]\n\n");
	}, async (url) => {
		expect(await (await request(url, "/v1/chat/completions")).text()).toBe(output + "data: [DONE]\n\n");
		expect(calls).toBe(2);
	});
	calls = 0;
	await fixture("go", () => { calls++; return sse(output); }, async (url) => {
		const response = await request(url, "/v1/chat/completions");
		expect(response.status).toBe(200);
		expect(frames(await response.text())).toMatchObject([{ choices: [{ delta: { content: "fixture-\u65e5" } }] }, { error: { code: "upstream_incomplete", type: "proxy_upstream" } }]);
		expect(calls).toBe(1);
	});
});

test("Go sanitizes upstream credential errors and retains machine error codes", async () => {
	await fixture("go", () => Response.json({ error: { message: "Bearer secret api_key=private", code: "invalid_key" } }, { status: 401 }), async (url) => {
		const response = await request(url, "/v1/models");
		const body = await response.json();
		expect(body).toMatchObject({ error: { code: "invalid_key" } });
		expect(JSON.stringify(body)).not.toMatch(/secret|private/);
	});
});

test("Go cancellation propagates upstream before a retry can start", async () => {
	const entered = Promise.withResolvers<void>();
	const closed = Promise.withResolvers<void>();
	let calls = 0;
	await fixture("go", (req) => {
		calls++;
		req.signal.addEventListener("abort", () => closed.resolve(), { once: true });
		entered.resolve();
		return new Response(new ReadableStream({
			start(controller) { controller.enqueue(new TextEncoder().encode(": heartbeat\n\n")); },
			cancel() { closed.resolve(); },
		}), { headers: { "content-type": "text/event-stream" } });
	}, async (url) => {
		const controller = new AbortController();
		const fetching = fetch(url + "/v1/models", { signal: controller.signal }).then(
			(response) => ({ response }),
			(error: unknown) => ({ error }),
		);
		let timer: ReturnType<typeof setTimeout> | undefined;
		const deadline = new Promise<never>((_resolve, reject) => {
			timer = setTimeout(() => reject(new Error("Cancellation fixture did not reach its subscribed event")), 1000);
		});
		try {
			await Promise.race([entered.promise, deadline]);
			controller.abort();
			expect(await fetching).toHaveProperty("error");
			await Promise.race([closed.promise, deadline]);
		} finally {
			clearTimeout(timer);
			controller.abort();
			await fetching;
		}
		expect(calls).toBe(1);
	});
}, 2000);

test("gateway replays reasoning-only failures but not an answer or tool call", async () => {
	const error = data({ error: { code: "busy" } });
	for (const delta of [{ reasoning_content: "thinking" }, { content: "answer" }, { tool_calls: [{ id: "call-1" }] }]) {
		let calls = 0;
		await fixture("gateway", () => {
			calls++;
			return calls === 1 ? sse(data({ choices: [{ delta }] }) + error) : sse("data: [DONE]\n\n");
		}, async (url) => {
			const response = await request(url, "/v1/chat/completions", { method: "POST", body: "{}" });
			const text = await response.text();
			expect(text).toContain(JSON.stringify(delta));
			const reasoning = "reasoning_content" in delta;
			expect(calls).toBe(reasoning ? 2 : 1);
			expect(text.includes('"code":"busy"')).toBe(!reasoning);
		});
	}
});

test.each([
	[3e-7, 3e-8, 429, "peak_pricing"],
	[1.5e-7, 3e-8, 200, undefined],
	[3e-8, 1.5e-7, 200, undefined],
	[3e-7, undefined, 503, "pricing_unknown"],
] as const)("gateway pricing gates current %s next %s without invented timing", async (current, next, status, code) => {
	const now = Date.UTC(2026, 9, 25, 3);
	const prices = parseModelPrices({ "p/fixture": {
		provider: "p", modelOwner: "owner", modelName: "fixture", inputCostPerToken: 3e-7, outputCostPerToken: 1.2e-6,
		pricing: {
			current: { source: "SCHEDULE_FIXED", effectivePrice: { inputCostPerToken: current, outputCostPerToken: current * 4 } },
			next: next === undefined ? null : { source: "SCHEDULE_FIXED", effectivePrice: { inputCostPerToken: next, outputCostPerToken: next * 4 }, at: new Date(now + 3600000).toISOString() },
		},
	} });
	let calls = 0;
	await fixture("gateway", () => { calls++; return Response.json({ ok: true }); }, async (url) => {
		const response = await request(url, "/v1/chat/completions", { method: "POST", body: '{"model":"owner/fixture"}' });
		expect(response.status).toBe(status);
		if (code) expect(await response.json()).toMatchObject({ error: { code, model: "owner/fixture" } }); else await response.text();
		if (status === 429) expect(response.headers.get("retry-after")).toBe("3600");
		expect(calls).toBe(status === 200 ? 1 : 0);
	}, { prices: async () => prices, now: () => now });
});

test.each(["go", "gateway"] as const)("%s health stays local and missing credentials fail without upstream access", async (kind) => {
	let calls = 0;
	await fixture(kind, () => { calls++; return Response.json({}); }, async (url) => {
		expect((await request(url, "/healthz")).status).toBe(200);
		const response = await request(url, "/v1/models");
		expect(response.status).toBe(401);
		expect(await response.json()).toMatchObject({ error: { code: "missing_key" } });
		if (kind === "go") expect((await request(url, "/unsupported/v1/messages")).status).toBe(404);
		expect(calls).toBe(0);
	}, { key: "", prices: async () => { throw new PricingUnavailableError("offline"); } });
});

test("foreign thinking is removed without mutating visible text or tools; session headers respect casing", () => {
	const visible = { type: "text", text: "fixture" };
	const tool = { type: "toolCall", id: "c1", name: "eval", arguments: {} };
	const message = { role: "assistant", provider: "p", model: "old", content: [{ type: "thinking", thinking: "private" }, visible, tool] };
	expect(dropForeignThinking([message], { provider: "p", id: "new" })).toEqual([{ ...message, content: [visible, tool] }]);
	expect(message.content).toHaveLength(3);
	expect(dropForeignThinking([message], { provider: "p", id: "old" })).toBeUndefined();
	const headers: Record<string, string> = { "X-OpenCode-Session": "explicit" };
	applyGoSessionHeader(headers, "opencode-go", "new");
	expect(headers).toEqual({ "X-OpenCode-Session": "explicit" });
	const added = {};
	applyGoSessionHeader(added, "opencode-go", "s1");
	expect(added).toEqual({ "x-opencode-session": "s1" });
});
