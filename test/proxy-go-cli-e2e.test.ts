import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readProxyState } from "../src/modules/proxy/state.ts";
import { GO_PROXY_APIS } from "../src/modules/proxy/go-routing.ts";

test("Go CLI forwards a retried stream and isolates its lifecycle state", async () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-go-cli-e2e-"));
	let attempts = 0;
	const upstream = createServer((req, res) => {
		expect(req.url).toBe("/fixture/openai/v1/chat/completions");
		expect(req.headers["x-opencode-session"]).toBe("cli-conversation");
		expect(req.headers.authorization).toBe("Bearer fixture-key");
		attempts++;
		if (attempts === 1) {
			res.writeHead(503);
			res.end();
			return;
		}
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.end('data: {"choices":[{"delta":{"content":"ready"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
	});
	upstream.listen(0, "127.0.0.1");
	await once(upstream, "listening");
	const address = upstream.address();
	if (!address || typeof address === "string") throw new Error("Fixture did not bind");
	const child = spawn(process.execPath, [
		"bin/omo-mods.ts", "proxy", "start", "--provider", "opencode-go",
		"--foreground", "--port", "0", "--agent-dir", dir,
	], {
		cwd: join(import.meta.dir, ".."),
		env: {
			...process.env,
			OMO_GO_PROXY_UPSTREAM: `http://127.0.0.1:${address.port}/fixture`,
			OPENCODE_GO_API_KEY: "fixture-key",
		},
		stdio: ["ignore", "pipe", "pipe"],
	});
	const exited = once(child, "exit");
	let output = "";
	let errors = "";
	child.stderr.on("data", (chunk: Buffer) => { errors += chunk.toString(); });
	const listening = new Promise<void>((resolve, reject) => {
		const deadline = AbortSignal.timeout(5_000);
		deadline.addEventListener("abort", () => reject(new Error(`Gateway readiness timed out: ${errors}`)), { once: true });
		child.stdout.on("data", (chunk: Buffer) => {
			output += chunk.toString();
			if (output.includes("listening on ")) resolve();
		});
		child.once("error", reject);
		child.once("exit", () => reject(new Error(`Gateway exited before readiness: ${errors}`)));
	});
	try {
		await listening;
		const state = readProxyState(dir, "opencode-go");
		expect(state).toBeDefined();
		expect(readProxyState(dir)).toBeUndefined();
		if (!state) throw new Error("Gateway readiness did not publish state");
		expect(state.protocols).toEqual(GO_PROXY_APIS);
		const response = await fetch(`${state.url}/v1/chat/completions`, {
			method: "POST",
			headers: { "content-type": "application/json", "x-opencode-session": "cli-conversation" },
			body: JSON.stringify({ model: "deepseek-v4.1-flash", messages: [], stream: true }),
			signal: AbortSignal.timeout(5_000),
		});
		expect(response.status).toBe(200);
		expect(await response.text()).toContain('"content":"ready"');
		expect(attempts).toBe(2);
		child.kill("SIGTERM");
		const [code] = await exited;
		expect(code).toBe(0);
		expect(readProxyState(dir, "opencode-go")).toBeUndefined();
	} finally {
		if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
		await exited;
		upstream.closeAllConnections();
		await new Promise<void>((resolve) => upstream.close(() => resolve()));
		rmSync(dir, { recursive: true, force: true });
	}
}, 15_000);
