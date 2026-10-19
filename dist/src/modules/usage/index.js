import { join } from "node:path";
import { readdirSync, statSync, watch } from "node:fs";
import { emitAlert } from "../../shared/alerts.js";
import { extensionPackageRoot } from "../../shared/paths.js";
import { onBeforeAgentStart } from "../../shared/preview.js";
import { guarded, safeInterval, safeTimeout } from "../../shared/timers.js";
import { ensureProxy, useProxyFor } from "../proxy/auto.js";
import { checkOpenGatewayWindows } from "../proxy/window-monitor.js";
import { dropForeignThinking } from "../proxy/foreign-thinking.js";
import { createUsageActions } from "./actions.js";
import { registerUsageCommand } from "./command.js";
import { updateModelCatalog } from "./model-catalog.js";
import { installApiFallback } from "./api-fallback.js";
import { loadNativeEventStreamFactory } from "../anthropic/native.js";
import { isRecord } from "./util.js";
import { ROUTED_PROVIDERS } from "./pool.js";
import { UsageRuntime } from "./runtime.js";
import { StatusCache } from "./providers/status.js";
import { registerServerErrorPause } from "./server-pause.js";
const STATUS_REFRESH_MS = 5 * 60_000;
import { apiSpend, capBreach, isApiProvider } from "./insights.js";
import { readJson } from "./util.js";
const EXTENSION_VERSION = readJson(join(extensionPackageRoot(), "package.json"), {}).version ?? "0";
/** Newest source file this process loaded from: two windows on the same version can still run different code. */
const EXTENSION_BUILD = (() => {
    try {
        const src = join(extensionPackageRoot(), "src");
        let newest = 0;
        for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
            if (file.endsWith(".ts"))
                newest = Math.max(newest, statSync(join(src, file)).mtimeMs);
        }
        return newest || undefined;
    }
    catch {
        return undefined;
    }
})();
const isRouted = (provider) => provider !== undefined && ROUTED_PROVIDERS.includes(provider);
export default function usageModule(pi, hub) {
    // A fallback model must not inherit the previous model's reasoning as visible text.
    pi.on("context", (event, ctx) => {
        const messages = dropForeignThinking(event.messages, ctx.model ? { provider: ctx.model.provider, id: ctx.model.id } : undefined);
        return messages ? { messages } : undefined;
    });
    const rt = new UsageRuntime();
    const run = createUsageActions(rt);
    let pollTimer;
    let stopAuthWatch;
    // One instance serves every session in the multi-session host; polling stops with the last one.
    let liveSessions = 0;
    const readingTimers = new Map();
    const fallbackCleanup = [];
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
        // Every step before the poll is advisory: a failure there must never skip the quota refresh itself,
        // or the HUD quietly keeps showing an old reading until something else restarts polling.
        try {
            await incidents.check();
        }
        catch (error) {
            store.appendEvent({ at: Date.now(), kind: "error", reason: `incident check failed: ${error instanceof Error ? error.message : String(error)}` });
        }
        try {
            await new StatusCache(store.path("status.json")).refresh(["claude", "openai"], Date.now(), STATUS_REFRESH_MS);
        }
        catch (error) {
            store.appendEvent({ at: Date.now(), kind: "error", reason: `provider status refresh failed: ${error instanceof Error ? error.message : String(error)}` });
        }
        if (Object.values(store.models()).some((model) => model.provider === "opengateway")) {
            try {
                if (rt.lastCtx?.mode !== "json") {
                    // A proxy that died mid-session would fail every OpenGateway turn; bring it back.
                    const proxy = await ensureProxy({ agentDir: store.agentDir });
                    if (proxy.status === "running" && proxy.started)
                        rt.lastCtx?.ui.notify(`Local proxy restarted on ${proxy.url}.`, "info");
                }
                for (const transition of await checkOpenGatewayWindows()) {
                    rt.lastCtx?.ui.notify(`OpenGateway: ${transition.message}`, "info");
                    emitAlert({ kind: "window", title: "OpenGateway discount change", body: transition.message });
                }
            }
            catch {
                // The proxy and window monitor are advisory; polling must keep going.
            }
        }
        if (!engine.holdPollLease(config.pollSeconds * 2_000, { mode: rt.lastCtx?.mode ?? "unknown", version: EXTENSION_VERSION, root: extensionPackageRoot(), ...(EXTENSION_BUILD !== undefined ? { build: EXTENSION_BUILD } : {}) })) {
            await rt.refreshIdentity();
            rt.updateStatus();
            return;
        }
        if (force || engine.fullRefreshDue(config.pollSeconds * 1_000)) {
            try {
                await engine.refresh();
                rt.announce(await engine.route({ allowPinChange: false }));
            }
            catch (error) {
                // A thrown refresh keeps the last reading; the next tick tries again and the status line still updates.
                store.appendEvent({ at: Date.now(), kind: "error", reason: `quota refresh failed: ${error instanceof Error ? error.message : String(error)}` });
            }
        }
        try {
            ledger.scan();
        }
        catch {
            // The ledger is advisory; an unreadable session file must not break polling.
        }
        await rt.refreshIdentity();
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
        liveSessions++;
        const { parts, created } = rt.init(ctx);
        const modelRuntime = ctx.modelRegistry.modelRuntime;
        if (modelRuntime) {
            const createStream = await loadNativeEventStreamFactory();
            fallbackCleanup.push(installApiFallback(modelRuntime, () => parts.store.config(), (modelId) => {
                parts.store.appendEvent({ at: Date.now(), kind: "error", provider: "anthropic-api", reason: `Subscription quota exhausted; using managed API for ${modelId}` });
                if (ctx.hasUI)
                    ctx.ui.notify(`Subscription quota exhausted: ${modelId} → Anthropic API (spend cap applies)`, "warning");
            }, createStream, async () => {
                const credential = await ctx.modelRegistry.authStorage.read("anthropic-subscription");
                if (!credential || credential.type !== "oauth")
                    return false;
                const state = credential;
                if (!isRecord(state))
                    return false;
                const accounts = Array.isArray(state.accounts) ? state.accounts : [];
                const slots = isRecord(state.slotState) ? Object.values(state.slotState) : [];
                return [...accounts, ...slots].every((slot) => isRecord(slot) && slot.blockReason !== "auth_error" && slot.blockReason !== "overloaded" && slot.blockReason !== "account_disabled");
            }));
        }
        if (created)
            hub.register({ id: "usage", title: "Usage", state: async () => {
                    await rt.refreshIdentity();
                    return rt.dashboard();
                }, action: run });
        rt.interactive = ctx.mode === "tui" || ctx.mode === "rpc" || ctx.mode === "app-server";
        if (ctx.mode !== "json") {
            guarded("proxy auto-start", async () => {
                const result = await ensureProxy({ agentDir: parts.store.agentDir });
                if (result.status === "unavailable") {
                    if (ctx.hasUI)
                        ctx.ui.notify(`Local proxy unavailable (${result.reason}); OpenGateway traffic goes direct.`, "warning");
                    return;
                }
                const applied = useProxyFor(result, ctx.modelRegistry);
                if (applied.length > 0 && ctx.hasUI)
                    ctx.ui.notify(`Local proxy on ${result.url}: ${applied.join(", ")} traffic is gated to discounted windows.`, "info");
            })();
        }
        if (!rt.interactive)
            return;
        await rt.refreshIdentity(ctx);
        stopAuthWatch?.();
        let syncing = false;
        let pending = false;
        let stopped = false;
        const authWatch = watch(parts.store.agentDir, (_event, file) => {
            if (file !== "auth.json")
                return;
            pending = true;
            if (syncing)
                return;
            syncing = true;
            guarded("usage account changes", async () => {
                try {
                    while (pending && !stopped) {
                        pending = false;
                        await rt.refreshIdentity();
                        if (stopped)
                            return;
                        rt.updateStatus();
                        // A login or logout of any provider (API keys included) re-reads which models are usable and every
                        // provider's quota, so the Quota pane follows it right away.
                        guarded("usage account quota refresh", async () => {
                            if (rt.lastCtx)
                                updateModelCatalog(parts.store, rt.lastCtx.modelRegistry, Date.now());
                            await parts.engine.refresh({});
                            if (!stopped)
                                rt.updateStatus();
                        })();
                    }
                }
                finally {
                    syncing = false;
                }
            })();
        });
        authWatch.unref();
        stopAuthWatch = () => { stopped = true; authWatch.close(); };
        try {
            updateModelCatalog(parts.store, ctx.modelRegistry, Date.now());
        }
        catch {
            // Catalog snapshots are informational.
        }
        guarded("proxy settle", async () => {
            await ensureProxy({ agentDir: parts.store.agentDir });
            await rt.refreshIdentity(ctx);
            rt.updateStatus();
        })();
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
    // OmO selects the Codex slot before building the provider payload; publish it while this turn is running.
    pi.on("before_provider_request", async (event, ctx) => {
        if (!isRouted(event.model?.provider) && !isRouted(ctx.model?.provider))
            return;
        rt.init(ctx);
        try {
            await rt.refreshIdentity(ctx);
            rt.updateStatus(ctx);
        }
        catch (error) {
            rt.ready().store.appendEvent({ at: Date.now(), kind: "error", reason: `account identity refresh failed: ${error instanceof Error ? error.message : String(error)}` });
        }
    });
    pi.on("agent_end", async (_event, ctx) => {
        const provider = ctx.model?.provider;
        if (isRouted(provider))
            scheduleReading(provider);
        await rt.refreshIdentity(ctx);
        rt.updateStatus(ctx);
    });
    pi.on("session_shutdown", async () => {
        liveSessions = Math.max(0, liveSessions - 1);
        if (liveSessions > 0)
            return;
        for (const cleanup of fallbackCleanup.splice(0))
            cleanup();
        stopAuthWatch?.();
        stopAuthWatch = undefined;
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
