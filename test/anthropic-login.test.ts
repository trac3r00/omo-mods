import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Credential, CredentialStore, Model, Provider, StreamFunction } from "@earendil-works/pi-ai";
import { engineEntryCandidates } from "../src/shared/engine.ts";
import { existsSync } from "node:fs";
import { loginAnthropicApiKey } from "../src/modules/anthropic/login.ts";
import { loadManagedAnthropicProviders } from "../src/modules/anthropic/index.ts";
import type { NativeAnthropic } from "../src/modules/anthropic/native.ts";
import { anthropicSetupState, saveAnthropicProvider } from "../src/modules/anthropic/store.ts";

function catalogModel(): Model<"anthropic-messages"> {
	return {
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
		compat: { supportsToolReferences: true },
	};
}

function nativeAnthropic(): NativeAnthropic {
	const stream: StreamFunction<"anthropic-messages"> = () => ({}) as ReturnType<StreamFunction<"anthropic-messages">>;
	return { catalog: [catalogModel()], streamSimple: stream };
}

function tempAgentDir(): string {
	return mkdtempSync(join(tmpdir(), "omo-anthropic-login-"));
}

test("setup state recognizes stored API credentials without exposing them", () => {
	const agentDir = tempAgentDir();
	try {
		saveAnthropicProvider(agentDir, {}, [catalogModel()]);
		const key = "not-for-setup-state";
		writeFileSync(join(agentDir, "auth.json"), JSON.stringify({
			"anthropic-api": { type: "api_key", key },
		}));
		const state = anthropicSetupState(agentDir);
		expect(state.policies[0]?.keyPresent).toBe(true);
		expect(JSON.stringify(state)).not.toContain(key);
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("cancelled native login leaves provider configuration untouched", async () => {
	const agentDir = tempAgentDir();
	const prompts: string[] = [];
	try {
		let loginError: unknown;
		try {
			await loginAnthropicApiKey({
				agentDir,
				providerId: "anthropic-api",
				catalog: [catalogModel()],
				interaction: {
					prompt: async (value) => {
						prompts.push(value.type);
						if (value.type === "select") return "defaults";
						throw new Error("cancelled");
					},
					notify: () => {},
				},
			});
		} catch (error) {
			loginError = error;
		}
		expect(loginError).toMatchObject({ message: "cancelled" });
		expect(prompts).toEqual(["select", "secret"]);
		expect(() => readFileSync(join(agentDir, "models.json"))).toThrow();
		expect(() => readFileSync(join(agentDir, "settings.json"))).toThrow();
		expect(() => readFileSync(join(agentDir, "omo-mods", "anthropic", "providers.json"))).toThrow();
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("native login keeps current settings when selected", async () => {
	const agentDir = tempAgentDir();
	try {
		const existing = saveAnthropicProvider(agentDir, {
			id: "anthropic-api",
			models: [catalogModel().id],
			cacheRetention: "none",
		}, [catalogModel()]);
		const promptTypes: string[] = [];
		const selectOptions: string[][] = [];
		const result = await loginAnthropicApiKey({
			agentDir,
			providerId: "anthropic-api",
			catalog: [catalogModel()],
			interaction: {
				prompt: async (value) => {
					promptTypes.push(value.type);
					if (value.type !== "select") return "current-key";
					selectOptions.push(value.options.map(({ id }) => id));
					return "current";
				},
				notify: () => {},
			},
		});

		expect(promptTypes).toEqual(["select", "secret"]);
		expect(selectOptions).toEqual([["current", "customize"]]);
		expect(result.policy).toEqual(existing);
		expect(result.credential).toEqual({ type: "api_key", key: "current-key" });
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("native login customization uses existing values for blank URL and model", async () => {
	const agentDir = tempAgentDir();
	try {
		const existing = saveAnthropicProvider(agentDir, {
			id: "anthropic-api",
			models: [catalogModel().id],
			cacheRetention: "none",
		}, [catalogModel()]);
		const promptTypes: string[] = [];
		const selectOptions: string[][] = [];
		const result = await loginAnthropicApiKey({
			agentDir,
			providerId: "anthropic-api",
			catalog: [catalogModel()],
			interaction: {
				prompt: async (value) => {
					promptTypes.push(value.type);
					if (value.type === "text") return "";
					if (value.type === "secret") return "custom-key";
					if (value.type !== "select") throw new Error(`Unexpected prompt type: ${value.type}`);
					selectOptions.push(value.options.map(({ id }) => id));
					if (selectOptions.length === 1) return "customize";
					return selectOptions.length === 2 ? "" : "long";
				},
				notify: () => {},
			},
		});

		expect(promptTypes).toEqual(["select", "text", "select", "select", "secret"]);
		expect(selectOptions).toEqual([
			["current", "customize"],
			["claude-opus-5-5"],
			["none", "short", "long"],
		]);
		expect(result.policy).toMatchObject({
			id: existing.id,
			baseUrl: existing.baseUrl,
			models: existing.models,
			cacheRetention: "long",
		});
		expect(result.credential).toEqual({ type: "api_key", key: "custom-key" });
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
});

test("native login persists credentials and reloads managed models through ModelRuntime", async () => {
	const agentDir = tempAgentDir();
	const engineEntry = engineEntryCandidates().find(existsSync);
	if (!engineEntry) throw new Error("Installed engine not found");
	const { ModelRuntime }: typeof import("../.host/senpi/dist/core/model-runtime.js") =
		await import(new URL("./core/model-runtime.js", pathToFileURL(engineEntry)).href);
	const stored = new Map<string, Credential>();
	const credentials: CredentialStore = {
		read: async (providerId) => stored.get(providerId),
		list: async () => [...stored.keys()].map((providerId) => ({ providerId, type: "api_key" as const })),
		modify: async (providerId, update) => {
			const next = await update(stored.get(providerId));
			if (next) stored.set(providerId, next);
			return next;
		},
		delete: async (providerId) => { stored.delete(providerId); },
	};
	const runtime = await ModelRuntime.create({
		credentials,
		agentDir,
		modelsPath: null,
		allowModelNetwork: false,
		refreshOnCreate: false,
	});
	let registration: Promise<unknown> | undefined;
	const pi = {
		registerProvider: (provider: Provider) => {
			registration = runtime.registerNativeProvider(provider, { refresh: false });
		},
		unregisterProvider: (providerId: string) => runtime.unregisterProvider(providerId),
	} as unknown as ExtensionAPI;

	const previousEnv = process.env.ANTHROPIC_API_KEY;
	process.env.ANTHROPIC_API_KEY = "ambient-key";
	try {
		await loadManagedAnthropicProviders(pi, agentDir, async () => nativeAnthropic());
		await registration;

		const answers = ["defaults", "stored-key"];
		await runtime.login("anthropic-api", "api_key", {
			prompt: async () => {
				const answer = answers.shift();
				if (answer === undefined) throw new Error("unexpected login prompt");
				return answer;
			},
			notify: () => {},
		});
		await registration;

		const result = await runtime.getAuth("anthropic-api");
		expect(result?.auth.apiKey).toBe("stored-key");
		expect(result?.source).toBe("stored credential");
		expect(runtime.getModels().some(({ provider, id }) => provider === "anthropic-api" && id === "claude-opus-5-5")).toBe(true);
		expect(stored.get("anthropic-api")).toEqual({ type: "api_key", key: "stored-key" });
		for (const path of ["models.json", "settings.json", join("omo-mods", "anthropic", "providers.json")]) {
			expect(readFileSync(join(agentDir, path), "utf8")).not.toContain("stored-key");
		}
	} finally {
		if (previousEnv === undefined) delete process.env.ANTHROPIC_API_KEY;
		else process.env.ANTHROPIC_API_KEY = previousEnv;
		rmSync(agentDir, { recursive: true, force: true });
	}
});
