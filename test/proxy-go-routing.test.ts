import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRegistry } from "../.host/senpi/dist/core/model-registry.js";
import { AuthStorage } from "../.host/senpi/dist/core/auth-storage.js";
import { createAssistantMessageEventStream } from "../.host/deps/@earendil-works/pi-ai/dist/utils/event-stream.js";
import { GO_PROXY_APIS, goProxyPath, installGoProxyRouting } from "../src/modules/proxy/go-routing.ts";
import { writeProxyState } from "../src/modules/proxy/state.ts";

test("both dispatch methods route the entire native Go catalog without changing metadata", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-go-all-routing-"));
	try {
		const registry = ModelRegistry.inMemory(AuthStorage.inMemory({ "opencode-go": { type: "api_key", key: "fixture" } }));
		const before = registry.getAll().filter((model) => model.provider === "opencode-go");
		const available = registry.getAvailable();
		type RuntimeModel = Parameters<typeof registry.modelRuntime.stream>[0];
		const requests: { model: RuntimeModel; headers: unknown }[] = [];
		registry.modelRuntime.streamSimple = (model, _context, options) => {
			requests.push({ model, headers: options?.headers });
			return createAssistantMessageEventStream();
		};
		registry.modelRuntime.stream = (model, _context, options) => {
			requests.push({ model, headers: options?.headers });
			return createAssistantMessageEventStream();
		};
		writeProxyState({ pid: process.pid, port: 44772, startedAt: new Date(0).toISOString(), url: "http://127.0.0.1:44772", protocols: GO_PROXY_APIS }, agentDir, "opencode-go");
		installGoProxyRouting(registry.modelRuntime, agentDir);
		installGoProxyRouting(registry.modelRuntime, agentDir);
		expect([...new Set(before.map((model) => model.api))].sort()).toEqual([...GO_PROXY_APIS].sort());
		for (const model of before) {
			registry.modelRuntime.streamSimple(model, { messages: [] });
			registry.modelRuntime.stream(model, { messages: [] }, { headers: { "x-caller": "keep" } });
			const [normal, auxiliary] = requests.splice(0);
			const expected = { ...model, baseUrl: `http://127.0.0.1:44772${goProxyPath(model.api)}` };
			expect(normal?.model).toEqual(expected);
			expect(normal?.headers).toBeUndefined();
			expect(auxiliary?.model).toEqual(expected);
			expect(auxiliary?.headers).toEqual({ "x-caller": "keep", "x-omo-go-timeout-profile": "auxiliary" });
		}
		expect(registry.getAll().filter((model) => model.provider === "opencode-go")).toEqual(before);
		expect(registry.getAvailable()).toEqual(available);
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("an older, absent, or dead gateway leaves unsupported APIs on their native routes", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-go-old-routing-"));
	try {
		for (const gateway of ["old", "absent", "dead"] as const) {
			const registry = ModelRegistry.inMemory(AuthStorage.inMemory({ "opencode-go": { type: "api_key", key: "fixture" } }));
			type RuntimeModel = Parameters<typeof registry.modelRuntime.stream>[0];
			let dispatched: RuntimeModel | undefined;
			registry.modelRuntime.streamSimple = (model) => {
				dispatched = model;
				return createAssistantMessageEventStream();
			};
			if (gateway !== "absent") writeProxyState({
				pid: gateway === "dead" ? 2 ** 30 : process.pid, port: 44772,
				startedAt: new Date(0).toISOString(), url: "http://127.0.0.1:44772",
			}, agentDir, "opencode-go");
			// The absent case uses a separate agent path with no state.
			installGoProxyRouting(registry.modelRuntime, gateway === "absent" ? join(agentDir, "absent") : agentDir);
			for (const model of registry.getAll().filter((candidate) => candidate.provider === "opencode-go")) {
				registry.modelRuntime.streamSimple(model, { messages: [] });
				expect(dispatched?.baseUrl).toBe(gateway === "old" && model.api === "openai-completions" ? "http://127.0.0.1:44772/v1" : model.baseUrl);
			}
			const foreign = registry.getAll().find((model) => model.provider !== "opencode-go");
			if (!foreign) throw new Error("Foreign provider fixture is missing");
			registry.modelRuntime.streamSimple(foreign, { messages: [] });
			expect(dispatched).toBe(foreign);
		}
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});
