import { ANTHROPIC_PROVIDER, CODEX_PROVIDER } from "./pool.ts";
import type { UsageStore } from "./store.ts";
import type { AccountUsage, PaidPolicy } from "./types.ts";

export const OPENAI_API_PROVIDER = "openai";
export const ANTHROPIC_API_PROVIDER = "anthropic";

export interface SubscriptionLane {
	subscription: string;
	/** The API providers that serve the same model ids, in the order a fallback tries them. */
	apis: readonly string[];
	apiName: string;
	label: string;
}

export const SUBSCRIPTION_LANES: readonly SubscriptionLane[] = [
	{ subscription: CODEX_PROVIDER, apis: [OPENAI_API_PROVIDER], apiName: "OpenAI API", label: "ChatGPT subscription" },
	{ subscription: ANTHROPIC_PROVIDER, apis: ["anthropic-api", ANTHROPIC_API_PROVIDER], apiName: "Anthropic API", label: "Claude subscription" },
];

export interface ModelRef {
	provider: string;
	id: string;
}

export interface LaneSwitch {
	from: ModelRef;
	to: ModelRef;
	since: number;
}

export type FallbackDecision =
	| { kind: "fallback"; to: ModelRef; reason: string }
	| { kind: "prefer"; to: ModelRef; reason: string }
	| { kind: "restore"; to: ModelRef; reason: string }
	| { kind: "stay"; reason?: string };

export const selector = (model: ModelRef): string => `${model.provider}/${model.id}`;
const sameModel = (a: ModelRef | undefined, b: ModelRef): boolean => a?.provider === b.provider && a.id === b.id;

export function subscriptionLane(provider: string | undefined): SubscriptionLane | undefined {
	if (provider === undefined) return undefined;
	return SUBSCRIPTION_LANES.find((lane) => lane.subscription === provider || lane.apis.includes(provider));
}

// A failed refresh keeps the previous good reading (`refreshError`); it still counts until it is older
// than `maxAgeMs`. Claude's usage endpoint answers 429 to frequent polls, most often on a spent account.
export function freshReading(account: AccountUsage, now: number, maxAgeMs: number): boolean {
	const age = now - account.fetchedAt;
	return !account.error && age >= 0 && age <= maxAgeMs;
}

/** A spent reading stops being proof at reset, even if it is still inside the polling TTL. */
export function accountSpent(account: AccountUsage, now: number, paidSpent: boolean): boolean {
	if (account.tier !== "exhausted" && !(paidSpent && account.tier === "paid")) return false;
	const full = account.windows.filter((window) => window.id !== "extra_usage" && window.usedPercent >= 100);
	return full.length === 0 || full.some((window) => window.resetsAt === undefined || window.resetsAt > now);
}

/**
 * Every reading of the lane is fresh and spent: its windows are at 100% and its credits are not
 * usable (`exhausted`). A missing, failed-without-reading or stale reading of any login is not proof.
 */
export function subscriptionExhausted(accounts: readonly AccountUsage[], provider: string, now: number, maxAgeMs: number, paidSpent = false): boolean {
	const all = accounts.filter((a) => a.provider === provider);
	return all.length > 0 && all.every((a) => freshReading(a, now, maxAgeMs) && accountSpent(a, now, paidSpent));
}

/** Some login of the lane can serve again: window headroom (`included`) or usable credits (`paid`). */
export function subscriptionUsable(accounts: readonly AccountUsage[], provider: string, now: number, maxAgeMs: number, paidSpent = false): boolean {
	return accounts.some((a) => a.provider === provider && freshReading(a, now, maxAgeMs) && (a.tier === "included" || (!paidSpent && a.tier === "paid")));
}

/**
 * Under `paid never`, a Codex login left with only credits counts as spent: on senpi 2026.11.30+ the pool still
 * probes a blocked login when every login is blocked, so a block alone cannot keep credits from being drawn.
 */
export const paidCountsAsSpent = (provider: string, paidPolicy: PaidPolicy | undefined): boolean => paidPolicy === "never" && provider === CODEX_PROVIDER;

/**
 * One subscription lane, both directions: a session on the subscription moves to the API only once
 * every account is proven spent, and a session on the API moves back to the subscription while any
 * quota is left there, so pay-per-token is the last resort. Unproven readings stay put.
 */
