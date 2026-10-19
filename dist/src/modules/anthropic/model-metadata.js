function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function modelRecord(model) {
    return structuredClone(model);
}
export function anthropicModelCost(model, existing, firstParty) {
    if (!isObject(existing) || !isObject(existing.cost))
        return model.cost;
    const cost = existing.cost;
    if (typeof cost.input !== "number" || typeof cost.output !== "number" || typeof cost.cacheRead !== "number" || typeof cost.cacheWrite !== "number")
        return model.cost;
    const prior = existing.omoModsCatalogCost;
    const tiersEqual = (left, right) => {
        if (left === undefined && right === undefined)
            return true;
        if (!Array.isArray(left) && !Array.isArray(right))
            return left === undefined && right === undefined;
        if (!Array.isArray(left) || !Array.isArray(right))
            return false;
        return left.length === right.length && left.every((tier, index) => {
            const other = right[index];
            if (!isObject(tier) || !isObject(other))
                return false;
            return ["inputTokensAbove", "input", "output", "cacheRead", "cacheWrite"].every((key) => tier[key] === other[key]);
        });
    };
    if (firstParty && isObject(prior) &&
        ["input", "output", "cacheRead", "cacheWrite"].every((key) => cost[key] === prior[key]) &&
        tiersEqual(cost.tiers, prior.tiers))
        return model.cost;
    if (cost.tiers !== undefined) {
        if (!Array.isArray(cost.tiers) || !cost.tiers.every((tier) => isObject(tier) && typeof tier.inputTokensAbove === "number" &&
            ["input", "output", "cacheRead", "cacheWrite"].every((key) => typeof tier[key] === "number")))
            return model.cost;
        const tiers = cost.tiers.flatMap((tier) => {
            if (!isObject(tier))
                return [];
            const inputTokensAbove = tier.inputTokensAbove;
            const input = tier.input;
            const output = tier.output;
            const cacheRead = tier.cacheRead;
            const cacheWrite = tier.cacheWrite;
            if (typeof inputTokensAbove !== "number" || typeof input !== "number" ||
                typeof output !== "number" || typeof cacheRead !== "number" || typeof cacheWrite !== "number")
                return [];
            return [{ inputTokensAbove, input, output, cacheRead, cacheWrite }];
        });
        if (tiers.length !== cost.tiers.length)
            return model.cost;
        return {
            input: cost.input,
            output: cost.output,
            cacheRead: cost.cacheRead,
            cacheWrite: cost.cacheWrite,
            tiers,
        };
    }
    return { input: cost.input, output: cost.output, cacheRead: cost.cacheRead, cacheWrite: cost.cacheWrite };
}
function buildAnthropicModelMetadata(model, policy, existing = {}) {
    const record = modelRecord(model);
    const compat = isObject(record.compat) ? record.compat : {};
    const existingMetadata = isObject(existing) ? existing : {};
    const existingCompat = isObject(existingMetadata.compat) ? existingMetadata.compat : {};
    const firstParty = policy.baseUrl === "https://api.anthropic.com";
    const cleanCompat = {
        ...existingCompat,
        ...compat,
        allowedFallbackModels: [],
        supportsToolReferences: firstParty && compat.supportsToolReferences === true,
    };
    if (!firstParty) {
        for (const key of Object.keys(cleanCompat)) {
            if (/beta|deferred|mid.?convo|server.?fallback/i.test(key))
                delete cleanCompat[key];
        }
        Object.assign(cleanCompat, {
            supportsAnthropicBetas: false,
            supportsDeferredTools: false,
            supportsMidConvoEffort: false,
            supportsMidConvoSystemMessages: false,
            supportsMidConvoToolChanges: false,
        });
    }
    const extraBody = {
        ...(isObject(record.extraBody) ? record.extraBody : {}),
        ...(isObject(existingMetadata.extraBody) ? existingMetadata.extraBody : {}),
        service_tier: policy.serviceTier,
    };
    const { provider: _provider, ...existingFields } = existingMetadata;
    const { provider: _catalogProvider, ...catalogMetadata } = record;
    return {
        ...existingFields,
        ...catalogMetadata,
        id: model.id,
        name: model.name,
        api: "anthropic-messages",
        baseUrl: policy.baseUrl,
        apiKey: `$${policy.keyEnv}`,
        cost: anthropicModelCost(model, existing, policy.baseUrl === "https://api.anthropic.com"),
        omoModsCatalogCost: structuredClone(model.cost),
        cacheRetention: policy.cacheRetention,
        extraBody,
        compat: cleanCompat,
    };
}
export function anthropicModelMetadata(model, policy, existing) {
    return buildAnthropicModelMetadata(model, policy, existing);
}
