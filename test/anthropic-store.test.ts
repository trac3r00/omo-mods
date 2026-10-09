import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model } from "@earendil-works/pi-ai";
import { anthropicSetupState, readAnthropicPolicies, saveAnthropicProvider, saveAnthropicProviderWithWriterForTest } from "../src/modules/anthropic/store.ts";

type CatalogModel = Model<"anthropic-messages">;
const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function agentDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "omo-anthropic-store-"));
	dirs.push(dir);
	return dir;
}

function readJson<T>(path: string): T {
	return JSON.parse(readFileSync(path, "utf8")) as T;
}

const catalog: readonly CatalogModel[] = [
	{
		id: "claude-opus-5-5",
		name: "Claude Opus 5.5",
		api: "anthropic-messages",
		provider: "anthropic",
		baseUrl: "https://api.anthropic.com",
		reasoning: true,
		input: ["text", "image"],
		cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
		contextWindow: 200_000,
		maxTokens: 32_000,
		compat: {
			supportsToolReferences: false,
			supportsDeferredTools: true,
			supportsMidConvoEffort: true,
			supportsMidConvoSystemMessages: true,
			supportsMidConvoToolChanges: true,
			allowedFallbackModels: ["claude-sonnet-5-5"],
		},
	},
	{
		id: "vendor-model",
		name: "Vendor Model",
		api: "anthropic-messages",
		provider: "anthropic",
		baseUrl: "https://api.anthropic.com",
		reasoning: false,
		input: ["text"],
		cost: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1.25 },
		contextWindow: 100_000,
		maxTokens: 8_000,
		compat: {
			supportsAnthropicBetas: true,
			supportsDeferredTools: true,
			supportsMidConvoEffort: true,
			supportsMidConvoSystemMessages: true,
			supportsMidConvoToolChanges: true,
			assumesServerFallbacks: true,
		},
	},
] as unknown as readonly CatalogModel[];

