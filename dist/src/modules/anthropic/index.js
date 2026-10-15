import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAnthropicSetup } from "./config.js";
import { loginAnthropicApiKey } from "./login.js";
import { loadNativeAnthropic } from "./native.js";
import { anthropicModelMetadata, readAnthropicPolicies } from "./store.js";
import { anthropicModelCost } from "./model-metadata.js";
import { createAnthropicStream } from "./runtime.js";
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isProviderChatModel(value) {
    if (!isRecord(value) || (value.type !== undefined && value.type !== "chat"))
        return false;
    if (typeof value.id !== "string" || typeof value.name !== "string" || value.api !== "anthropic-messages")
        return false;
    if (typeof value.reasoning !== "boolean" || typeof value.contextWindow !== "number" || typeof value.maxTokens !== "number")
        return false;
    if (!Array.isArray(value.input) || !value.input.every((input) => input === "text" || input === "image" || input === "video"))
        return false;
    const cost = value.cost;
    if (!isRecord(cost))
        return false;
    return ["input", "output", "cacheRead", "cacheWrite"].every((key) => typeof cost[key] === "number");
}
function persistedModels(agentDir, policy) {
    const parsed = JSON.parse(readFileSync(join(agentDir, "models.json"), "utf8"));
    const provider = isRecord(parsed) && isRecord(parsed.providers)
        ? parsed.providers[policy.id]
        : undefined;
    if (!isRecord(provider) || !Array.isArray(provider.models)) {
        throw new Error(`models.json has no persisted models for managed provider ${policy.id}`);
    }
    const entries = provider.models;
    return policy.models.map((id) => {
        const model = entries.find((entry) => isRecord(entry) && entry.id === id);
        if (!isProviderChatModel(model))
            throw new Error(`models.json has no valid persisted metadata for ${policy.id}/${id}`);
        return model;
    });
}
function hasUnmanagedModelProvider(agentDir, id, managed) {
    const path = join(agentDir, "models.json");
    if (managed.has(id) || !existsSync(path))
        return false;
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (!isRecord(parsed) || !isRecord(parsed.providers))
        return false;
    return Object.hasOwn(parsed.providers, id);
}
function providerModels(policy, native, persisted = []) {
    return (persisted.length > 0 ? persisted : native.catalog.filter(({ id }) => policy.models.includes(id)))
        .map((stored) => {
        const catalogModel = native.catalog.find(({ id }) => id === stored.id);
        if (!catalogModel)
            throw new Error(`unknown Anthropic model: ${stored.id}`);
        const { compat } = anthropicModelMetadata(catalogModel, policy, stored);
        return {
            ...catalogModel,
            name: stored.name,
            reasoning: stored.reasoning,
            input: stored.input,
            cost: anthropicModelCost(catalogModel, stored, policy.baseUrl === "https://api.anthropic.com"),
            contextWindow: stored.contextWindow,
            maxTokens: stored.maxTokens,
            provider: policy.id,
            baseUrl: policy.baseUrl,
            cacheRetention: policy.cacheRetention,
            compat,
        };
    });
}
function providerFor(policy, native, models, agentDir, pi, registered) {
    const auth = {
        name: "Anthropic API key",
        login: async (interaction) => {
            const result = await loginAnthropicApiKey({
                agentDir,
                providerId: policy.id,
                catalog: native.catalog,
                interaction,
            });
            const updatedModels = providerModels(result.policy, native, persistedModels(agentDir, result.policy));
            pi.registerProvider(providerFor(result.policy, native, updatedModels, agentDir, pi, registered));
            registered.add(result.policy.id);
            return result.credential;
        },
        check: async ({ ctx, credential, signal }) => {
            signal.throwIfAborted();
            if (credential?.key)
                return { type: "api_key", source: "stored credential" };
            const key = await ctx.env(policy.keyEnv);
            signal.throwIfAborted();
            return key ? { type: "api_key", source: policy.keyEnv } : undefined;
        },
        resolve: async ({ ctx, credential, signal }) => {
            signal.throwIfAborted();
            const key = credential?.key || await ctx.env(policy.keyEnv);
            signal.throwIfAborted();
            return key
                ? { auth: { apiKey: key }, source: credential?.key ? "stored credential" : policy.keyEnv }
                : undefined;
        },
    };
    const stream = createAnthropicStream(policy, native.stream ?? native.streamSimple, agentDir);
    return {
        id: policy.id,
        name: policy.id === "anthropic-api" ? "Anthropic API" : policy.id,
        baseUrl: policy.baseUrl,
        auth: { apiKey: auth },
        getModels: () => models,
        stream,
        streamSimple: createAnthropicStream(policy, native.streamSimple, agentDir),
    };
}
export async function loadManagedAnthropicProviders(pi, agentDir, loadNative = loadNativeAnthropic, registered = new Set()) {
    const policies = readAnthropicPolicies(agentDir);
    const managedIds = new Set(policies.map(({ id }) => id));
    const defaultId = "anthropic-api";
    const registerDefault = !managedIds.has(defaultId) && !hasUnmanagedModelProvider(agentDir, defaultId, managedIds);
    const desired = new Set([...managedIds, ...(registerDefault ? [defaultId] : [])]);
    for (const id of registered) {
        if (!desired.has(id))
            pi.unregisterProvider(id);
    }
    if (desired.size === 0)
        return desired;
    const native = await loadNative();
    if (registerDefault) {
        const policy = parseAnthropicSetup({
            id: defaultId,
            models: native.catalog.map(({ id }) => id),
        });
        const models = providerModels(policy, native);
        pi.registerProvider(providerFor(policy, native, models, agentDir, pi, registered));
    }
    for (const policy of policies) {
        const models = providerModels(policy, native, persistedModels(agentDir, policy));
        pi.registerProvider(providerFor(policy, native, models, agentDir, pi, registered));
    }
    return desired;
}
export default function register(pi) {
    let registered = new Set();
    pi.on("session_start", async (_event, ctx) => {
        try {
            registered = await loadManagedAnthropicProviders(pi, ctx.agentDir, loadNativeAnthropic, registered);
        }
        catch (error) {
            ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
        }
    });
}
