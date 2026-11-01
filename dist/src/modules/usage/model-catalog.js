export function updateModelCatalog(store, registry, now) {
    const known = store.models();
    const hasKnownModels = Object.keys(known).length > 0;
    const available = new Set(registry.getAvailable().map((m) => `${m.provider}/${m.id}`));
    const added = [];
    const next = {};
    for (const model of registry.getAll()) {
        const key = `${model.provider}/${model.id}`;
        const prior = known[key];
        const info = {
            provider: model.provider,
            id: model.id,
            ...(model.name === undefined ? {} : { name: model.name }),
            ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
            ...(model.reasoning === undefined ? {} : { reasoning: model.reasoning }),
            firstSeen: prior?.firstSeen ?? now,
            lastSeen: now,
            available: available.has(key),
        };
        if (!prior && hasKnownModels)
            added.push(info);
        next[key] = info;
    }
    for (const [key, prior] of Object.entries(known))
        if (!next[key])
            next[key] = { ...prior, available: false };
    store.saveModels(next);
    return { total: Object.keys(next).length, available: available.size, added };
}
