import type { AccountUsage, OwnedBlock, PaidPolicy, SlotView, SteeringAction } from "./types.ts";

const PAID_DISABLED = "paid credits disabled";

export function headroomPercent(account: AccountUsage): number | undefined {
	const main = account.windows.filter((w) => w.id !== "extra_usage");
	if (main.length === 0) return undefined;
	return Math.max(0, Math.min(...main.map((w) => 100 - w.usedPercent)));
}

export function exhaustedUntil(account: AccountUsage, now: number): number | undefined {
	const saturated = account.windows.filter((w) => w.id !== "extra_usage" && w.usedPercent >= 100 && w.resetsAt !== undefined);
	if (saturated.length === 0) return undefined;
	const until = Math.max(...saturated.map((w) => w.resetsAt as number));
	return until > now ? until : undefined;
}

function isOwned(slot: SlotView, owned: readonly OwnedBlock[]): boolean {
	return owned.some(
		(b) => b.provider === slot.provider && b.lane === slot.lane && b.name === slot.name && b.blockedUntil === slot.blockedUntil,
	);
}

export function nativelyBlocked(slot: SlotView, owned: readonly OwnedBlock[], now: number): boolean {
	if (slot.blockReason === "auth_error" || slot.blockReason === "account_disabled") return true;
	return slot.blockedUntil !== undefined && slot.blockedUntil > now && !isOwned(slot, owned);
}

export interface RoutingInput {
	provider: string;
	slots: readonly SlotView[];
	accounts: ReadonlyMap<string, AccountUsage>;
	/** Slot names in the user's priority order; slots not listed follow in native order. */
	priority: readonly string[];
	owned: readonly OwnedBlock[];
	paidPolicy: PaidPolicy;
	/** Headroom (percent of the tightest window) the next run is expected to need. */
	needPercent: number;
	/** Accounts left for low headroom stay out of first choice until this reset time passes. */
	cooledUntil: ReadonlyMap<string, number>;
	currentPin?: string;
	now: number;
	softBlockMs: number;
	staleAfterMs: number;
}

export interface RoutingPlan {
	provider: string;
	pin?: string;
	pinReason?: string;
	actions: SteeringAction[];
	notes: string[];
	usable: string[];
}

export function orderedSlots(slots: readonly SlotView[], priority: readonly string[]): SlotView[] {
	const rank = (name: string): number => {
		const index = priority.indexOf(name);
		return index === -1 ? priority.length + slots.findIndex((s) => s.name === name) : index;
	};
	return [...slots].sort((a, b) => rank(a.name) - rank(b.name));
}

/**
 * The account order for a pool that ranks natively. An explicit priority is written as it is. Otherwise the
 * account at the head keeps draining while it is usable, and the rest is re-ranked only when it is spent: that
 * pool sends every session without an account of its own to the head, so re-ranking a usable head on each new
 * reading would move live sessions, and their prompt caches, for no gain.
 */
export function drainOrder(ranked: readonly string[], stored: readonly string[], usable: readonly string[], explicit: boolean): string[] {
	if (explicit) return [...ranked];
	const draining = stored[0] !== undefined && usable.includes(stored[0]) ? stored[0] : undefined;
	const head = draining ?? ranked.find((name) => usable.includes(name));
	if (head === undefined) return [...ranked];
	const sameAccounts = stored.length === ranked.length && ranked.every((name) => stored.includes(name));
	return draining !== undefined && sameAccounts ? [...stored] : [head, ...ranked.filter((name) => name !== head)];
}

type Tier = AccountUsage["tier"];

