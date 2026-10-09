import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeJsonAtomic } from "../usage/util.ts";
import { parseAnthropicSetup, type AnthropicPolicy, type AnthropicSetupInput } from "./config.ts";
import { anthropicModelMetadata } from "./model-metadata.ts";
import type { NativeAnthropic } from "./native.ts";
export { anthropicModelMetadata } from "./model-metadata.ts";

type JsonObject = Record<string, unknown>;
type CatalogModel = NativeAnthropic["catalog"][number];
type ProviderDocument = { version: 1; providers: Record<string, AnthropicPolicy> };
export type AnthropicSetupState = {
	policies: (AnthropicPolicy & { keyPresent: boolean })[];
	watchdogs: { streamStartTimeoutMs?: number; idleTimeoutMs?: number };
};

const POLICY_RELATIVE_PATH = join("omo-mods", "anthropic", "providers.json");

function isObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readObject(path: string): JsonObject {
	if (!existsSync(path)) return {};
	const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
	if (!isObject(parsed)) throw new Error(`${path} must contain a JSON object`);
	if (!isObject(parsed.providers) && parsed.providers !== undefined) throw new Error(`${path}.providers must be an object`);
	if (path.endsWith("settings.json")) {
		if (!isObject(parsed.retry) && parsed.retry !== undefined) throw new Error(`${path}.retry must be an object`);
		if (!isObject(parsed.fallbackChains) && parsed.fallbackChains !== undefined) throw new Error(`${path}.fallbackChains must be an object`);
	}
	return parsed;
}

function readPoliciesDocument(path: string): ProviderDocument {
	if (!existsSync(path)) return { version: 1, providers: {} };
	const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
	if (!isObject(parsed) || parsed.version !== 1 || !isObject(parsed.providers)) {
		throw new Error(`${path} must be a version 1 Anthropic provider document`);
	}
	for (const [id, policy] of Object.entries(parsed.providers)) {
		if (!isObject(policy) || policy.id !== id || typeof policy.keyEnv !== "string") {
			throw new Error(`${path} contains an invalid provider policy`);
		}
		const validated = parseAnthropicSetup(policy);
		if (validated.id !== id || validated.keyEnv !== policy.keyEnv) {
			throw new Error(`${path} contains a mismatched provider policy`);
		}
	}
	return parsed as ProviderDocument;
}

function objectAt(root: JsonObject, key: string, path: string): JsonObject {
	const value = root[key];
	if (value === undefined) return {};
	if (!isObject(value)) throw new Error(`${path}.${key} must be an object`);
	return value;
}

function firstDefined(root: JsonObject, keys: string[]): number | undefined {
	for (const key of keys) {
		const value = root[key];
		if (typeof value === "number" && Number.isFinite(value)) return value;
	}
	return undefined;
}

function keyPresent(keyEnv: string): boolean {
	return typeof process.env[keyEnv] === "string" && process.env[keyEnv] !== "";
}

function hasStoredApiKey(credential: unknown): boolean {
	if (!isObject(credential)) return false;
	if (credential.type === "api_key" && typeof credential.key === "string" && credential.key !== "") return true;
	const accounts = credential.accounts;
	if (Array.isArray(accounts)) return accounts.some(hasStoredApiKey);
	return isObject(accounts) && Object.values(accounts).some(hasStoredApiKey);
}

export function readAnthropicPolicies(agentDir: string): AnthropicPolicy[] {
	return Object.values(readPoliciesDocument(join(agentDir, POLICY_RELATIVE_PATH)).providers);
}

export function anthropicSetupState(agentDir: string): AnthropicSetupState {
	const policies = readAnthropicPolicies(agentDir);
	const credentials = readObject(join(agentDir, "auth.json"));
	const settings = readObject(join(agentDir, "settings.json"));
	const retry = objectAt(settings, "retry", "settings.json");
	const streamRetry = objectAt(retry, "stream", "settings.retry");
	return {
		policies: policies.map((policy) => ({
			...policy,
			keyPresent: keyPresent(policy.keyEnv) || hasStoredApiKey(credentials[policy.id]),
		})),
		watchdogs: {
			streamStartTimeoutMs: firstDefined(streamRetry, ["startTimeoutMs"]),
			idleTimeoutMs: firstDefined(retry, ["idleTimeoutMs"]),
		},
	};
}

type AtomicJsonWriter = (path: string, value: unknown) => void;

