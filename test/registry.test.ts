import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Provider } from "@earendil-works/pi-ai";
import { AuthStorage } from "../.host/senpi/dist/core/auth-storage.js";
import { ModelRegistry } from "../.host/senpi/dist/core/model-registry.js";
import { resolveCliModel } from "../.host/senpi/dist/core/model-resolver.js";
import { MODULE_INFO, MODULE_LOADERS } from "../src/modules/registry.ts";
import omoMods from "../src/index.ts";
import { enabledModules, LITE_MODULES } from "../src/shared/modules-config.ts";

function fakePi(commands: Set<string>, tools: Set<string>, providers: Map<string, Provider>): ExtensionAPI {
	return new Proxy({}, {
		get: (_target, key) => {
			if (key === "events") return { on: () => () => {}, emit: () => {} };
			if (key === "registerCommand") return (name: string) => commands.add(name);
			if (key === "registerTool") return (tool: { name: string }) => tools.add(tool.name);
			if (key === "registerProvider") return (provider: Provider) => providers.set(provider.id, provider);
			return () => {};
		},
	}) as ExtensionAPI;
}

async function registerWithProfile(profile: "full" | "lite", disabled = "", tools = new Set<string>(), providers = new Map<string, Provider>()): Promise<Set<string>> {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-mods-test-"));
	const dataDir = join(agentDir, "omo-mods");
	mkdirSync(dataDir, { recursive: true });
	writeFileSync(join(dataDir, "modules.json"), JSON.stringify({ profile, enabled: [], disabled: [] }));
	const previousAgentDir = process.env.OMO_CODING_AGENT_DIR;
	const previousDisabled = process.env.OMO_MODS_DISABLE;
	process.env.OMO_CODING_AGENT_DIR = agentDir;
	process.env.OMO_MODS_DISABLE = disabled;
	const commands = new Set<string>();
	try {
		await omoMods(fakePi(commands, tools, providers));
		return commands;
	} finally {
		if (previousAgentDir === undefined) delete process.env.OMO_CODING_AGENT_DIR;
		else process.env.OMO_CODING_AGENT_DIR = previousAgentDir;
		if (previousDisabled === undefined) delete process.env.OMO_MODS_DISABLE;
		else process.env.OMO_MODS_DISABLE = previousDisabled;
		rmSync(agentDir, { recursive: true, force: true });
	}
}

test("module registry ids match dynamic loaders", () => {
	expect(MODULE_INFO.map(({ id }) => id).sort()).toEqual(Object.keys(MODULE_LOADERS).sort());
});

test("lite profile keeps core modules without chat, aside, or worktrees", () => {
	const enabled = enabledModules(MODULE_INFO.map(({ id }) => id), { profile: "lite", enabled: [], disabled: [] });
	expect(LITE_MODULES.every((id) => enabled.has(id))).toBe(true);
	expect(enabled.has("chat")).toBe(false);
	expect(enabled.has("aside")).toBe(false);
	expect(enabled.has("worktrees")).toBe(false);
	expect(enabled.has("usage")).toBe(true);
	expect(enabled.has("dashboard")).toBe(true);
	expect(enabled.has("console")).toBe(true);
	expect(enabled.has("artifacts")).toBe(true);
});

test("lite entrypoint registers only the selected modules", async () => {
	const commands = await registerWithProfile("lite");
	expect(commands.has("parallel")).toBe(false);
	expect(commands.has("aside")).toBe(false);
	expect(commands.has("mods")).toBe(true);
	expect(commands.has("usage")).toBe(true);

	const disabledUsage = await registerWithProfile("lite", "usage");
	expect(disabledUsage.has("usage")).toBe(false);
});

test.each(["full", "lite"] as const)("%s registers Daybreak before initial CLI model resolution", async (profile) => {
	// Given: no session_start event or per-machine model definitions.
	const providers = new Map<string, Provider>();
	const registry = ModelRegistry.inMemory(AuthStorage.inMemory());
	// When
	await registerWithProfile(profile, "", new Set(), providers);
	for (const provider of providers.values()) {
		await registry.modelRuntime.registerNativeProvider(provider, { refresh: false });
	}
	// Then: the real CLI resolver can select both aliases on either lane at startup.
	for (const provider of ["openai", "chatgpt-subscription"]) {
		for (const id of ["gpt-daybreak-blue-latest", "gpt-daybreak-red-latest"]) {
			const resolved = resolveCliModel({ cliProvider: provider, cliModel: id, modelRuntime: registry.modelRuntime });
			expect(resolved.error).toBeUndefined();
			expect(resolved.model?.id).toBe(id);
			expect(resolved.model?.provider).toBe(provider);
		}
	}
});

test("installed entrypoint exposes media tools only when the module is enabled", async () => {
	const full = new Set<string>();
	const lite = new Set<string>();
	const disabled = new Set<string>();
	// Keep this integration scoped to media; unrelated modules need their own UI fixtures.
	const unrelated = MODULE_INFO.filter(({ id }) => id !== "media").map(({ id }) => id).join(",");
	await registerWithProfile("full", unrelated, full);
	await registerWithProfile("lite", "", lite);
	await registerWithProfile("full", `${unrelated},media`, disabled);
	for (const name of ["media_ocr", "media_generate_image"]) {
		expect(full.has(name)).toBe(true);
		expect(lite.has(name)).toBe(false);
		expect(disabled.has(name)).toBe(false);
	}
});
