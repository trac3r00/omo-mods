import { expect, test } from "bun:test";
import { createServer, type IncomingMessage } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthStorage } from "../.host/senpi/dist/core/auth-storage.js";
import { ModelRegistry } from "../.host/senpi/dist/core/model-registry.js";
import { writeProxyState } from "../src/modules/proxy/state.ts";
import { useGoProxyFor } from "../src/modules/usage/index.ts";
import { installGoAuxiliaryPolicy } from "../src/modules/proxy/auxiliary.ts";

async function collect(req: IncomingMessage): Promise<Buffer> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	return Buffer.concat(chunks);
}

test("Go OpenAI routing preserves every native model and API endpoint", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-go-routing-"));
	let resolveRequest!: (request: { url: string | undefined; headers: IncomingMessage["headers"]; body: Buffer }) => void;
	const requestSeen = new Promise<{ url: string | undefined; headers: IncomingMessage["headers"]; body: Buffer }>((resolve) => {
		resolveRequest = resolve;
	});
	const server = createServer((req, res) => {
		void collect(req).then((body) => {
			resolveRequest({ url: req.url, headers: req.headers, body });
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.end([
				'data: {"id":"chatcmpl-test","object":"chat.completion.chunk","created":1,"model":"deepseek-v4.1-flash","choices":[{"index":0,"delta":{"content":"ready"},"finish_reason":null}]}',
				"",
				'data: {"id":"chatcmpl-test","object":"chat.completion.chunk","created":1,"model":"deepseek-v4.1-flash","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
				"",
				"data: [DONE]",
				"",
				"",
			].join("\n"));
		});
	});
	let listening = false;
	try {
		const started = once(server, "listening");
		server.listen(0, "127.0.0.1");
		await started;
		listening = true;
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("Go routing fixture did not bind");

		const registry = ModelRegistry.inMemory(AuthStorage.inMemory({
			"opencode-go": { type: "api_key", key: "go-routing-test-key" },
		}));
		const modelsBefore = registry.getAll().filter((model) => model.provider === "opencode-go");
		const availableBefore = registry.getAvailable().filter((model) => model.provider === "opencode-go");
		const apiTypes = new Set(modelsBefore.map((model) => model.api));
		expect(apiTypes.has("openai-completions")).toBe(true);
		expect([...apiTypes].some((api) => api !== "openai-completions")).toBe(true);
		const model = modelsBefore.find((candidate) => candidate.api === "openai-completions");
		if (!model) throw new Error("OpenCode Go OpenAI-compatible model is missing");

		const url = `http://127.0.0.1:${address.port}`;
		writeProxyState({ pid: process.pid, port: address.port, startedAt: new Date(0).toISOString(), url }, agentDir, "opencode-go");
		expect(useGoProxyFor(registry, agentDir)).toBe(true);
		installGoAuxiliaryPolicy(registry.modelRuntime);

		const result = await registry.modelRuntime.streamSimple(model, { messages: [] }, { sessionId: "go-routing-session" }).result();
		const request = await requestSeen;
		expect(result.stopReason).toBe("stop");
		expect(request.url).toBe("/v1/chat/completions");
		expect(request.headers.authorization).toBe("Bearer go-routing-test-key");
		expect(request.headers["x-opencode-session"]).toBe("go-routing-session");
		expect(request.headers["x-omo-go-timeout-profile"]).toBeUndefined();
		expect(request.headers["user-agent"]).toBeString();
		expect(JSON.parse(request.body.toString("utf8")).model).toBe(model.id);

		expect(registry.getAll().filter((candidate) => candidate.provider === "opencode-go")).toEqual(modelsBefore);
		expect(registry.getAvailable().filter((candidate) => candidate.provider === "opencode-go")).toEqual(availableBefore);
	} finally {
		if (listening) {
			server.closeAllConnections();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
		rmSync(agentDir, { recursive: true, force: true });
	}
}, 10_000);

test("Go routing leaves inferred APIs of customized native models unchanged", () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-go-config-routing-"));
	try {
		const auth = AuthStorage.inMemory({ "opencode-go": { type: "api_key", key: "fixture-key" } });
		const native = ModelRegistry.inMemory(auth).getAll().find((model) =>
			model.provider === "opencode-go" && model.api !== "openai-completions");
		if (!native) throw new Error("Non-completions native Go model missing");
		const path = join(agentDir, "models.json");
		writeFileSync(path, JSON.stringify({ providers: {
			"opencode-go": { models: [{ id: native.id, name: "Configured model" }] },
		} }));
		const registry = ModelRegistry.create(auth, path);
		const before = registry.getAll().filter((model) => model.provider === "opencode-go");
		expect(registry.find("opencode-go", native.id)?.api).toBe(native.api);
		expect(useGoProxyFor(registry, agentDir)).toBe(true);
		expect(registry.getAll().filter((model) => model.provider === "opencode-go")).toEqual(before);
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});
