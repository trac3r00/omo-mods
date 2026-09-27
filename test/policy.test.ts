import { describe, expect, test } from "bun:test";
import { planRouting, type RoutingInput } from "../src/modules/usage/policy.ts";
import type { AccountUsage, SlotView } from "../src/modules/usage/types.ts";

const NOW = 1_000_000_000_000;
const DAY = 86_400_000;

function account(name: string, tier: AccountUsage["tier"], used: number, extra: Partial<AccountUsage> = {}): AccountUsage {
	return {
		provider: "chatgpt-subscription",
		account: name,
		label: name,
		source: "subscription",
		windows: [{ id: "primary", label: "Weekly", kind: "weekly", usedPercent: used, resetsAt: NOW + 3 * DAY }],
		subLimits: [],
		models: [],
		tier,
		fetchedAt: NOW - 1000,
		...extra,
	};
}

function slot(name: string, extra: Partial<SlotView> = {}): SlotView {
	return { provider: "chatgpt-subscription", lane: "stored", name, revision: `rev-${name}`, ...extra };
}

function input(accounts: AccountUsage[], overrides: Partial<RoutingInput> = {}): RoutingInput {
	return {
		provider: "chatgpt-subscription",
		slots: accounts.map((a) => slot(a.account)),
		accounts: new Map(accounts.map((a) => [a.account, a])),
		priority: [],
		owned: [],
		paidPolicy: "last-resort",
		needPercent: 3,
		cooledUntil: new Map(),
		now: NOW,
		softBlockMs: 600_000,
		staleAfterMs: 900_000,
		...overrides,
	};
}

describe("planRouting", () => {
	test("drains in priority order and skips an account below the headroom a run needs", () => {
		const plan = planRouting(
			input([account("default", "included", 98), account("login-2", "exhausted", 100), account("login-3", "included", 3)]),
		);
		expect(plan.pin).toBe("login-3");
		expect(plan.actions).toEqual([
			{
				kind: "block",
				provider: "chatgpt-subscription",
				lane: "stored",
				name: "login-2",
				blockedUntil: NOW + 3 * DAY,
				revision: "rev-login-2",
				reason: "quota exhausted",
			},
		]);
	});

	test("explicit priority wins over native order", () => {
		const plan = planRouting(input([account("a", "included", 10), account("b", "included", 10)], { priority: ["b", "a"] }));
		expect(plan.pin).toBe("b");
	});

	test("paid credits are held back while included quota exists, and used as last resort", () => {
		const withIncluded = planRouting(input([account("paid", "paid", 100), account("free", "included", 50)], { priority: ["paid", "free"] }));
		expect(withIncluded.pin).toBe("free");
		expect(withIncluded.actions[0]).toMatchObject({ name: "paid", kind: "block", reason: "prefer included quota over paid credits" });

		const onlyPaid = planRouting(input([account("paid", "paid", 100), account("gone", "exhausted", 100)]));
		expect(onlyPaid.pin).toBe("paid");
		expect(onlyPaid.actions.map((a) => a.name)).toEqual(["gone"]);
	});

	test("never blocks every account; leaves the pool and model fallback to decide", () => {
		const plan = planRouting(input([account("x", "exhausted", 100), account("y", "exhausted", 100)]));
		expect(plan.actions).toEqual([]);
		expect(plan.notes[0]).toContain("no account has usable quota");
	});

	test("paid policy never keeps every paid account blocked even when nothing else is usable", () => {
		const plan = planRouting(input([account("p1", "paid", 100), account("p2", "paid", 100)], { paidPolicy: "never" }));
		expect(plan.actions.filter((action) => action.kind === "block").map((action) => action.name).sort()).toEqual(["p1", "p2"]);
		expect(plan.usable).toEqual([]);
	});

	test("paid policy never blocks paid accounts when something else is usable", () => {
		const plan = planRouting(
			input([account("paid", "paid", 100), account("unknown", "unknown", 0, { error: "timeout" })], { paidPolicy: "never" }),
		);
		expect(plan.actions[0]).toMatchObject({ name: "paid", reason: "paid credits disabled" });
		expect(plan.pin).toBe("unknown");
	});

	test("an account left for low headroom is not chosen first again until its window resets", () => {
		const accounts = [account("a", "included", 50), account("b", "included", 60)];
		const plan = planRouting(input(accounts, { cooledUntil: new Map([["a", NOW + DAY]]) }));
		expect(plan.pin).toBe("b");
	});

	test("with every account low it keeps using whatever quota is left, largest first", () => {
		const plan = planRouting(input([account("a", "included", 99), account("b", "included", 98.5)], { needPercent: 5 }));
		expect(plan.pin).toBe("b");
	});

	test("clears only its own blocks and never shortens a native cooldown", () => {
		const blockedUntil = NOW + DAY;
		const accounts = [account("ours", "included", 10), account("native", "exhausted", 100), account("ok", "included", 5)];
		const plan = planRouting(
			input(accounts, {
				slots: [
					slot("ours", { blockedUntil, blockReason: "rate_limit" }),
					slot("native", { blockedUntil: NOW + 10 * DAY, blockReason: "rate_limit" }),
					slot("ok"),
				],
				owned: [{ provider: "chatgpt-subscription", lane: "stored", name: "ours", blockedUntil, reason: "x", setAt: NOW - 1 }],
			}),
		);
		expect(plan.actions).toEqual([
			{ kind: "clear", provider: "chatgpt-subscription", lane: "stored", name: "ours", blockedUntil, reason: "quota available again" },
		]);
	});

	test("unknown usage never moves the pin away from the current account", () => {
		const plan = planRouting(
			input([account("a", "unknown", 0, { error: "timeout" }), account("b", "unknown", 0, { error: "timeout" })], { currentPin: "b" }),
		);
		expect(plan.pin).toBe("b");
	});

	test("stale usage counts as unknown and is never blocked", () => {
		const stale = account("old", "exhausted", 100, { fetchedAt: NOW - 3_600_000 });
		const plan = planRouting(input([stale, account("fresh", "included", 1)]));
		expect(plan.actions).toEqual([]);
	});
});
