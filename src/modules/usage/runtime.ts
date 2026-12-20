import { join } from "node:path";
import type { ExtensionContext } from "@code-yeongyu/senpi";
import { emitAlert } from "../../shared/alerts.ts";
import { health } from "../../shared/health.ts";
import { Herdr, inHerdr } from "../../shared/herdr.ts";
import { extensionDataDir } from "../../shared/paths.ts";
import { findEngineDir } from "../guard/seams.ts";
import { startupRepairStatus } from "../repair/index.ts";
import { accountRoutingRepairState, type RepairStatus } from "../repair/engine.ts";
import { UsageEngine } from "./engine.ts";
import { Ledger } from "./ledger.ts";
import { Analytics } from "./analytics.ts";
import { ExternalUsage } from "./external.ts";
import { apiSpend, capBreach, publicSnapshot, type SpendCap } from "./insights.ts";
import { writeJsonAtomic } from "../../shared/data.ts";
import { ANTHROPIC_PROVIDER, CODEX_PROVIDER, PoolAdapter, ROUTED_PROVIDERS, type RegistryLike } from "./pool.ts";
import { renderDashboard, type ThemeLike } from "./render.ts";
import { UsageStore } from "./store.ts";
import { sessionIdentityPath, type SessionIdentity } from "./store.ts";
import type { SteeringReport } from "./types.ts";
import { buildDashboard, statusLine, type DashboardState } from "./view.ts";

const STATUS_KEY = "omo-mods.usage";

export function shortProvider(provider: string): string {
	return provider === CODEX_PROVIDER ? "codex" : provider === ANTHROPIC_PROVIDER ? "claude" : provider;
}

export interface UsageParts {
	engine: UsageEngine;
	store: UsageStore;
	ledger: Ledger;
	analytics: Analytics;
	external: ExternalUsage;
}

export function currentCapBreach(analytics: Analytics, cap: SpendCap | undefined, now: number): string | undefined {
	if (cap?.dailyUsd === undefined && cap?.monthlyUsd === undefined) return undefined;
	analytics.scan(now, 50);
	return capBreach(cap, apiSpend(analytics.data().models, now));
}

export class UsageRuntime {
	parts: UsageParts | undefined;
	steeringAvailable = false;
	steeringUnavailableReason: string | undefined;
	repairState: RepairStatus["state"] = "unsupported";
	interactive = false;
	lastCtx: ExtensionContext | undefined;
	private identity: SessionIdentity["providers"] = {};

	init(ctx: ExtensionContext): { parts: UsageParts; created: boolean } {
		this.lastCtx = ctx;
		if (this.parts) return { parts: this.parts, created: false };
		const store = new UsageStore(ctx.agentDir);
		store.pruneSessionIdentities();
		const found = PoolAdapter.from(ctx.modelRegistry as unknown as RegistryLike);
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

	ready(): UsageParts {
		if (!this.parts) throw new Error("usage module not initialized");
		return this.parts;
	}

	fallbackChains(ctx: ExtensionContext | undefined = this.lastCtx): Record<string, string[]> {
		try {
			const chains = ctx?.sessionSettings?.getRetryFallbackSettings().chains ?? {};
			return Object.fromEntries(Object.entries(chains).map(([key, entries]) => [key, [...entries]]));
		} catch {
			return {};
		}
	}

	dashboard(): DashboardState {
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
	async refreshIdentity(ctx: ExtensionContext | undefined = this.lastCtx): Promise<boolean> {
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
				return [provider, { accounts, ...(pin === undefined ? {} : { pin }), ...(lastUsed === undefined ? {} : { lastUsed }) }] as const;
			} catch {
				return undefined;
			}
		}));
		if (this.lastCtx?.sessionManager.getSessionId() !== sessionId) return false;
		this.identity = Object.fromEntries(entries.filter((entry) => entry !== undefined));
		writeJsonAtomic(sessionIdentityPath(extensionDataDir(ctx.agentDir), sessionId), { pid: process.pid, providers: this.identity });
		return previous !== JSON.stringify(this.identity);
	}

	/** Budgeted so a first catch-up over months of logs never stalls the UI; the rest continues on the next poll. */
	scanAnalytics(budgetMs = 150): void {
		const { analytics, external } = this.ready();
		analytics.scan(Date.now(), budgetMs);
		external.scan(budgetMs);
	}

	writePublicSnapshot(): void {
		const state = this.dashboard();
		const accounts = state.providers.flatMap((provider) => provider.accounts);
		const snapshot = publicSnapshot({ accounts, config: state.config, spend: state.spend, ...(state.insights ? { insights: state.insights } : {}), now: state.generatedAt });
		writeJsonAtomic(this.ready().store.path("state.json"), snapshot);
	}

	updateStatus(ctx: ExtensionContext | undefined = this.lastCtx): void {
		if (!ctx?.hasUI || !this.parts) return;
		if (!this.parts.store.config().statusLine) {
			ctx.ui.setStatus(STATUS_KEY, undefined);
			return;
		}
		try {
			ctx.ui.setStatus(STATUS_KEY, statusLine(this.dashboard()));
		} catch {
			ctx.ui.setStatus(STATUS_KEY, undefined);
		}
	}

	announce(reports: readonly SteeringReport[], ctx: ExtensionContext | undefined = this.lastCtx): void {
		for (const report of reports) {
			if (!report.switched || !report.pin) continue;
			const from = report.switchedFrom ? `${report.switchedFrom} → ` : "";
			const text = `${shortProvider(report.provider)}: ${from}${report.pin} · ${report.pinReason ?? "priority routing"}`;
			ctx?.ui.notify(text, "info");
			if (inHerdr()) void new Herdr().notify("OmO switched account", text);
			emitAlert({ kind: "switch", title: "OmO switched account", body: text });
		}
	}

	renderPlain(): string {
		const plainTheme: ThemeLike = { fg: (_c, text) => text, bold: (text) => text };
		const lines = renderDashboard(this.dashboard(), 110, plainTheme, { keyHints: false, steeringNote: true });
		if (this.steeringUnavailableReason) lines.unshift(`note: ${this.steeringUnavailableReason}`);
		return lines.join("\n");
	}
}
