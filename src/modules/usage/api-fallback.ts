import { ANTHROPIC_PROVIDER, CODEX_PROVIDER } from "./pool.ts";
import type { UsageStore } from "./store.ts";
import type { AccountUsage } from "./types.ts";

export const OPENAI_API_PROVIDER = "openai";

/** A subscription and the API providers that serve the same model ids, in the order they are tried. */
export interface ApiLane {
	subscription: string;
	name: string;
	api: string;
	apiProviders: readonly string[];
}

export const API_LANES: readonly ApiLane[] = [
	{ subscription: CODEX_PROVIDER, name: "ChatGPT", api: "OpenAI API", apiProviders: [OPENAI_API_PROVIDER] },
	{ subscription: ANTHROPIC_PROVIDER, name: "Claude", api: "Anthropic API", apiProviders: ["anthropic-api", "anthropic"] },
];

export const apiLane = (provider: string | undefined): ApiLane | undefined => API_LANES.find((lane) => lane.subscription === provider);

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

// A failed refresh keeps the previous good reading (`refreshError`); it still counts until it is older
// than `maxAgeMs`. Claude's usage endpoint answers 429 to frequent polls, most often on a spent account.
function freshReadings(provider: string, accounts: readonly AccountUsage[], now: number, maxAgeMs: number): AccountUsage[] {
	return accounts.filter((a) => a.provider === provider && !a.error && now - a.fetchedAt <= maxAgeMs);
}

/**
 * Every login of the subscription has a fresh reading and every one is spent: its windows are at 100%
 * and its credits or extra usage are not usable (`exhausted`). A missing, failed-without-reading or
 * stale reading of any login is not proof.
 */
export function subscriptionExhausted(provider: string, accounts: readonly AccountUsage[], now: number, maxAgeMs: number): boolean {
	const logins = accounts.filter((a) => a.provider === provider);
	const fresh = freshReadings(provider, accounts, now, maxAgeMs);
	return logins.length > 0 && fresh.length === logins.length && fresh.every((a) => a.tier === "exhausted");
}

/** Some login of the subscription can serve again: window headroom (`included`) or usable credits (`paid`). */
export function subscriptionUsable(provider: string, accounts: readonly AccountUsage[], now: number, maxAgeMs: number): boolean {
	return freshReadings(provider, accounts, now, maxAgeMs).some((a) => a.tier === "included" || a.tier === "paid");
}

export function decideFallback(input: {
	model: ModelRef | undefined;
	fallback: ApiFallback | undefined;
	accounts: readonly AccountUsage[];
	/** Whether `provider/id` exists and has a stored key. */
	apiModelReady: (provider: string, id: string) => boolean;
	now: number;
	maxAgeMs: number;
}): FallbackDecision {
	const { model, fallback, accounts, now, maxAgeMs } = input;
	if (fallback && sameModel(model, fallback.to)) {
		const lane = apiLane(fallback.from.provider);
		return lane && subscriptionUsable(lane.subscription, accounts, now, maxAgeMs)
			? { kind: "restore", to: fallback.from, reason: `${lane.name} subscription quota is usable again` }
			: { kind: "stay" };
	}
	const lane = apiLane(model?.provider);
	if (!model || !lane || !subscriptionExhausted(lane.subscription, accounts, now, maxAgeMs)) return { kind: "stay" };
	const provider = lane.apiProviders.find((p) => input.apiModelReady(p, model.id));
	if (!provider) return { kind: "stay", reason: `no ${lane.apiProviders.map((p) => `${p}/${model.id}`).join(" or ")} model with a stored ${lane.api} key` };
	return { kind: "fallback", to: { provider, id: model.id }, reason: `${lane.name} subscription windows are at 100% and its credits are used up` };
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

	/** The subscription provider this session was switched away from, while the switch stands. */
	tracking(sessionId: string): string | undefined {
		return this.fallbacks.get(sessionId)?.from.provider;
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
			apiModelReady: (provider, id) => {
				const api = registry.find(provider, id);
				return api !== undefined && registry.hasConfiguredAuth(api);
			},
			now,
			maxAgeMs: store.config().pollSeconds * 3_000,
		});
		if (decision.kind === "stay") {
			if (decision.reason && !this.warned.has(sessionId)) {
				this.warned.add(sessionId);
				notify?.(`${apiLane(model.provider)?.name ?? model.provider} subscription quota and credits are used up, but there is ${decision.reason}; staying on ${selector(model)}.`, "warning");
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
		const lane = apiLane(model.provider);
		notify?.(
			decision.kind === "fallback" && lane
				? `${decision.reason}: switched ${from} → ${to} (billed to the ${lane.api}). omo-mods switches back when ${lane.name} quota or credits return.`
				: `${decision.reason}: switched back ${from} → ${to}.`,
			decision.kind === "fallback" ? "warning" : "info",
		);
		return true;
	}
}
