import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthStorage } from "../.host/senpi/dist/core/auth-storage.js";
import { ModelRegistry } from "../.host/senpi/dist/core/model-registry.js";
import { Hub } from "../src/hub/hub.ts";
import { readBlacklistConfig, writeBlacklistConfig } from "../src/modules/model-blacklist/config.ts";
import modelBlacklist from "../src/modules/model-blacklist/index.ts";

type Model = ReturnType<ModelRegistry["getAvailable"]>[number];
interface Adapter {
	getModels(): readonly Model[];
	getState(model: Model): { blocked: boolean; activeBlocked: boolean; rule?: string };
	toggle(model: Model): void;
}

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function setup(rules: readonly string[]) {
	const agentDir = mkdtempSync(join(tmpdir(), "blacklist-picker-"));
	dirs.push(agentDir);
	const dataDir = join(agentDir, "omo-mods");
	writeBlacklistConfig(dataDir, { models: rules });
	const createRegistry = () => ModelRegistry.inMemory(AuthStorage.inMemory({
		"opencode-go": { type: "api_key", key: "synthetic-picker-key" },
	}));
	let registry = createRegistry();
	const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
	const adapters: Adapter[] = [];
	const notifications: string[] = [];
	const pi = {
		on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => handlers.set(name, handler),
		registerCommand: () => undefined,
	};
	modelBlacklist(pi as never, new Hub(0));
	const start = () => handlers.get("session_start")?.({}, {
		agentDir,
		modelRegistry: registry,
		ui: {
			setStatus: () => undefined,
			notify: (message: string) => { notifications.push(message); },
			setModelBlacklist: (adapter: Adapter) => adapters.push(adapter),
		},
	});
	await start();
	const adapter = adapters[0];
	if (!adapter) throw new Error("Picker adapter was not registered");
	const model = adapter.getModels().find((entry) => entry.id === "mimo-v2.6-pro");
	if (!model) throw new Error("Picker catalog lost blocked model");
	const restart = async () => {
		registry = createRegistry();
		await start();
		return { registry, adapter: adapters.at(-1)! };
	};
	const reload = async () => {
		const reloaded = await import(new URL("../src/modules/model-blacklist/index.ts?lifecycle-reload", import.meta.url).href);
		reloaded.default(pi, new Hub(0));
		await start();
	};
	return { adapter, model, dataDir, registry, start, adapters, restart, reload, notifications, handlers };
}

test("picker retains blocked models removed from routing after startup", async () => {
	// Given / When
	const { adapter, model, registry } = await setup(["opencode-go/*"]);
	// Then
	expect(registry.find(model.provider, model.id)).toBeUndefined();
	expect(adapter.getState(model)).toEqual({ blocked: true, activeBlocked: true, rule: "opencode-go/*" });
});

test("new sessions keep blocked models visible and the original active policy", async () => {
	const { adapter, model, registry, start, adapters } = await setup(["opencode-go/*"]);
	adapter.toggle(model);
	await start();
	const next = adapters.at(-1)!;
	expect(next.getModels()).toContainEqual(model);
	expect(next.getState(model)).toEqual({ blocked: false, activeBlocked: true });
	expect(registry.find(model.provider, model.id)).toBeUndefined();
});

test("a same-process new session does not apply newly saved exclusions", async () => {
	const { adapter, model, registry, start, adapters } = await setup([]);
	adapter.toggle(model);
	await start();
	expect(registry.find(model.provider, model.id)).toBeDefined();
	expect(adapters.at(-1)!.getState(model)).toEqual({
		blocked: true, activeBlocked: false, rule: "opencode-go/mimo-v2.6-pro",
	});
});

test("fresh runtimes read saved exceptions and exclusions", async () => {
	const { adapter, model, restart } = await setup(["opencode-go/*"]);
	adapter.toggle(model);
	const allowed = await restart();
	expect(allowed.registry.find(model.provider, model.id)).toBeDefined();
	expect(allowed.adapter.getState(model)).toEqual({ blocked: false, activeBlocked: false });
	allowed.adapter.toggle(model);
	const excluded = await restart();
	expect(excluded.registry.find(model.provider, model.id)).toBeUndefined();
	expect(excluded.adapter.getState(model)).toEqual({ blocked: true, activeBlocked: true, rule: "opencode-go/*" });
});

test("reload reinstalls picker without losing the runtime's blocked models", async () => {
	const { adapter, model, reload, adapters } = await setup(["opencode-go/*"]);
	adapter.toggle(model);
	await reload();
	expect(adapters.at(-1)!.getModels()).toContainEqual(model);
	expect(adapters.at(-1)!.getState(model)).toEqual({ blocked: false, activeBlocked: true });
});

test("malformed persisted policy reports an error and blocks all delegation entrypoints", async () => {
	const { dataDir, restart, notifications, handlers } = await setup([]);
	writeFileSync(join(dataDir, "model-blacklist.json"), "{malformed");
	await restart();
	expect(notifications.at(-1)).toContain("not valid JSON");
	for (const toolName of ["task", "workpool", "workflow"]) {
		expect(handlers.get("tool_call")?.({ toolName }, {})).toEqual({
			block: true, reason: notifications.at(-1),
		});
	}
});

test("allowing a wildcard-blocked model saves an exception without changing active routing", async () => {
	// Given
	const { adapter, model, dataDir, registry } = await setup(["opencode-go/*"]);
	// When
	adapter.toggle(model);
	// Then
	expect(readBlacklistConfig(dataDir).models).toEqual(["opencode-go/*", "!opencode-go/mimo-v2.6-pro"]);
	expect(adapter.getState(model)).toEqual({ blocked: false, activeBlocked: true });
	expect(registry.find(model.provider, model.id)).toBeUndefined();
});

test("blocking an allowed model saves an exclusion and preserves other saved changes", async () => {
	// Given
	const { adapter, model, dataDir, registry } = await setup([]);
	writeBlacklistConfig(dataDir, { models: ["other-provider/*"] });
	// When
	adapter.toggle(model);
	// Then
	expect(readBlacklistConfig(dataDir).models).toEqual(["other-provider/*", "opencode-go/mimo-v2.6-pro"]);
	expect(adapter.getState(model)).toEqual({ blocked: true, activeBlocked: false, rule: "opencode-go/mimo-v2.6-pro" });
	expect(registry.find(model.provider, model.id)).toBeDefined();
});

test("blocking an existing exception removes it instead of growing redundant rules", async () => {
	// Given
	const { adapter, model, dataDir } = await setup(["opencode-go/*", "!opencode-go/mimo-v2.6-pro"]);
	// When
	adapter.toggle(model);
	// Then
	expect(readBlacklistConfig(dataDir).models).toEqual(["opencode-go/*"]);
});