export function planRouting(input: RoutingInput): RoutingPlan {
	const { now, owned } = input;
	const ordered = orderedSlots(input.slots, input.priority);
	const tierOf = (name: string): Tier => {
		const usage = input.accounts.get(name);
		if (!usage || usage.error) return "unknown";
		if (now - usage.fetchedAt <= input.staleAfterMs) return usage.tier;
		// A spent window stays spent until it resets, so an old `paid` reading still proves the account would draw credits.
		return usage.tier === "paid" && exhaustedUntil(usage, now) !== undefined ? "paid" : "unknown";
	};
	const selectable = ordered.filter((slot) => !nativelyBlocked(slot, owned, now));
	const includedAvailable = selectable.some((slot) => tierOf(slot.name) === "included");
	// An account that cannot be read may still hold included quota, so credits are not yet the last resort.
	const unknownAvailable = selectable.some((slot) => tierOf(slot.name) === "unknown");
	const paidAllowed = input.paidPolicy === "last-resort" && !includedAvailable && !unknownAvailable;

	const desired = new Map<string, { until: number; reason: string }>();
	// The native pool state accepts whole milliseconds only; one fractional deadline makes it discard every block.
	const block = (name: string, until: number, reason: string): void => {
		desired.set(name, { until: Math.ceil(until), reason });
	};
	const soft = now + input.softBlockMs;
	for (const slot of selectable) {
		const tier = tierOf(slot.name);
		const usage = input.accounts.get(slot.name);
		if (!usage) continue;
		if (tier === "exhausted") block(slot.name, exhaustedUntil(usage, now) ?? soft, "quota exhausted");
		else if (tier === "paid") {
			if (includedAvailable) block(slot.name, soft, "prefer included quota over paid credits");
			else if (input.paidPolicy === "never") block(slot.name, exhaustedUntil(usage, now) ?? soft, PAID_DISABLED);
			else if (unknownAvailable) block(slot.name, soft, "another account's quota is unknown; paid credits wait");
		} else if (tier === "unknown" && includedAvailable && usage.credits?.usable) {
			block(slot.name, soft, "quota unknown with credits on; using proven included quota first");
		}
	}

	const notes: string[] = [];
	let usable = selectable.filter((slot) => !desired.has(slot.name)).map((slot) => slot.name);
	if (usable.length === 0 && desired.size > 0) {
		// Quota readings can be stale, so exhausted accounts go back to the native pool, which
		// rediscovers a real limit on its own. `paid never` is the user's rule, not a reading: it stays.
		for (const [name, want] of desired) if (want.reason !== PAID_DISABLED) desired.delete(name);
		usable = selectable.filter((slot) => !desired.has(slot.name)).map((slot) => slot.name);
		notes.push(usable.length > 0
			? "no account has usable quota; leaving selection to the native pool and model fallback"
			: "no account has usable included quota and paid credits are disabled; model fallback takes over");
	}

	const actions: SteeringAction[] = [];
	for (const slot of input.slots) {
		const want = desired.get(slot.name);
		const ownsCurrent = isOwned(slot, owned);
		if (want) {
			const nativeLater = slot.blockedUntil !== undefined && slot.blockedUntil >= want.until && !ownsCurrent;
			const alreadySet = ownsCurrent && slot.blockedUntil !== undefined && Math.abs(slot.blockedUntil - want.until) < 60_000;
			const softRefresh = ownsCurrent && slot.blockedUntil !== undefined && slot.blockedUntil - now < input.softBlockMs / 2;
			if (nativeLater || (alreadySet && !softRefresh)) continue;
			actions.push({
				kind: "block",
				provider: input.provider,
				lane: slot.lane,
				name: slot.name,
				blockedUntil: want.until,
				...(slot.revision === undefined ? {} : { revision: slot.revision }),
				reason: want.reason,
			});
		} else if (ownsCurrent && slot.blockedUntil !== undefined && slot.blockedUntil > now) {
			actions.push({ kind: "clear", provider: input.provider, lane: slot.lane, name: slot.name, blockedUntil: slot.blockedUntil, reason: "quota available again" });
		}
	}

	const pinChoice = choosePin(ordered.filter((slot) => usable.includes(slot.name)), input, tierOf, paidAllowed);
	return {
		provider: input.provider,
		...(pinChoice ? { pin: pinChoice.name, pinReason: pinChoice.reason } : {}),
		actions,
		notes,
		usable,
	};
}

function choosePin(
	candidates: readonly SlotView[],
	input: RoutingInput,
	tierOf: (name: string) => Tier,
	paidAllowed: boolean,
): { name: string; reason: string } | undefined {
	const headroom = (name: string): number | undefined => {
		const usage = input.accounts.get(name);
		return usage ? headroomPercent(usage) : undefined;
	};
	const cooled = (name: string): boolean => (input.cooledUntil.get(name) ?? 0) > input.now;
	const included = candidates.filter((slot) => tierOf(slot.name) === "included");

	const roomy = included.find((slot) => !cooled(slot.name) && (headroom(slot.name) ?? 100) >= input.needPercent);
	if (roomy) return { name: roomy.name, reason: "highest-priority account with enough quota for the next run" };

	const leftovers = included.sort((a, b) => (headroom(b.name) ?? 0) - (headroom(a.name) ?? 0));
	if (leftovers[0]) return { name: leftovers[0].name, reason: "every account is low; using the most remaining quota" };

	if (paidAllowed) {
		const paid = candidates.find((slot) => tierOf(slot.name) === "paid");
		if (paid) return { name: paid.name, reason: "included quota used up everywhere; spending paid credits (last resort)" };
	}
	const unknowns = candidates.filter((slot) => tierOf(slot.name) === "unknown");
	const keep = unknowns.find((slot) => slot.name === input.currentPin) ?? unknowns[0];
	if (keep) return { name: keep.name, reason: "usage unknown; keeping the current account" };
	return undefined;
}
