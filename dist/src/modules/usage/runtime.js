import { join } from "node:path";
import { emitAlert } from "../../shared/alerts.js";
import { health } from "../../shared/health.js";
import { Herdr, inHerdr } from "../../shared/herdr.js";
import { extensionDataDir } from "../../shared/paths.js";
import { findEngineDir } from "../guard/seams.js";
import { startupRepairStatus } from "../repair/index.js";
import { accountRoutingRepairState } from "../repair/engine.js";
import { UsageEngine } from "./engine.js";
import { Ledger } from "./ledger.js";
import { Analytics } from "./analytics.js";
import { ExternalUsage } from "./external.js";
import { apiSpend, capBreach, publicSnapshot } from "./insights.js";
import { writeJsonAtomic } from "../../shared/data.js";
import { ANTHROPIC_PROVIDER, CODEX_PROVIDER, PoolAdapter, ROUTED_PROVIDERS } from "./pool.js";
import { renderDashboard } from "./render.js";
import { UsageStore } from "./store.js";
import { sessionIdentityPath } from "./store.js";
import { buildDashboard, statusLine } from "./view.js";
const STATUS_KEY = "omo-mods.usage";
export function shortProvider(provider) {
    return provider === CODEX_PROVIDER ? "codex" : provider === ANTHROPIC_PROVIDER ? "claude" : provider;
}
export function currentCapBreach(analytics, cap, now) {
    if (cap?.dailyUsd === undefined && cap?.monthlyUsd === undefined)
        return undefined;
    analytics.scan(now, 50);
    return capBreach(cap, apiSpend(analytics.data().models, now));
}
export class UsageRuntime {
    parts;
    steeringAvailable = false;
    steeringUnavailableReason;
    repairState = "unsupported";
    interactive = false;
    lastCtx;
    identity = {};
    init(ctx) {
        this.lastCtx = ctx;
        if (this.parts)
            return { parts: this.parts, created: false };
        const store = new UsageStore(ctx.agentDir);
        store.pruneSessionIdentities();
        const found = PoolAdapter.from(ctx.modelRegistry);
        const pool = found instanceof PoolAdapter && health.enabled("steering") ? found : undefined;
        this.steeringAvailable = pool !== undefined;
        this.steeringUnavailableReason = found instanceof PoolAdapter ? (pool ? undefined : "an OmO update changed the credential pool; routing is observe-only") : found.unavailable;
        void startupRepairStatus(findEngineDir(process.argv[1])).then((status) => {
            this.repairState = accountRoutingRepairState(status);
        });
        this.parts = {
            store,
            engine: new UsageEngine(store, pool),
            ledger: new Ledger(join(ctx.agentDir, "sessions"), store.path("ledger.json"), [join(extensionDataDir(ctx.agentDir), "aside")]),
            analytics: new Analytics(join(ctx.agentDir, "sessions"), store.path("analytics.json")),
            external: new ExternalUsage(store.path("external.json")),
        };
        return { parts: this.parts, created: true };
    }
    ready() {
        if (!this.parts)
            throw new Error("usage module not initialized");
        return this.parts;
    }
    fallbackChains(ctx = this.lastCtx) {
        try {
            const chains = ctx?.sessionSettings?.getRetryFallbackSettings().chains ?? {};
            return Object.fromEntries(Object.entries(chains).map(([key, entries]) => [key, [...entries]]));
        }
        catch {
            return {};
        }
    }
    dashboard() {
        const { store, ledger, analytics, external, engine } = this.ready();
        return buildDashboard({
            store,
            ledgerDays: ledger.days(),
            steeringAvailable: this.steeringAvailable,
            // A pool that ranks natively takes the priority order and keeps sessions on their accounts without the repair.
            ...(engine.pool?.ordersNatively ? {} : { repairState: this.repairState }),
            fallbackChains: this.fallbackChains(),
            analytics: analytics.data(),
            externalDays: external.days(),
            agentDir: store.agentDir,
            identity: this.identity,
            now: Date.now(),
        });
    }
    /** Native pins are provider-wide; last-used selection is session-scoped and can differ. */
    async refreshIdentity(ctx = this.lastCtx) {
        const previous = JSON.stringify(this.identity);
        const pool = this.ready().engine.pool;
        const sessionId = ctx?.sessionManager.getSessionId();
        if (!pool || !sessionId || !ctx) {
            this.identity = {};
            return previous !== "{}";
        }
        const entries = await Promise.all(ROUTED_PROVIDERS.map(async (provider) => {
            try {
                const [slots, lastUsed] = await Promise.all([pool.slots(provider), pool.lastUsed(provider, sessionId)]);
                const pin = slots.find((slot) => slot.pinned)?.name;
                const accounts = slots.map(({ name, label }) => ({ name, ...(label ? { label } : {}) }));
                return [provider, { accounts, ...(pin === undefined ? {} : { pin }), ...(lastUsed === undefined ? {} : { lastUsed }) }];
            }
            catch {
                return undefined;
            }
        }));
        if (this.lastCtx?.sessionManager.getSessionId() !== sessionId)
            return false;
        this.identity = Object.fromEntries(entries.filter((entry) => entry !== undefined));
        writeJsonAtomic(sessionIdentityPath(extensionDataDir(ctx.agentDir), sessionId), { pid: process.pid, providers: this.identity });
        return previous !== JSON.stringify(this.identity);
    }
    /** Budgeted so a first catch-up over months of logs never stalls the UI; the rest continues on the next poll. */
    scanAnalytics(budgetMs = 150) {
        const { analytics, external } = this.ready();
        analytics.scan(Date.now(), budgetMs);
        external.scan(budgetMs);
    }
    writePublicSnapshot() {
        const state = this.dashboard();
        const accounts = state.providers.flatMap((provider) => provider.accounts);
        const snapshot = publicSnapshot({ accounts, config: state.config, spend: state.spend, ...(state.insights ? { insights: state.insights } : {}), now: state.generatedAt });
        writeJsonAtomic(this.ready().store.path("state.json"), snapshot);
    }
    updateStatus(ctx = this.lastCtx) {
        if (!ctx?.hasUI || !this.parts)
            return;
        if (!this.parts.store.config().statusLine) {
            ctx.ui.setStatus(STATUS_KEY, undefined);
            return;
        }
        try {
            ctx.ui.setStatus(STATUS_KEY, statusLine(this.dashboard()));
        }
        catch {
            ctx.ui.setStatus(STATUS_KEY, undefined);
        }
    }
    announce(reports, ctx = this.lastCtx) {
        for (const report of reports) {
            if (!report.switched || !report.pin)
                continue;
            const from = report.switchedFrom ? `${report.switchedFrom} → ` : "";
            const text = `${shortProvider(report.provider)}: ${from}${report.pin} · ${report.pinReason ?? "priority routing"}`;
            ctx?.ui.notify(text, "info");
            if (inHerdr())
                void new Herdr().notify("OmO switched account", text);
            emitAlert({ kind: "switch", title: "OmO switched account", body: text });
        }
    }
    renderPlain() {
        const plainTheme = { fg: (_c, text) => text, bold: (text) => text };
        const lines = renderDashboard(this.dashboard(), 110, plainTheme, { keyHints: false, steeringNote: true });
        if (this.steeringUnavailableReason)
            lines.unshift(`note: ${this.steeringUnavailableReason}`);
        return lines.join("\n");
    }
}