function writeFilesWithRollback(
	files: readonly (readonly [string, unknown])[],
	writer: AtomicJsonWriter,
): void {
	const originals = files.map(([path]) => ({
		path,
		existed: existsSync(path),
		content: existsSync(path) ? readFileSync(path) : undefined,
	}));
	const written: string[] = [];
	try {
		for (const [path, value] of files) {
			writer(path, value);
			written.push(path);
		}
	} catch (error) {
		for (const original of originals) {
			if (!written.includes(original.path)) continue;
			if (original.existed && original.content) {
				try {
					const restorePath = `${original.path}.rollback`;
					writeFileSync(restorePath, original.content, { mode: 0o600 });
					renameSync(restorePath, original.path);
				} catch {
					rmSync(`${original.path}.rollback`, { force: true });
				}
			} else {
				rmSync(original.path, { force: true });
			}
		}
		throw error;
	}
}

export function writeAnthropicFilesWithRollbackForTest(
	files: readonly (readonly [string, unknown])[],
	writer: AtomicJsonWriter,
): void {
	writeFilesWithRollback(files, writer);
}

function saveAnthropicProviderWithWriter(
	agentDir: string,
	input: AnthropicSetupInput | unknown,
	catalog: readonly CatalogModel[],
	writer: AtomicJsonWriter,
): AnthropicPolicy {
	const policy = parseAnthropicSetup(input);
	const modelsPath = join(agentDir, "models.json");
	const settingsPath = join(agentDir, "settings.json");
	const policiesPath = join(agentDir, POLICY_RELATIVE_PATH);
	const models = readObject(modelsPath);
	const settings = readObject(settingsPath);
	const policies = readPoliciesDocument(policiesPath);
	const existingProvider = objectAt(models, "providers", "models.json");
	const priorPolicy = policies.providers[policy.id];
	const managed = priorPolicy !== undefined;
	if (existingProvider[policy.id] !== undefined && !managed) {
		throw new Error(`provider ${policy.id} already exists and is not managed by omo-mods`);
	}
	const currentProvider = isObject(existingProvider[policy.id]) ? existingProvider[policy.id] as JsonObject : {};
	const existingModels = Array.isArray(currentProvider.models)
		? currentProvider.models.filter(isObject)
		: [];
	const selected = policy.models.map((modelId) => {
		const model = catalog.find((entry) => entry.id === modelId);
		if (!model) throw new Error(`unknown Anthropic model: ${modelId}`);
		const previous = existingModels.find((entry) => entry.id === modelId) ?? {};
		return [modelId, anthropicModelMetadata(model, policy, previous)] as const;
	});

	const providers = { ...existingProvider };
	providers[policy.id] = {
		...currentProvider,
		baseUrl: policy.baseUrl,
		api: "anthropic-messages",
		apiKey: `$${policy.keyEnv}`,
		models: selected.map(([, model]) => model),
	};
	const settingsRetry = objectAt(settings, "retry", "settings.json");
	const retryProviders = objectAt(settingsRetry, "providers", "settings.retry");
	const providerRetry = objectAt(retryProviders, policy.id, "settings.retry.providers");
	const turn = objectAt(providerRetry, "turn", `settings.retry.providers.${policy.id}`);
	const fallbackChains = { ...objectAt(settings, "fallbackChains", "settings.json") };
	for (const previousModel of priorPolicy?.models ?? []) {
		if (!policy.models.includes(previousModel)) delete fallbackChains[`${policy.id}/${previousModel}`];
	}
	for (const modelId of policy.models) fallbackChains[`${policy.id}/${modelId}`] = policy.fallbacks;
	const nextSettings: JsonObject = {
		...settings,
		retry: { ...settingsRetry, providers: { ...retryProviders, [policy.id]: { ...providerRetry, turn: { ...turn, maxRetries: 0 } } } },
		fallbackChains,
	};
	const nextPolicies: ProviderDocument = { version: 1, providers: { ...policies.providers, [policy.id]: policy } };
	const nextModels: JsonObject = { ...models, providers };
	writeFilesWithRollback([
		[modelsPath, nextModels],
		[settingsPath, nextSettings],
		[policiesPath, nextPolicies],
	], writer);
	return policy;
}

export function saveAnthropicProvider(
	agentDir: string,
	input: AnthropicSetupInput | unknown,
	catalog: readonly CatalogModel[],
): AnthropicPolicy {
	return saveAnthropicProviderWithWriter(agentDir, input, catalog, writeJsonAtomic);
}

export function saveAnthropicProviderWithWriterForTest(
	agentDir: string,
	input: AnthropicSetupInput | unknown,
	catalog: readonly CatalogModel[],
	writer: AtomicJsonWriter,
): AnthropicPolicy {
	return saveAnthropicProviderWithWriter(agentDir, input, catalog, writer);
}
