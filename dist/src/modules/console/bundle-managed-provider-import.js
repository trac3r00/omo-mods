import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseAnthropicSetup } from "../anthropic/config.js";
import { isRecord, MODELS_KEYS, readJson, registry } from "./bundle-format.js";
export function importManagedProviders(o) {
    if (!existsSync(o.policyBundle))
        return;
    const document = o.incomingPolicyDocument;
    const modelDocument = readJson(join(o.root, "agent", "models-managed-anthropic.json"));
    if (!isRecord(document) || document.version !== 1 || !isRecord(document.providers) ||
        !isRecord(modelDocument) || !isRecord(modelDocument.providers)) {
        throw new Error("Invalid managed Anthropic bundle payload");
    }
    const validated = [];
    const localPolicyFile = join(o.agentDir, "omo-mods", "anthropic", "providers.json");
    const currentPolicyDocument = readJson(localPolicyFile);
    const currentPolicies = isRecord(currentPolicyDocument) && currentPolicyDocument.version === 1 && isRecord(currentPolicyDocument.providers)
        ? currentPolicyDocument.providers
        : {};
    const localModels = readJson(join(o.agentDir, "models.json"));
    const localProviders = registry(localModels, MODELS_KEYS)?.entries ?? {};
    for (const [id, raw] of Object.entries(document.providers)) {
        const policy = parseAnthropicSetup(raw);
        if (id !== policy.id)
            throw new Error("Managed Anthropic policy key does not match its id");
        const provider = modelDocument.providers[id];
        if (!isRecord(provider) || provider.api !== "anthropic-messages" || provider.baseUrl !== policy.baseUrl ||
            provider.apiKey !== `$${policy.keyEnv}` || !Array.isArray(provider.models)) {
            throw new Error(`Managed Anthropic provider ${id} does not match its policy`);
        }
        for (const modelId of policy.models) {
            const model = provider.models.find((entry) => isRecord(entry) && entry.id === modelId);
            if (!isRecord(model) || model.api !== "anthropic-messages" || model.apiKey !== `$${policy.keyEnv}` ||
                model.cacheRetention !== policy.cacheRetention || !isRecord(model.extraBody) ||
                model.extraBody.service_tier !== policy.serviceTier) {
                throw new Error(`Managed Anthropic model ${id}/${modelId} does not match its policy`);
            }
        }
        const alreadyManaged = currentPolicies[id] !== undefined;
        if (alreadyManaged) {
            const existing = parseAnthropicSetup(currentPolicies[id]);
            if (JSON.stringify(existing) !== JSON.stringify(policy))
                throw new Error(`Refusing inconsistent managed Anthropic policy overwrite: ${id}`);
        }
        const localProvider = localProviders[id];
        if (localProvider !== undefined && !alreadyManaged)
            throw new Error(`Refusing unmanaged Anthropic provider collision: ${id}`);
        if (alreadyManaged && localProvider === undefined)
            throw new Error(`Refusing inconsistent managed Anthropic provider state: ${id}`);
        if (localProvider !== undefined && JSON.stringify(localProvider) !== JSON.stringify(provider)) {
            throw new Error(`Refusing inconsistent managed Anthropic provider overwrite: ${id}`);
        }
        if (!alreadyManaged)
            validated.push({ id, policy, provider });
    }
    if (!validated.length)
        return;
    const target = join(o.agentDir, "models.json");
    const current = isRecord(localModels) ? localModels : {};
    const registryKey = registry(current, MODELS_KEYS)?.key ?? "providers";
    const mergedProviders = { ...localProviders, ...Object.fromEntries(validated.map(({ id, provider }) => [id, provider])) };
    o.backup(target, "agent/models.json");
    o.write(target, `${JSON.stringify({ ...current, [registryKey]: mergedProviders }, null, 2)}\n`);
    const nextPolicies = { ...currentPolicies, ...Object.fromEntries(validated.map(({ id, policy }) => [id, policy])) };
    const policyTarget = join(o.agentDir, "omo-mods", "anthropic", "providers.json");
    o.backup(policyTarget, "agent/omo-mods/anthropic/providers.json");
    o.write(policyTarget, `${JSON.stringify({ version: 1, providers: nextPolicies }, null, 2)}\n`, 0o600);
    const settingsTarget = join(o.agentDir, "settings.json");
    const currentSettingsValue = readJson(settingsTarget);
    if (existsSync(settingsTarget) && !isRecord(currentSettingsValue)) {
        o.actions.push("settings.json: kept yours (unreadable)");
        return;
    }
    const currentSettings = isRecord(currentSettingsValue) ? currentSettingsValue : {};
    const retry = isRecord(currentSettings.retry) ? currentSettings.retry : {};
    const retryProviders = isRecord(retry.providers) ? retry.providers : {};
    const fallbackChains = isRecord(currentSettings.fallbackChains) ? currentSettings.fallbackChains : {};
    const nextRetryProviders = { ...retryProviders };
    const nextFallbackChains = { ...fallbackChains };
    for (const { id, policy } of validated) {
        const providerRetry = isRecord(retryProviders[id]) ? retryProviders[id] : {};
        const turn = isRecord(providerRetry.turn) ? providerRetry.turn : {};
        nextRetryProviders[id] = { ...providerRetry, turn: { ...turn, maxRetries: 0 } };
        for (const modelId of policy.models)
            nextFallbackChains[`${id}/${modelId}`] = policy.fallbacks;
        o.actions.push(`anthropic provider ${id}: added (key from $${policy.keyEnv})`);
    }
    const nextSettings = {
        ...currentSettings,
        retry: { ...retry, providers: nextRetryProviders },
        fallbackChains: nextFallbackChains,
    };
    if (JSON.stringify(nextSettings) !== JSON.stringify(currentSettings)) {
        o.backup(settingsTarget, "agent/settings.json");
        o.write(settingsTarget, `${JSON.stringify(nextSettings, null, 2)}\n`);
    }
}
