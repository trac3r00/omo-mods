import { join } from "node:path";
import { emitAlert } from "../../shared/alerts.js";
import { extensionPackageRoot } from "../../shared/paths.js";
import { onBeforeAgentStart } from "../../shared/preview.js";
import { safeInterval, safeTimeout } from "../../shared/timers.js";
import { createUsageActions } from "./actions.js";
import { registerUsageCommand } from "./command.js";
import { updateModelCatalog } from "./model-catalog.js";
import { ROUTED_PROVIDERS } from "./pool.js";
import { UsageRuntime } from "./runtime.js";
import { StatusCache } from "./providers/status.js";
import { registerServerErrorPause } from "./server-pause.js";
const STATUS_REFRESH_MS = 5 * 60_000;
import { apiSpend, capBreach, isApiProvider } from "./insights.js";
import { readJson } from "./util.js";
const EXTENSION_VERSION = readJson(join(extensionPackageRoot(), "package.json"), {}).version ?? "0";
const isRouted = (provider) => provider !== undefined && ROUTED_PROVIDERS.includes(provider);
export default function usageModule(pi, hub) {
    const rt = new UsageRuntime();
    const run = createUsageActions(rt);
    let pollTimer;
    const readingTimers = new Map();
    async function tick(force = false) {
        if (!rt.parts)
            return;
        const { engine, store, ledger } = rt.parts;
        const config = store.config();
        try {
            rt.scanAnalytics();
            rt.writePublicSnapshot();
        }
        catch (error) {
            store.appendEvent({ at: Date.now(), kind: "error", reason: `analytics scan failed: ${error instanceof Error ? error.message : String(error)}` });
        }
        await incidents.check();
        await new StatusCache(store.path("status.json")).refresh(["claude", "openai"], Date.now(), STATUS_REFRESH_MS);
        if (!engine.holdPollLease(config.pollSeconds * 2_000, { mode: rt.lastCtx?.mode ?? "unknown", version: EXTENSION_VERSION })) {
            rt.updateStatus();
            return;
        }
        if (force || engine.fullRefreshDue(config.pollSeconds * 1_000)) {
            await engine.refresh();
            rt.announce(await engine.route({ allowPinChange: false }));
        }
        try {
            ledger.scan();
        }
        catch {
            // The ledger is advisory; an unreadable session file must not break polling.
        }
        rt.updateStatus();
    }
    function scheduleReading(provider) {
        if (!rt.parts || !rt.interactive)
            return;
        const { engine } = rt.parts;
        const existing = readingTimers.get(provider);
        if (existing)
            clearTimeout(existing);
        const timer = safeTimeout(`usage reading ${provider}`, async () => {
            readingTimers.delete(provider);
            if (Date.now() - engine.lastRefreshed(provider) < 60_000)
                return;
            await engine.refresh({ providers: [provider], includeApi: false });
            rt.announce(await engine.route({ allowPinChange: false }));
            rt.updateStatus();
        }, 20_000);
        readingTimers.set(provider, timer);
    }
    pi.on("session_start", async (_event, ctx) => {
        const { parts, created } = rt.init(ctx);
        if (created)
            hub.register({ id: "usage", title: "Usage", state: async () => rt.dashboard(), action: run });
        rt.interactive = ctx.mode === "tui" || ctx.mode === "rpc" || ctx.mode === "app-server";
        if (!rt.interactive)
            return;
        try {
            updateModelCatalog(parts.store, ctx.modelRegistry, Date.now());
        }
        catch {
            // Catalog snapshots are informational.
        }
        if (!pollTimer) {
            pollTimer = safeInterval("usage poll", () => tick(), 60_000);
            safeTimeout("usage first poll", () => tick(true), 1_500);
        }
        rt.updateStatus(ctx);
    });
    function spendCapBreach(ctx) {
        const { store, analytics } = rt.init(ctx).parts;
        const provider = ctx.model?.provider;
        const cap = store.config().spendCap ?? {};
        if (!provider || !isApiProvider(provider) || (cap.dailyUsd === undefined && cap.monthlyUsd === undefined))
            return undefined;
        analytics.scan(Date.now(), 50);
        const breach = capBreach(cap, apiSpend(analytics.data().models, Date.now()));
        if (breach)
            store.appendEvent({ at: Date.now(), kind: "pause", provider, reason: breach });
        return breach;
    }
    pi.on("input", async (event, ctx) => {
        if (event.text.trimStart().startsWith("/") || event.streamingBehavior === "steer")
            return { action: "continue" };
        const breach = spendCapBreach(ctx);
        if (!breach)
            return { action: "continue" };
        ctx.ui.notify(`${breach}. Paused: this message was not sent. Switch to a subscription model, or change the cap with /usage cap.`, "warning");
        emitAlert({ kind: "cap", title: "OmO hit the API spend cap", body: `${breach}. New API turns are paused; subscription models still work.` });
        return { action: "handled" };
    });
    pi.on("turn_start", async (_event, ctx) => {
        const breach = spendCapBreach(ctx);
        if (!breach)
            return;
        ctx.abort("system");
        ctx.ui.notify(`${breach}. Paused this run; subscription models still work. /usage cap to change it.`, "warning");
        emitAlert({ kind: "cap", title: "OmO hit the API spend cap", body: `${breach}. The running turn was stopped; subscription models still work.` });
    });
    onBeforeAgentStart(pi, async (ctx) => {
        const { engine, store } = rt.init(ctx).parts;
        const provider = ctx.model?.provider;
        const config = store.config();
        if (!isRouted(provider) || !config.steering || config.routing !== "priority")
            return;
        try {
            const report = await engine.boundary(provider, { mayFetch: rt.interactive, freshnessMs: rt.interactive ? 90_000 : Number.POSITIVE_INFINITY });
            if (report)
                rt.announce([report], ctx);
        }
        catch (error) {
            store.appendEvent({ at: Date.now(), kind: "error", provider, reason: `boundary routing failed: ${error instanceof Error ? error.message : String(error)}` });
        }
        rt.updateStatus(ctx);
    });
    pi.on("agent_end", async (_event, ctx) => {
        const provider = ctx.model?.provider;
        if (isRouted(provider))
            scheduleReading(provider);
    });
    pi.on("session_shutdown", async () => {
        if (pollTimer)
            clearInterval(pollTimer);
        pollTimer = undefined;
        for (const timer of readingTimers.values())
            clearTimeout(timer);
        readingTimers.clear();
    });
    const incidents = registerServerErrorPause(pi, rt);
    registerUsageCommand(pi, rt, run, hub);
}