describe("Anthropic provider store", () => {
	test("saves full native metadata and preserves unrelated model, settings, and policy data", () => {
		const dir = agentDir();
		writeFileSync(join(dir, "models.json"), JSON.stringify({ defaultModel: "anthropic-subscription/claude-opus-5-5", providers: { other: { baseUrl: "https://other.example", custom: true } } }));
		writeFileSync(join(dir, "settings.json"), JSON.stringify({
			retry: { maxRetries: 4, providers: { other: { turn: { maxRetries: 2 } } } },
			fallbackChains: { "other/model": ["third/model"] },
			customSetting: "kept",
		}));

		saveAnthropicProvider(dir, { fallbacks: [] }, catalog);
		saveAnthropicProvider(dir, { fallbacks: ["other/model"], models: ["claude-opus-5-5", "vendor-model"] }, catalog);
		saveAnthropicProvider(dir, { fallbacks: ["other/model"], models: ["claude-opus-5-5"] }, catalog);

		const models = readJson<{ defaultModel: string; providers: Record<string, { models: Record<string, unknown>[]; customField?: unknown }> }>(join(dir, "models.json"));
		expect(models.defaultModel).toBe("anthropic-subscription/claude-opus-5-5");
		expect(models.providers.other).toBeDefined();
		const model = models.providers["anthropic-api"]?.models[0];
		expect(model).toMatchObject({
			id: "claude-opus-5-5",
			name: "Claude Opus 5.5",
			api: "anthropic-messages",
			baseUrl: "https://api.anthropic.com",
			apiKey: "$ANTHROPIC_API_KEY",
			reasoning: true,
			input: ["text", "image"],
			cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
			contextWindow: 200_000,
			maxTokens: 32_000,
			cacheRetention: "short",
			extraBody: { service_tier: "standard_only" },
			compat: { supportsToolReferences: false, allowedFallbackModels: [] },
		});
		expect(model?.compat).toMatchObject({
			supportsMidConvoEffort: true,
			supportsMidConvoSystemMessages: true,
			supportsMidConvoToolChanges: true,
			supportsDeferredTools: true,
		});
		expect(model).not.toHaveProperty("provider");
		expect(models.providers["anthropic-api"]?.customField).toBeUndefined();

		const settings = readJson<Record<string, unknown>>(join(dir, "settings.json"));
		expect(settings.customSetting).toBe("kept");
		expect(settings.retry).toEqual({ maxRetries: 4, providers: { other: { turn: { maxRetries: 2 } }, "anthropic-api": { turn: { maxRetries: 0 } } } });
		expect(settings.fallbackChains).toEqual({ "other/model": ["third/model"], "anthropic-api/claude-opus-5-5": ["other/model"] });
		expect(readAnthropicPolicies(dir)[0]?.fallbacks).toEqual(["other/model"]);
	});

	test("clears server fallback and unsupported third-party feature flags", () => {
		const dir = agentDir();
		saveAnthropicProvider(dir, { id: "vendor-api", baseUrl: "https://proxy.example", models: ["vendor-model"] }, catalog);
		const models = readJson<{ providers: Record<string, { models: Record<string, unknown>[] }> }>(join(dir, "models.json"));
		expect(models.providers["vendor-api"]?.models[0]).toMatchObject({
			compat: {
				allowedFallbackModels: [],
				supportsToolReferences: false,
				supportsDeferredTools: false,
				supportsMidConvoEffort: false,
				supportsMidConvoSystemMessages: false,
				supportsMidConvoToolChanges: false,
			},
		});
		const thirdPartyCompat = models.providers["vendor-api"]?.models[0]?.compat as Record<string, unknown>;
		expect(thirdPartyCompat.supportsAnthropicBetas).toBe(false);
		expect(models.providers["vendor-api"]?.models[0]).not.toHaveProperty("compat.assumesServerFallbacks");
	});

	test("rejects unmanaged collisions, malformed files, and unknown models without mutation", () => {
		for (const [filename, contents, input] of [
			["models.json", JSON.stringify({ providers: { "anthropic-api": { baseUrl: "https://mine.example" } } }), {}],
			["models.json", "{", {}],
			["settings.json", JSON.stringify({ retry: [] }), {}],
			["settings.json", "{", {}],
		] as const) {
			const dir = agentDir();
			const path = join(dir, filename);
			writeFileSync(path, contents);
			const before = readFileSync(path, "utf8");
			expect(() => saveAnthropicProvider(dir, input, catalog)).toThrow();
			expect(readFileSync(path, "utf8")).toBe(before);
			expect(existsSync(join(dir, "omo-mods", "anthropic", "providers.json"))).toBe(false);
		}

		const dir = agentDir();
		expect(() => saveAnthropicProvider(dir, { models: ["not-in-catalog"] }, catalog)).toThrow("unknown Anthropic model");
		expect(existsSync(join(dir, "models.json"))).toBe(false);
	});

	test("restores native capabilities when a managed endpoint becomes first-party again", () => {
		const dir = agentDir();
		saveAnthropicProvider(dir, { baseUrl: "https://proxy.example", models: ["vendor-model"] }, catalog);
		saveAnthropicProvider(dir, { models: ["vendor-model"] }, catalog);
		const models = readJson<{ providers: Record<string, { models: { compat: Record<string, unknown> }[] }> }>(join(dir, "models.json"));
		expect(models.providers["anthropic-api"]?.models[0]?.compat).toMatchObject({
			supportsAnthropicBetas: true,
			supportsDeferredTools: true,
			supportsMidConvoEffort: true,
			supportsMidConvoSystemMessages: true,
			supportsMidConvoToolChanges: true,
		});
	});

	test("stores only an environment reference and reports key presence without its value", () => {
		const dir = agentDir();
		const old = process.env.ANTHROPIC_STORE_TEST_SECRET;
		process.env.ANTHROPIC_STORE_TEST_SECRET = "secret-value-not-for-disk";
		try {
			saveAnthropicProvider(dir, { keyEnv: "ANTHROPIC_STORE_TEST_SECRET" }, catalog);
			const state = anthropicSetupState(dir);
			expect(state.policies[0]).toMatchObject({ keyEnv: "ANTHROPIC_STORE_TEST_SECRET", keyPresent: true });
			const all = ["models.json", "settings.json", join("omo-mods", "anthropic", "providers.json")]
				.map((path) => readFileSync(join(dir, path), "utf8"))
				.join("\n");
			expect(all).toContain("$ANTHROPIC_STORE_TEST_SECRET");
			expect(all).not.toContain("secret-value-not-for-disk");
			expect(JSON.stringify(state)).not.toContain("secret-value-not-for-disk");
		} finally {
			if (old === undefined) delete process.env.ANTHROPIC_STORE_TEST_SECRET;
			else process.env.ANTHROPIC_STORE_TEST_SECRET = old;
		}
	});

	test("reads effective watchdog values from retry settings", () => {
		const dir = agentDir();
		writeFileSync(join(dir, "settings.json"), JSON.stringify({
			retry: { stream: { startTimeoutMs: 12_000 }, idleTimeoutMs: 180_000 },
		}));
		expect(anthropicSetupState(dir).watchdogs).toEqual({
			streamStartTimeoutMs: 12_000,
			idleTimeoutMs: 180_000,
		});
	});

	test("an empty fallback list is persisted as an explicit tombstone", () => {
		const dir = agentDir();
		saveAnthropicProvider(dir, { fallbacks: [] }, catalog);
		const settings = readJson<{ fallbackChains: Record<string, string[]> }>(join(dir, "settings.json"));
		expect(settings.fallbackChains["anthropic-api/claude-opus-5-5"]).toEqual([]);
	});

	test("restores prior files when the final policy write fails", () => {
		const dir = agentDir();
		const modelsPath = join(dir, "models.json");
		const settingsPath = join(dir, "settings.json");
		writeFileSync(modelsPath, JSON.stringify({ providers: { other: { custom: true } } }));
		writeFileSync(settingsPath, JSON.stringify({ customSetting: "untouched" }));
		const modelsBefore = readFileSync(modelsPath, "utf8");
		const settingsBefore = readFileSync(settingsPath, "utf8");
		let writes = 0;

		expect(() => saveAnthropicProviderWithWriterForTest(dir, {}, catalog, (path, value) => {
			writes += 1;
			if (path.endsWith(join("omo-mods", "anthropic", "providers.json"))) {
				throw new Error("injected policy write failure");
			}
			writeFileSync(path, JSON.stringify(value));
		})).toThrow("injected policy write failure");
		expect(writes).toBe(3);

		expect(readFileSync(modelsPath, "utf8")).toBe(modelsBefore);
		expect(readFileSync(settingsPath, "utf8")).toBe(settingsBefore);
		expect(existsSync(join(dir, "omo-mods", "anthropic", "providers.json"))).toBe(false);
	});
});
