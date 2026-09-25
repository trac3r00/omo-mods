function priorityOrder(name, body, known, current) {
    if (name === "pin") {
        const target = typeof body.name === "string" ? body.name : "";
        if (!known.includes(target))
            throw new Error(`unknown account ${target}`);
        return [target, ...(current ?? known).filter((n) => n !== target)];
    }
    return Array.isArray(body.order) ? body.order.filter((n) => typeof n === "string" && known.includes(n)) : [];
}
export function createUsageActions(rt) {
    return async (name, body) => {
        const { engine, store, ledger } = rt.ready();
        const provider = typeof body.provider === "string" ? body.provider : undefined;
        switch (name) {
            case "refresh":
                await engine.refresh();
                rt.announce(await engine.route({ allowPinChange: false }));
                ledger.scan();
                break;
            case "paid": {
                const value = body.value === "never" ? "never" : "last-resort";
                store.saveConfig({ paidPolicy: value });
                await engine.route({ allowPinChange: false });
                break;
            }
            case "steering": {
                const on = body.value === true;
                store.saveConfig({ steering: on });
                if (on)
                    await engine.route({ allowPinChange: false });
                else
                    await engine.releaseAll();
                break;
            }
            case "routing":
                store.saveConfig({ routing: body.value === "native" ? "native" : "priority" });
                break;
            case "pin":
            case "priority": {
                if (!provider)
                    throw new Error("provider required");
                const current = store.config().accountPriority;
                const known = store.snapshot().accounts.filter((a) => a.provider === provider).map((a) => a.account);
                store.saveConfig({ accountPriority: { ...current, [provider]: priorityOrder(name, body, known, current[provider]) } });
                engine.clearManualOverride(provider);
                rt.announce(await engine.route({ allowPinChange: true }));
                break;
            }
            case "auto":
                if (!provider)
                    throw new Error("provider required");
                engine.clearManualOverride(provider);
                rt.announce(await engine.route({ allowPinChange: true }));
                break;
            default:
                throw new Error(`unknown action ${name}`);
        }
        rt.updateStatus();
        return rt.dashboard();
    };
}