export function decideFallback(input: {
	model: ModelRef | undefined;
	fallback: LaneSwitch | undefined;
	accounts: readonly AccountUsage[];
	modelReady: (provider: string, id: string) => boolean;
	preferSubscription: boolean;
	now: number;
	maxAgeMs: number;
	paidPolicy?: PaidPolicy;
}): FallbackDecision {
	const { model, fallback, accounts, now } = input;
	const lane = subscriptionLane(model?.provider);
	if (!model || !lane) return { kind: "stay" };
	const { maxAgeMs } = input;
	const paidSpent = paidCountsAsSpent(lane.subscription, input.paidPolicy);
	const spent = (): boolean => subscriptionExhausted(accounts, lane.subscription, now, maxAgeMs, paidSpent);
	if (fallback && sameModel(model, fallback.to)) {
		if (lane.apis.includes(fallback.to.provider)) {
			return subscriptionUsable(accounts, lane.subscription, now, maxAgeMs, paidSpent)
				? { kind: "restore", to: fallback.from, reason: `${lane.label} quota is usable again` }
				: { kind: "stay" };
		}
		return spent()
			? { kind: "restore", to: fallback.from, reason: `${lane.label} quota is used up; spending ${lane.apiName} credits` }
			: { kind: "stay" };
	}
	if (model.provider === lane.subscription) {
		if (!spent()) return { kind: "stay" };
		const api = lane.apis.find((provider) => input.modelReady(provider, model.id));
		if (!api) return { kind: "stay", reason: `no ${lane.apis.map((provider) => `${provider}/${model.id}`).join(" or ")} model with a stored ${lane.apiName} key` };
		return {
			kind: "fallback",
			to: { provider: api, id: model.id },
			reason: paidSpent && accounts.some((a) => a.provider === lane.subscription && a.tier === "paid")
				? `${lane.label} included quota is used up and paid credits are off (paid never)`
				: `${lane.label} windows are at 100% and its credits are used up`,
		};
	}
	if (!input.preferSubscription || spent()) return { kind: "stay" };
	if (!input.modelReady(lane.subscription, model.id)) return { kind: "stay" };
	return {
		kind: "prefer",
		to: { provider: lane.subscription, id: model.id },
		reason: `${lane.label} quota is still available`,
	};
}

export interface FallbackRegistry<M extends ModelRef> {
	find(provider: string, id: string): M | undefined;
	hasConfiguredAuth(model: M): boolean;
}

/** Applies `decideFallback` per session and remembers its own switches, so only those are switched back. */
export class ApiFallbackRouter<M extends ModelRef> {
	private readonly fallbacks = new Map<string, LaneSwitch>();
	private readonly chosen = new Set<string>();
	private readonly warned = new Set<string>();
	private switching = false;
	private readonly setModel: (model: M) => Promise<boolean>;

	constructor(setModel: (model: M) => Promise<boolean>) {
		this.setModel = setModel;
	}

	/** Any model change it did not make itself (the user's pick, a native fallback) ends its claim and its auto-preference. */
	noteModelSelected(sessionId: string): void {
		if (this.switching) return;
		this.fallbacks.delete(sessionId);
		this.chosen.add(sessionId);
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
		const config = store.config();
		const decision = decideFallback({
			model,
			fallback: this.fallbacks.get(sessionId),
			accounts: store.snapshot().accounts,
			modelReady: (provider, id) => {
				const target = registry.find(provider, id);
				return target !== undefined && registry.hasConfiguredAuth(target);
			},
			preferSubscription: config.preferSubscription && !this.chosen.has(sessionId),
			now,
			maxAgeMs: config.pollSeconds * 3_000,
			paidPolicy: config.paidPolicy,
		});
		if (decision.kind === "stay") {
			if (decision.reason && !this.warned.has(sessionId)) {
				this.warned.add(sessionId);
				notify?.(`${decision.reason}; staying on ${selector(model)}.`, "warning");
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
		if (decision.kind === "restore") this.fallbacks.delete(sessionId);
		else this.fallbacks.set(sessionId, { from: { provider: model.provider, id: model.id }, to: decision.to, since: now });
		this.warned.delete(sessionId);
		store.appendEvent({ at: now, kind: "switch", provider: model.provider, from, to, reason: decision.reason });
		notify?.(
			decision.kind === "prefer"
				? `${decision.reason}: switched ${from} → ${to} (no pay-per-token spend). The API takes over only when that quota runs out.`
				: decision.kind === "fallback"
					? `${decision.reason}: switched ${from} → ${to} (billed to the ${decision.to.provider} API). omo-mods switches back when subscription quota or credits return.`
					: `${decision.reason}: switched back ${from} → ${to}.`,
			decision.kind === "fallback" ? "warning" : "info",
		);
		return true;
	}
}
