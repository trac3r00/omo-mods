import { join } from "node:path";
import { readdirSync, statSync, watch } from "node:fs";
import { emitAlert } from "../../shared/alerts.js";
import { truncateToWidth } from "../../shared/ansi.js";
import { extensionPackageRoot } from "../../shared/paths.js";
import { onBeforeAgentStart } from "../../shared/preview.js";
import { guarded, safeInterval, safeTimeout } from "../../shared/timers.js";
import { ensureProxy, useProxyFor } from "../proxy/auto.js";
import { createPriceCache, findModelPrice } from "../proxy/pricing.js";
import { checkOpenGatewayWindows } from "../proxy/window-monitor.js";
import { dropForeignThinking } from "../proxy/foreign-thinking.js";
import { applyGoSessionHeader } from "../proxy/session-header.js";
import { installGoAuxiliaryPolicy } from "../proxy/auxiliary.js";
import { installGoProxyRouting } from "../proxy/go-routing.js";
import { createUsageActions } from "./actions.js";
import { registerUsageCommand } from "./command.js";
import { formatActiveModelNotice, formatWindowBanner, formatWindowNotice } from "./opengateway-notice.js";
import { updateModelCatalog } from "./model-catalog.js";
import { ROUTED_PROVIDERS } from "./pool.js";
import { ApiFallbackRouter, subscriptionLane } from "./subscription-fallback.js";
import { classifyFailure } from "./classify.js";
import { UsageRuntime } from "./runtime.js";
import { StatusCache } from "./providers/status.js";
import { registerServerErrorPause } from "./server-pause.js";
import { refreshOmoVersionInfo } from "../../shared/version.js";
const STATUS_REFRESH_MS = 5 * 60_000;
import { apiSpend, capBreach, isApiProvider } from "./insights.js";
import { readJson } from "../../shared/data.js";
// One price-table reader serves every session's model-switch notice; the TTL matches /usage opengateway reads.
const openGatewayNoticePrices = createPriceCache({ ttlMs: 60_000 });
const WINDOW_BANNER = "opengateway-window";
const xterm = (index) => ({ kind: "indexed", index });
const BADGE_TEXT = xterm(231);
const BADGE_FILL = { error: xterm(160), success: xterm(28) };
// The poll repaints live banners so the countdown and a passed change stay current while the session is idle.
const bannerRepaints = new Set();
/** The selected scheduled OpenGateway model's window stays above the editor: red at peak price, green in the deep discount. */
function syncWindowBanner(ctx, model) {
    if (ctx.mode !== "tui" || !ctx.hasUI)
        return;
    if (model?.provider !== "opengateway") {
        ctx.ui.setWidget(WINDOW_BANNER, undefined);
        return;
    }
    guarded("opengateway window banner", async () => {
        const prices = await openGatewayNoticePrices.get();
        if (!findModelPrice(prices, model.id)?.scheduled) {
            ctx.ui.setWidget(WINDOW_BANNER, undefined);
            return;
        }
        ctx.ui.setWidget(WINDOW_BANNER, (tui, theme) => {
            const repaint = () => tui.requestRender();
            bannerRepaints.add(repaint);
            return {
                render: (width) => {
                    const banner = formatWindowBanner(model.id, openGatewayNoticePrices.peek() ?? prices);
                    if (!banner)
                        return [];
                    // Theme reds and greens are soft (salmon 174 in the dark theme), so the badge is a solid red or green block.
                    const fill = BADGE_FILL[banner.tone];
                    const badge = fill
                        ? theme.style(` ${banner.badge} `, { fg: BADGE_TEXT, bg: fill, bold: true })
                        : theme.style(` ${banner.badge} `, { fg: banner.tone, bold: true, inverse: true });
                    return [truncateToWidth(`${badge} ${theme.style(banner.text, { fg: banner.tone, bold: true })}`, width)];
                },
                invalidate: () => undefined,
                dispose: () => {
                    bannerRepaints.delete(repaint);
                },
            };
        });
    })();
}
async function refreshWindowBanners() {
    if (bannerRepaints.size === 0)
        return;
    const cached = openGatewayNoticePrices.peek();
    const passed = cached === undefined || [...cached.values()].some((price) => price.scheduled && price.next?.at !== undefined && Date.parse(price.next.at) <= Date.now());
    if (passed)
        await openGatewayNoticePrices.get();
    for (const repaint of bannerRepaints)
        repaint();
}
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
export function useGoProxyFor(registry, agentDir) {
    if (!registry.getProvider("opencode-go"))
        return false;
    installGoProxyRouting(registry.modelRuntime, agentDir);
    return true;
}
export default function usageModule(pi, hub) {
    pi.on("before_provider_headers", (event, ctx) => {
        applyGoSessionHeader(event.headers, ctx.model?.provider, ctx.sessionManager.getSessionId());
    });
    // A fallback model must not inherit the previous model's reasoning as visible text.
    pi.on("context", (event, ctx) => {
        const messages = dropForeignThinking(event.messages, ctx.model ? { provider: ctx.model.provider, id: ctx.model.id } : undefined);
        return messages ? { messages } : undefined;
    });
    // Selecting a scheduled OpenGateway model shows its current discount window at once - red while
    // it bills the shallower peak price - instead of the user waiting for the next window change.
    pi.on("model_select", async (event, ctx) => {
        if (ctx.mode === "tui") {
            syncWindowBanner(ctx, event.model);
            return;
        }
        if (event.model.provider !== "opengateway" || !ctx.hasUI)
            return;
        guarded("opengateway switch notice", async () => {
            const notice = formatActiveModelNotice(event.model.id, await openGatewayNoticePrices.get());
            if (notice)
                ctx.ui.notify(notice.message, notice.level);
        })();
    });
    const rt = new UsageRuntime();
    const run = createUsageActions(rt);
    // Per session: the API switch omo-mods made, so it can switch back once ChatGPT or Claude quota returns.
    // setSessionModel, not setModel: an automatic switch must not become the global default model.
    const apiFallback = new ApiFallbackRouter((model) => pi.setSessionModel(model));
    pi.on("model_select", (_event, ctx) => apiFallback.noteModelSelected(ctx.sessionManager.getSessionId()));
    function followSubscriptionQuota(ctx, store) {
        return apiFallback.follow({
            sessionId: ctx.sessionManager.getSessionId(),
            model: ctx.model,
            registry: ctx.modelRegistry,
            store,
            ...(ctx.hasUI ? { notify: (message, level) => ctx.ui.notify(message, level) } : {}),
            now: Date.now(),
        });
    }
    /** A router decision needs the lane's own readings; the shared poll can be minutes old. */
    async function refreshSubscriptionIfStale(ctx, provider) {
        const { engine } = rt.init(ctx).parts;
        if (rt.interactive && Date.now() - engine.lastRefreshed(provider) > 90_000)
            await engine.refresh({ providers: [provider], includeApi: false });
    }
    let pollTimer;
    let firstPoll;
    let catalogTimer;
    let stopAuthWatch;
    // One instance serves every session in the multi-session host; polling stops with the last one.
    let liveSessions = 0;
    let proxyLifetime = new AbortController();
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
        const knownModels = Object.values(store.models());
        const goModelsAvailable = knownModels.some((model) => model.provider === "opencode-go" && model.available)
            || (rt.lastCtx?.modelRegistry.getAll().some((model) => model.provider === "opencode-go") ?? false);
        if (goModelsAvailable && rt.lastCtx?.mode !== "json") {
            try {
                const proxy = await ensureProxy({ agentDir: store.agentDir, provider: "opencode-go", signal: proxyLifetime.signal });
                if (proxy.status === "running") {
                    if (rt.lastCtx && useGoProxyFor(rt.lastCtx.modelRegistry, store.agentDir)) {
                        if (proxy.started)
                            rt.lastCtx?.ui.notify(`OpenCode Go proxy restarted on ${proxy.url}.`, "info");
                    }
                    else if (rt.lastCtx?.hasUI) {
                        rt.lastCtx.ui.notify("OpenCode Go proxy is running but native streaming could not be preserved; traffic goes direct.", "warning");
                    }
                }
                else if (proxy.status === "unavailable") {
                    if (rt.lastCtx?.hasUI)
                        rt.lastCtx.ui.notify(`OpenCode Go proxy unavailable (${proxy.reason}); traffic goes direct.`, "warning");
                }
            }
            catch (error) {
                if (rt.lastCtx?.hasUI)
                    rt.lastCtx.ui.notify(`OpenCode Go proxy recovery failed (${error instanceof Error ? error.message : String(error)}); traffic goes direct.`, "warning");
                // Go proxy recovery is advisory; polling must keep going.
            }
        }
        if (Object.values(store.models()).some((model) => model.provider === "opengateway")) {
            try {
                if (rt.lastCtx?.mode !== "json") {
                    // A proxy that died mid-session would fail every OpenGateway turn; bring it back.
                    const proxy = await ensureProxy({ agentDir: store.agentDir, signal: proxyLifetime.signal });
                    if (proxy.status === "running" && proxy.started)
                        rt.lastCtx?.ui.notify(`Local proxy restarted on ${proxy.url}.`, "info");
                }
                const notice = formatWindowNotice(await checkOpenGatewayWindows());
                if (notice) {
                    rt.lastCtx?.ui.notify(notice.message, notice.level);
                    emitAlert({ kind: "window", title: "OpenGateway discount change", body: notice.message, ...(notice.urgent ? { urgent: true } : {}) });
                }
                await refreshWindowBanners();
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
        void refreshOmoVersionInfo().catch(() => undefined);
        const { parts, created } = rt.init(ctx);
        syncWindowBanner(ctx, ctx.model);
        const hasGoModels = ctx.modelRegistry.getAll().some((model) => model.provider === "opencode-go")
            || Object.values(parts.store.models()).some((model) => model.provider === "opencode-go");
        const modelRuntime = ctx.modelRegistry.modelRuntime;
        if (modelRuntime) {
            if (ctx.mode !== "json")
                installGoProxyRouting(modelRuntime, parts.store.agentDir);
            installGoAuxiliaryPolicy(modelRuntime);
        }
        if (created)
            hub.register({ id: "usage", title: "Usage", state: async () => {
                    await rt.refreshIdentity();
                    return rt.dashboard();
                }, action: run });
        rt.interactive = ctx.mode === "tui" || ctx.mode === "rpc" || ctx.mode === "app-server";
        const registry = ctx.modelRegistry;
        if (ctx.mode !== "json" && hasGoModels) {
            guarded("OpenCode Go proxy auto-start", async () => {
                try {
                    const result = await ensureProxy({ agentDir: parts.store.agentDir, provider: "opencode-go", signal: proxyLifetime.signal });
                    if (result.status === "unavailable") {
                        if (ctx.hasUI)
                            ctx.ui.notify(`OpenCode Go proxy unavailable (${result.reason}); traffic goes direct.`, "warning");
                    }
                    const applied = useGoProxyFor(ctx.modelRegistry, parts.store.agentDir);
                    if (!applied && ctx.hasUI)
                        ctx.ui.notify("OpenCode Go proxy could not preserve native streaming; traffic goes direct.", "warning");
                    else if (result.status === "running" && applied && ctx.hasUI)
                        ctx.ui.notify(`OpenCode Go proxy on ${result.url}: supported Go APIs use the gateway.`, "info");
                }
                catch (error) {
                    if (ctx.hasUI)
                        ctx.ui.notify(`OpenCode Go proxy unavailable (${error instanceof Error ? error.message : String(error)}); traffic goes direct.`, "warning");
                }
            })();
        }
        if (ctx.mode !== "json" && Object.values(parts.store.models()).some((model) => model.provider === "opengateway")) {
            guarded("OpenGateway proxy auto-start", async () => {
                const result = await ensureProxy({ agentDir: parts.store.agentDir, provider: "opengateway", signal: proxyLifetime.signal });
                if (result.status === "unavailable") {
                    if (ctx.hasUI)
                        ctx.ui.notify(`Local proxy unavailable (${result.reason}); OpenGateway traffic goes direct.`, "warning");
                    return;
                }
                const applied = useProxyFor(result, registry, ["opengateway"]);
                if (applied.length > 0 && ctx.hasUI)
                    ctx.ui.notify(`Local proxy on ${result.url}: ${applied.join(", ")} traffic is gated to discounted windows.`, "info");
            })();
        }
        if (!rt.interactive)
            return;
        // In the background: session_start handlers run one after another, and the dashboard panes open only after this one returns.
        guarded("usage identity at start", async () => {
            await rt.refreshIdentity(ctx);
            rt.updateStatus(ctx);
        })();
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
        // Catalog snapshots are informational; taken once startup has settled (it walks every model and writes a file).
        if (catalogTimer)
            clearTimeout(catalogTimer);
        catalogTimer = safeTimeout("usage model catalog", () => {
            catalogTimer = undefined;
            try {
                updateModelCatalog(parts.store, ctx.modelRegistry, Date.now());
            }
            catch {
                // A failed snapshot keeps the previous one.
            }
        }, 2_000);
        guarded("proxy settle", async () => {
            await ensureProxy({ agentDir: parts.store.agentDir, signal: proxyLifetime.signal });
            await rt.refreshIdentity(ctx);
            rt.updateStatus();
        })();
        if (!pollTimer) {
            pollTimer = safeInterval("usage poll", () => tick(), 60_000);
            firstPoll = safeTimeout("usage first poll", () => {
                firstPoll = undefined;
                return tick(true);
            }, 1_500);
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
        const steered = isRouted(provider) && config.steering && config.routing === "priority";
        if (steered) {
            try {
                const report = await engine.boundary(provider, { mayFetch: rt.interactive, freshnessMs: rt.interactive ? 90_000 : Number.POSITIVE_INFINITY });
                if (report)
                    rt.announce([report], ctx);
            }
            catch (error) {
                store.appendEvent({ at: Date.now(), kind: "error", provider, reason: `boundary routing failed: ${error instanceof Error ? error.message : String(error)}` });
            }
        }
        let switched = false;
        try {
            const lane = subscriptionLane(provider);
            if (!steered && lane)
                await refreshSubscriptionIfStale(ctx, lane.subscription);
            switched = await followSubscriptionQuota(ctx, store);
        }
        catch (error) {
            store.appendEvent({ at: Date.now(), kind: "error", provider: provider === undefined ? "unknown" : subscriptionLane(provider)?.subscription ?? provider, reason: `subscription/API fallback check failed: ${error instanceof Error ? error.message : String(error)}` });
        }
        if (steered || switched)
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
    pi.on("agent_end", async (event, ctx) => {
        const provider = ctx.model?.provider;
        // A run the subscription refused for quota: switch now, so the next message already goes to the API.
        const last = event.messages.at(-1);
        const lane = subscriptionLane(provider);
        if (lane && provider === lane.subscription && !event.willRetry && last?.role === "assistant" && last.stopReason === "error" && classifyFailure(last.errorMessage) === "account") {
            const { engine, store } = rt.init(ctx).parts;
            try {
                await engine.refresh({ providers: [lane.subscription], includeApi: false });
                await followSubscriptionQuota(ctx, store);
            }
            catch (error) {
                store.appendEvent({ at: Date.now(), kind: "error", provider, reason: `subscription/API fallback check failed: ${error instanceof Error ? error.message : String(error)}` });
            }
        }
        if (isRouted(provider))
            scheduleReading(provider);
        await rt.refreshIdentity(ctx);
        rt.updateStatus(ctx);
    });
    pi.on("session_shutdown", async () => {
        liveSessions = Math.max(0, liveSessions - 1);
        if (liveSessions > 0)
            return;
        proxyLifetime.abort();
        proxyLifetime = new AbortController();
        stopAuthWatch?.();
        stopAuthWatch = undefined;
        if (pollTimer)
            clearInterval(pollTimer);
        pollTimer = undefined;
        if (firstPoll)
            clearTimeout(firstPoll);
        firstPoll = undefined;
        if (catalogTimer)
            clearTimeout(catalogTimer);
        catalogTimer = undefined;
        for (const timer of readingTimers.values())
            clearTimeout(timer);
        readingTimers.clear();
    });
    const incidents = registerServerErrorPause(pi, rt);
    registerUsageCommand(pi, rt, run, hub);
}
