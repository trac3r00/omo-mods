function priorityOrder(body, known) {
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
            case "refresh-console":
                await engine.refresh({ forceConsole: true });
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
                if (!provider)
                    throw new Error("provider required");
                if (typeof body.name !== "string")
                    throw new Error("account required");
                if (!engine.pool)
                    throw new Error("native account routing unavailable");
                await engine.pool.pinManually(provider, body.name);
                {
                    const routing = store.routing();
                    routing.manualOverride[provider] = { name: body.name, since: Date.now() };
                    delete routing.pins[provider];
                    store.saveRouting(routing);
                }
                break;
            case "priority": {
                if (!provider)
                    throw new Error("provider required");
                const current = store.config().accountPriority;
                const known = store.snapshot().accounts.filter((a) => a.provider === provider).map((a) => a.account);
                store.saveConfig({ accountPriority: { ...current, [provider]: priorityOrder(body, known) } });
                // A pin-routed engine has its pin replaced by the next route; a natively ranking pool is never pinned by routing.
                if (engine.pool?.ordersNatively)
                    await engine.pool.clearManualPin(provider);
                engine.clearManualOverride(provider);
                rt.announce(await engine.route({ allowPinChange: true }));
                break;
            }
            case "auto":
                if (!provider)
                    throw new Error("provider required");
                await engine.pool?.clearManualPin(provider);
                engine.clearManualOverride(provider);
                rt.announce(await engine.route({ allowPinChange: true }));
                break;
            default:
                throw new Error(`unknown action ${name}`);
        }
        await rt.refreshIdentity();
        rt.updateStatus();
        return rt.dashboard();
    };
}
