import { CODEX_PROVIDER } from "./pool.ts";
import type { UsageStore } from "./store.ts";
import type { AccountUsage } from "./types.ts";

export const OPENAI_API_PROVIDER = "openai";

export interface ModelRef {
	provider: string;
	id: string;
}

export interface ApiFallback {
	from: ModelRef;
	to: ModelRef;
	since: number;
}

export type FallbackDecision =
	| { kind: "fallback"; to: ModelRef; reason: string }
	| { kind: "restore"; to: ModelRef; reason: string }
	| { kind: "stay"; reason?: string };

export const selector = (model: ModelRef): string => `${model.provider}/${model.id}`;
const sameModel = (a: ModelRef | undefined, b: ModelRef): boolean => a?.provider === b.provider && a.id === b.id;

function freshCodexReadings(accounts: readonly AccountUsage[], now: number, maxAgeMs: number): AccountUsage[] {
	return accounts.filter((a) => a.provider === CODEX_PROVIDER && !a.error && !a.refreshError && now - a.fetchedAt <= maxAgeMs);
}

/**
 * Every ChatGPT login has a fresh reading and every one is spent: its windows are at 100% and its
 * credits are not usable (`exhausted`). A missing, failed or stale reading of any login is not proof.
 */
export function subscriptionExhausted(accounts: readonly AccountUsage[], now: number, maxAgeMs: number): boolean {
	const codex = accounts.filter((a) => a.provider === CODEX_PROVIDER);
	const fresh = freshCodexReadings(accounts, now, maxAgeMs);
	return codex.length > 0 && fresh.length === codex.length && fresh.every((a) => a.tier === "exhausted");
}

/** Some ChatGPT login can serve again: window headroom (`included`) or usable credits (`paid`). */
export function subscriptionUsable(accounts: readonly AccountUsage[], now: number, maxAgeMs: number): boolean {
	return freshCodexReadings(accounts, now, maxAgeMs).some((a) => a.tier === "included" || a.tier === "paid");
}

export function decideFallback(input: {
	model: ModelRef | undefined;
	fallback: ApiFallback | undefined;
	accounts: readonly AccountUsage[];
	apiModelReady: (id: string) => boolean;
	now: number;
	maxAgeMs: number;
}): FallbackDecision {
	const { model, fallback, accounts, now, maxAgeMs } = input;
	if (fallback && sameModel(model, fallback.to)) {
		return subscriptionUsable(accounts, now, maxAgeMs)
			? { kind: "restore", to: fallback.from, reason: "ChatGPT subscription quota is usable again" }
			: { kind: "stay" };
	}
	if (model?.provider !== CODEX_PROVIDER || !subscriptionExhausted(accounts, now, maxAgeMs)) return { kind: "stay" };
	if (!input.apiModelReady(model.id)) return { kind: "stay", reason: `no ${OPENAI_API_PROVIDER}/${model.id} model with a stored OpenAI API key` };
	return { kind: "fallback", to: { provider: OPENAI_API_PROVIDER, id: model.id }, reason: "ChatGPT subscription windows are at 100% and its credits are used up" };
}

export interface FallbackRegistry<M extends ModelRef> {
	find(provider: string, id: string): M | undefined;
	hasConfiguredAuth(model: M): boolean;
}

/** Applies `decideFallback` per session and remembers its own switches, so only those are switched back. */
export class ApiFallbackRouter<M extends ModelRef> {
	private readonly fallbacks = new Map<string, ApiFallback>();
	private readonly warned = new Set<string>();
	private switching = false;
	private readonly setModel: (model: M) => Promise<boolean>;

	constructor(setModel: (model: M) => Promise<boolean>) {
		this.setModel = setModel;
	}

	/** Any model change it did not make itself (the user's pick, a native fallback) ends its claim. */
	noteModelSelected(sessionId: string): void {
		if (!this.switching) this.fallbacks.delete(sessionId);
	}

	tracking(sessionId: string): boolean {
		return this.fallbacks.has(sessionId);
	}

	async follow(input: {
		sessionId: string;
		model: M | undefined;
		registry: FallbackRegistry<M>;
		store: Pick<UsageStore, "snapshot" | "config" | "appendEvent">;
		notify?: (message: string, level: "info" | "warning") => void;
		now: number;
	}): Promise<boolean> {
		const { sessionId, model, registry, store, notify, now } = input;
		if (!model) return false;
		const decision = decideFallback({
			model,
			fallback: this.fallbacks.get(sessionId),
			accounts: store.snapshot().accounts,
			apiModelReady: (id) => {
				const api = registry.find(OPENAI_API_PROVIDER, id);
				return api !== undefined && registry.hasConfiguredAuth(api);
			},
			now,
			maxAgeMs: store.config().pollSeconds * 3_000,
		});
		if (decision.kind === "stay") {
			if (decision.reason && !this.warned.has(sessionId)) {
				this.warned.add(sessionId);
				notify?.(`ChatGPT subscription quota and credits are used up, but there is ${decision.reason}; staying on ${selector(model)}.`, "warning");
			}
			return false;
		}
		const target = registry.find(decision.to.provider, decision.to.id);
		if (!target) return false;
		const from = selector(model);
		const to = selector(decision.to);
		this.switching = true;
		let switched: boolean;
		try {
			switched = await this.setModel(target);
		} finally {
			this.switching = false;
		}
		if (!switched) {
			store.appendEvent({ at: now, kind: "error", provider: model.provider, from, to, reason: `could not switch to ${to}: its provider has no usable key` });
			return false;
		}
		if (decision.kind === "fallback") this.fallbacks.set(sessionId, { from: { provider: model.provider, id: model.id }, to: decision.to, since: now });
		else this.fallbacks.delete(sessionId);
		store.appendEvent({ at: now, kind: "switch", provider: model.provider, from, to, reason: decision.reason });
		notify?.(
			decision.kind === "fallback"
				? `${decision.reason}: switched ${from} → ${to} (billed to the OpenAI API). omo-mods switches back when ChatGPT quota or credits return.`
				: `${decision.reason}: switched back ${from} → ${to}.`,
			decision.kind === "fallback" ? "warning" : "info",
		);
		return true;
	}
}
