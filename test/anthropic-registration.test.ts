import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Model, Provider, StreamFunction } from "@earendil-works/pi-ai";
import registerAnthropicModule, { loadManagedAnthropicProviders } from "../src/modules/anthropic/index.ts";
import type { NativeAnthropic } from "../src/modules/anthropic/native.ts";

test("managed provider registration routes selected IDs through native stream", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-mods-anthropic-"));
	const policyDir = join(agentDir, "omo-mods", "anthropic");
	mkdirSync(policyDir, { recursive: true });
	writeFileSync(join(policyDir, "providers.json"), JSON.stringify({
		version: 1,
		providers: {
			"team-anthropic": {
				id: "team-anthropic",
				baseUrl: "https://api.anthropic.com",
				keyEnv: "TEAM_ANTHROPIC_KEY",
				models: ["claude-opus-5-5"],
				cacheRetention: "long",
				timeoutMs: 42_000,
				maxRetries: 2,
				maxRetryDelayMs: 5_000,
				serviceTier: "auto",
				fallbacks: [],
			},
		},
	}));

	const model = {
		id: "claude-opus-5-5",
		name: "Claude Opus",
		api: "anthropic-messages" as const,
		provider: "anthropic",
		baseUrl: "https://api.anthropic.com",
		reasoning: true,
		input: ["text", "image"] as const,
		cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 },
		contextWindow: 200_000,
		maxTokens: 16_384,
		compat: { supportsToolReferences: true },
	} satisfies Model<"anthropic-messages">;
	writeFileSync(join(agentDir, "models.json"), JSON.stringify({
		providers: {
			"team-anthropic": {
				models: [{
					...model,
					name: "Persisted Claude Opus",
					contextWindow: 123_456,
					baseUrl: "https://api.anthropic.com",
					apiKey: "$TEAM_ANTHROPIC_KEY",
					cacheRetention: "long",
					extraBody: { service_tier: "auto" },
					compat: { allowedFallbackModels: ["other-provider/other-model"], supportsToolReferences: false },
				}],
			},
		},
	}));
	let streamOptions: Parameters<StreamFunction<"anthropic-messages">>[2] | undefined;
	const nativeStream: StreamFunction<"anthropic-messages"> = (_model, _context, options) => {
		streamOptions = options;
		return {} as ReturnType<StreamFunction<"anthropic-messages">>;
	};
	const native: NativeAnthropic = { catalog: [model], streamSimple: nativeStream };
	let registeredProvider: Provider | undefined;
	const pi = {
		registerProvider: (provider: Provider) => {
			registeredProvider = provider;
		},
		unregisterProvider: () => {},
	} as unknown as ExtensionAPI;

	try {
		await loadManagedAnthropicProviders(pi, agentDir, async () => native);
		expect(registeredProvider?.id).toBe("team-anthropic");
		expect(registeredProvider?.auth.apiKey?.name).toBe("Anthropic API key");
		expect(registeredProvider?.getModels().map(({ id }) => id)).toEqual(["claude-opus-5-5"]);
		expect(registeredProvider?.getModels()[0]).toMatchObject({
			name: "Persisted Claude Opus",
			contextWindow: 123_456,
			compat: { allowedFallbackModels: [], supportsToolReferences: true },
		});
		expect(registeredProvider?.getModels()[0]).not.toHaveProperty("apiKey");

		const provider = registeredProvider;
		if (!provider) throw new Error("managed provider was not registered");
		const context = { messages: [] } as unknown as Parameters<typeof provider.stream>[1];
		provider.stream(model, context, { extraBody: { caller: "stream" } });
		expect(streamOptions).toMatchObject({
			timeoutMs: 42_000,
			maxRetries: 2,
			maxRetryDelayMs: 5_000,
			cacheRetention: "long",
			extraBody: { caller: "stream", service_tier: "auto" },
		});
		provider.streamSimple(model, context, { extraBody: { caller: "simple" } });
		expect(streamOptions).toMatchObject({
			timeoutMs: 42_000,
			maxRetries: 2,
			maxRetryDelayMs: 5_000,
			cacheRetention: "long",
			extraBody: { caller: "simple", service_tier: "auto" },
		});
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("managed provider rejects invalid persisted provider data", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-mods-anthropic-invalid-models-"));
	const policyDir = join(agentDir, "omo-mods", "anthropic");
	mkdirSync(policyDir, { recursive: true });
	writeFileSync(join(policyDir, "providers.json"), JSON.stringify({
		version: 1,
		providers: {
			"team-anthropic": {
				id: "team-anthropic",
				baseUrl: "https://api.anthropic.com",
				keyEnv: "TEAM_ANTHROPIC_KEY",
				models: ["claude-opus-5-5"],
				cacheRetention: "long",
				timeoutMs: 42_000,
				maxRetries: 2,
				maxRetryDelayMs: 5_000,
				serviceTier: "auto",
				fallbacks: [],
			},
		},
	}));
	writeFileSync(join(agentDir, "models.json"), JSON.stringify({
		providers: {
			"team-anthropic": null,
			"anthropic-api": {},
		},
	}));
	const native: NativeAnthropic = {
		catalog: [],
		streamSimple: () => ({} as ReturnType<StreamFunction<"anthropic-messages">>),
	};
	const pi = {
		registerProvider: () => {},
		unregisterProvider: () => {},
	} as unknown as ExtensionAPI;

	try {
		await expect(loadManagedAnthropicProviders(pi, agentDir, async () => native))
			.rejects.toThrow("models.json has no persisted models for managed provider team-anthropic");
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("session start registers an unconfigured native catalog with catalog capabilities", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-mods-anthropic-default-"));
	const models: Model<"anthropic-messages">[] = [
		{
			id: "claude-opus-5-5",
			name: "Claude Opus",
			api: "anthropic-messages",
			provider: "anthropic",
			baseUrl: "https://api.anthropic.com",
			reasoning: true,
			input: ["text", "image"],
			cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 },
			contextWindow: 200_000,
			maxTokens: 16_384,
			compat: { supportsToolReferences: true, allowedFallbackModels: ["claude-haiku-4-5"] },
		},
		{
			id: "claude-haiku-4-5",
			name: "Claude Haiku",
			api: "anthropic-messages",
			provider: "anthropic",
			baseUrl: "https://api.anthropic.com",
			reasoning: false,
			input: ["text", "image"],
			cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 },
			contextWindow: 200_000,
			maxTokens: 8_192,
			compat: { supportsToolReferences: false, allowedFallbackModels: ["claude-opus-5-5"] },
		},
	];
	const nativeStream: StreamFunction<"anthropic-messages"> = () => ({} as ReturnType<StreamFunction<"anthropic-messages">>);
	const native: NativeAnthropic = { catalog: models, streamSimple: nativeStream };
	let registeredProvider: Provider | undefined;
	const pi = {
		registerProvider: (provider: Provider) => { registeredProvider = provider; },
		unregisterProvider: () => {},
	} as unknown as ExtensionAPI;

	try {
		const registered = await loadManagedAnthropicProviders(pi, agentDir, async () => native);
		expect([...registered]).toEqual(["anthropic-api"]);
		expect(registeredProvider?.id).toBe("anthropic-api");
		expect(registeredProvider?.getModels().map(({ id }) => id)).toEqual(["claude-opus-5-5", "claude-haiku-4-5"]);
		expect(registeredProvider?.getModels().map(({ compat }) =>
			compat && "supportsToolReferences" in compat ? compat.supportsToolReferences : undefined,
		)).toEqual([true, false]);
		expect(registeredProvider?.getModels().every(({ compat }) =>
			compat && "allowedFallbackModels" in compat && Array.isArray(compat.allowedFallbackModels) && compat.allowedFallbackModels.length === 0,
		)).toBe(true);
		expect(await registeredProvider?.auth.apiKey?.resolve({
			ctx: { env: async () => undefined, fileExists: async () => false },
			signal: new AbortController().signal,
		})).toBeUndefined();
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("proxy models never inherit first-party tool-reference support", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-mods-anthropic-proxy-"));
	const policyDir = join(agentDir, "omo-mods", "anthropic");
	mkdirSync(policyDir, { recursive: true });
	writeFileSync(join(policyDir, "providers.json"), JSON.stringify({
		version: 1,
		providers: {
			"vendor-api": {
				id: "vendor-api",
				baseUrl: "https://proxy.example",
				keyEnv: "VENDOR_ANTHROPIC_KEY",
				models: ["claude-haiku-4-5"],
				cacheRetention: "short",
				timeoutMs: 300_000,
				maxRetries: 1,
				maxRetryDelayMs: 10_000,
				serviceTier: "standard_only",
				fallbacks: [],
			},
		},
	}));
	const model: Model<"anthropic-messages"> = {
		id: "claude-haiku-4-5",
		name: "Claude Haiku",
		api: "anthropic-messages",
		provider: "anthropic",
		baseUrl: "https://api.anthropic.com",
		reasoning: false,
		input: ["text", "image"],
		cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 },
		contextWindow: 200_000,
		maxTokens: 8_192,
		compat: { supportsToolReferences: true },
	};
	writeFileSync(join(agentDir, "models.json"), JSON.stringify({
		providers: {
			"vendor-api": {
				models: [{
					...model,
					apiKey: "$VENDOR_ANTHROPIC_KEY",
					compat: {
						...model.compat,
						supportsAnthropicBetas: true,
						supportsDeferredTools: true,
						supportsMidConvoEffort: true,
						supportsMidConvoSystemMessages: true,
						supportsMidConvoToolChanges: true,
					},
				}],
			},
		},
	}));
	const nativeStream: StreamFunction<"anthropic-messages"> = () => ({} as ReturnType<StreamFunction<"anthropic-messages">>);
	let registeredProvider: Provider | undefined;
	const pi = {
		registerProvider: (provider: Provider) => { registeredProvider = provider; },
		unregisterProvider: () => {},
	} as unknown as ExtensionAPI;
	try {
		await loadManagedAnthropicProviders(pi, agentDir, async () => ({ catalog: [model], streamSimple: nativeStream }));
		expect(registeredProvider?.id).toBe("vendor-api");
		expect(registeredProvider?.getModels()[0]?.compat).toMatchObject({
			supportsToolReferences: false,
			supportsAnthropicBetas: false,
			supportsDeferredTools: false,
			supportsMidConvoEffort: false,
			supportsMidConvoSystemMessages: false,
			supportsMidConvoToolChanges: false,
		});
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("session start reports malformed policy without eager loading", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-mods-anthropic-error-"));
	const policyDir = join(agentDir, "omo-mods", "anthropic");
	mkdirSync(policyDir, { recursive: true });
	writeFileSync(join(policyDir, "providers.json"), "{");
	let sessionStart: ((event: unknown, ctx: {
		agentDir: string;
		ui: { notify(message: string, level: "error"): void };
	}) => Promise<void>) | undefined;
	const notifications: string[] = [];
	let registrations = 0;
	const pi = {
		on: (_event: string, handler: typeof sessionStart) => { sessionStart = handler; },
		registerProvider: () => { registrations++; },
		unregisterProvider: () => {},
	} as unknown as ExtensionAPI;

	try {
		registerAnthropicModule(pi);
		expect(sessionStart).toBeDefined();
		expect(registrations).toBe(0);
		await sessionStart?.({}, {
			agentDir,
			ui: { notify: (message) => notifications.push(message) },
		});
		expect(notifications).toHaveLength(1);
		expect(notifications[0]).toContain("JSON");
		expect(registrations).toBe(0);
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});
