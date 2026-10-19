const haiku55Cost = {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    tiers: [{ inputTokensAbove: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }],
};
/** Apply only documented, current Anthropic catalog facts; leave host metadata authoritative otherwise. */
export function enrichAnthropicCatalog(catalog) {
    let hasHaiku55 = false;
    const enriched = catalog.map((model) => {
        if (model.id === "claude-haiku-5-5") {
            hasHaiku55 = true;
            const knownBaseRates = model.cost.input === 0.1 && model.cost.output === 0.5 &&
                model.cost.cacheRead === 0.01 && model.cost.cacheWrite === 0.125;
            const cost = knownBaseRates
                ? { ...model.cost, tiers: model.cost.tiers?.length ? model.cost.tiers : haiku55Cost.tiers }
                : model.cost;
            return {
                ...model,
                name: model.name || "Claude Haiku 5.5",
                contextWindow: 1_000_000,
                maxTokens: 128_000,
                reasoning: true,
                input: ["text", "image"],
                cost: knownBaseRates ? cost : model.cost,
                compat: {
                    ...model.compat,
                    forceAdaptiveThinking: true,
                    supportsTemperature: false,
                    supportsToolReferences: false,
                },
                thinkingLevelMap: model.thinkingLevelMap ?? { minimal: "low", low: "low", medium: "medium", high: "high", xhigh: "high" },
                defaultThinkingLevel: model.defaultThinkingLevel ?? "medium",
                supportsAssistantPrefill: false,
            };
        }
        if (model.id === "claude-sonnet-5-5" && model.cost.input === 2 && model.cost.output === 10 && model.cost.cacheRead === 0.2) {
            return { ...model, cost: { ...model.cost, cacheRead: 0.1 } };
        }
        return model;
    });
    if (!hasHaiku55) {
        enriched.push({
            api: "anthropic-messages",
            provider: "anthropic",
            id: "claude-haiku-5-5",
            name: "Claude Haiku 5.5",
            baseUrl: "https://api.anthropic.com",
            reasoning: true,
            input: ["text", "image"],
            cost: haiku55Cost,
            contextWindow: 1_000_000,
            maxTokens: 128_000,
            compat: { forceAdaptiveThinking: true, supportsTemperature: false, supportsToolReferences: false },
            thinkingLevelMap: { minimal: "low", low: "low", medium: "medium", high: "high", xhigh: "high" },
            defaultThinkingLevel: "medium",
            supportsAssistantPrefill: false,
        });
    }
    return enriched;
}
