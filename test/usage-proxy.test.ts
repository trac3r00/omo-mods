import { expect, test } from "bun:test";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureGoProxy } from "../src/modules/proxy/auto.ts";
import { proxyCommand } from "../src/modules/proxy/cli.ts";
import { readProxyState, writeProxyState } from "../src/modules/proxy/state.ts";
import { spawn } from "node:child_process";
import { startGoProxyServer, type ProxyServer } from "../src/modules/proxy/go-server.ts";
import { applyGoSessionHeader } from "../src/modules/proxy/session-header.ts";
import { dropForeignThinking } from "../src/modules/proxy/foreign-thinking.ts";

test("proxy commands require explicit Go selection and reject other providers", async () => {
	const stateDir = mkdtempSync(join(tmpdir(), "proxy-selection-"));
	try {
		expect(await proxyCommand(["status"], { stateDir })).toBe(2);
		expect(await proxyCommand(["status", "--provider", "opengateway"], { stateDir })).toBe(2);
		expect(await proxyCommand(["--provider=opencode-go", "status"], { stateDir })).toBe(0);
	} finally {
		rmSync(stateDir, { recursive: true, force: true });
	}
});

test("a live Go proxy of another build is replaced; the same build or an unknown one is kept", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "proxy-build-"));
	// Stands in for a proxy started by an older omo-mods: a real process the replacement has to stop.
	const old = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
	const exited = new Promise((resolve) => old.once("exit", resolve));
	try {
		const oldState = { pid: old.pid ?? 0, port: 1, startedAt: "2026-11-23T00:00:00Z", url: "http://127.0.0.1:1", build: "old" };
		writeProxyState(oldState, agentDir);
		const keep = (build: string | null) => ensureGoProxy({ agentDir, build, spawnDetached: () => { throw new Error("must not spawn"); } });
		expect(await keep("old")).toMatchObject({ status: "running", pid: old.pid, started: false });
		expect(await keep(null)).toMatchObject({ status: "running", pid: old.pid, started: false });
		const spawned: string[][] = [];
		const result = await ensureGoProxy({ agentDir, build: "new", spawnDetached: (argv) => {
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
		const started = ensureGoProxy({ agentDir, spawnDetached: () => 4242, now: () => 0, signal: session.signal });
		session.abort();
		expect(await started).toEqual({ status: "unavailable", reason: "the session ended before the proxy came up" });
		const late = await ensureGoProxy({ agentDir, spawnDetached: () => { throw new Error("must not spawn after the session ended"); }, signal: session.signal });
		expect(late).toEqual({ status: "unavailable", reason: "the session ended before the proxy came up" });
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

async function fixture(
	handler: (request: Request) => Response | Promise<Response>,
	run: (url: string) => Promise<void>,
	key = "fixture-key",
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
		proxy = await startGoProxyServer({ port: 0, upstream: `http://127.0.0.1:${address.port}/fixture`, key, retry: { attempts: 2, backoffMs: 0 } });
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

test("Go proxy preserves raw bytes, caller authentication, path, query and response status", async () => {
	const bytes = new Uint8Array([0, 255, 1, 128]);
	let received: unknown;
	await fixture(async (req) => {
		received = { method: req.method, path: new URL(req.url).pathname, query: new URL(req.url).search, auth: req.headers.get("authorization"), session: req.headers.get("x-opencode-session"), bytes: new Uint8Array(await req.arrayBuffer()) };
		return Response.json({ id: 42 }, { status: 201, headers: { "x-upstream": "kept" } });
	}, async (url) => {
		const response = await request(url, "/v1/responses?stream=true", { method: "PUT", body: bytes, headers: { authorization: "Bearer caller", "x-opencode-session": "s1" } });
		expect(response.status).toBe(201);
		expect(response.headers.get("x-upstream")).toBe("kept");
		expect(await response.json()).toEqual({ id: 42 });
		expect(received).toEqual({ method: "PUT", path: "/fixture/openai/v1/responses", query: "?stream=true", auth: "Bearer caller", session: "s1", bytes });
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
		await fixture((req) => {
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

test("Go retries transient failures with an identical body before output", async () => {
	const bodies: string[] = [];
	await fixture(async (req) => {
		bodies.push(await req.text());
		return bodies.length === 1 ? new Response("", { status: 503 }) : Response.json({ recovered: true });
	}, async (url) => {
		const response = await request(url, "/v1/chat/completions", { method: "POST", body: '{"model":"fixture","messages":[]}' });
		expect(await response.json()).toEqual({ recovered: true });
		expect(bodies).toEqual(['{"model":"fixture","messages":[]}', '{"model":"fixture","messages":[]}']);
	});
});

test.each([401, 403, 429])("Go preserves permanent status %s and Retry-After without replay", async (status) => {
	let calls = 0;
	await fixture(() => { calls++; return Response.json({ error: { code: "denied" } }, { status, headers: { "retry-after": "17" } }); }, async (url) => {
		const response = await request(url, "/v1/models");
		expect(response.status).toBe(status);
		expect(response.headers.get("retry-after")).toBe("17");
		expect(await response.json()).toMatchObject({ error: { code: "denied" } });
		expect(calls).toBe(1);
	});
});

test("Go retries initial SSE errors, preserves UTF-8 frames and never replays committed output", async () => {
	let calls = 0;
	const output = data({ choices: [{ delta: { content: "fixture-\u65e5" } }] });
	await fixture(() => {
		calls++;
		return calls === 1 ? sse(data({ error: { code: "busy" } })) : sse(output + "data: [DONE]\n\n");
	}, async (url) => {
		expect(await (await request(url, "/v1/chat/completions")).text()).toBe(output + "data: [DONE]\n\n");
		expect(calls).toBe(2);
	});
	calls = 0;
	await fixture(() => { calls++; return sse(output); }, async (url) => {
		const response = await request(url, "/v1/chat/completions");
		expect(response.status).toBe(200);
		expect(frames(await response.text())).toMatchObject([{ choices: [{ delta: { content: "fixture-\u65e5" } }] }, { error: { code: "upstream_incomplete", type: "proxy_upstream" } }]);
		expect(calls).toBe(1);
	});
});

test("Go sanitizes upstream credential errors and retains machine error codes", async () => {
	await fixture(() => Response.json({ error: { message: "Bearer secret api_key=private", code: "invalid_key" } }, { status: 401 }), async (url) => {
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
	await fixture((req) => {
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

test("Go health stays local and missing credentials fail without upstream access", async () => {
	let calls = 0;
	await fixture(() => { calls++; return Response.json({}); }, async (url) => {
		expect((await request(url, "/healthz")).status).toBe(200);
		const response = await request(url, "/v1/models");
		expect(response.status).toBe(401);
		expect(await response.json()).toMatchObject({ error: { code: "missing_key" } });
		expect((await request(url, "/unsupported/v1/messages")).status).toBe(404);
		expect(calls).toBe(0);
	}, "");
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
