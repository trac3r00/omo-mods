import { describe, expect, test } from "bun:test";
import { effectivePriority, forecastAccount, type HistoryRow } from "../src/modules/usage/forecast.ts";
import { planRouting } from "../src/modules/usage/policy.ts";
import type { AccountUsage, SlotView, UsageWindow } from "../src/modules/usage/types.ts";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 8, 23, 12);

function account(name: string, windows: UsageWindow[]): AccountUsage {
	return { provider: "chatgpt-subscription", account: name, label: name, source: "subscription", windows, subLimits: [], models: [], tier: "included", fetchedAt: NOW };
}

function weekly(usedPercent: number, resetsIn: number): UsageWindow {
	return { id: "secondary", label: "weekly", kind: "weekly", usedPercent, resetsAt: NOW + resetsIn, windowSeconds: 604_800 };
}

function rows(name: string, points: Array<[hoursAgo: number, used: number]>): HistoryRow[] {
	return points.map(([hoursAgo, used]) => ({ t: NOW - hoursAgo * HOUR, p: "chatgpt-subscription", a: name, w: [["secondary", "weekly", used]] }));
}

describe("forecastAccount", () => {
	test("projects when the window runs out at the recent pace", () => {
		const forecast = forecastAccount(account("a", [weekly(40, 48 * HOUR)]), rows("a", [[2, 30], [1, 35], [0, 40]]), NOW);
		expect(forecast?.ratePerHour).toBeCloseTo(5);
		expect(forecast?.runsOutAt).toBe(NOW + 12 * HOUR);
	});

	test("no run-out when the window resets first; reports quota about to reset unused", () => {
		const forecast = forecastAccount(account("a", [weekly(40, 6 * HOUR)]), rows("a", [[2, 30], [0, 40]]), NOW);
		expect(forecast?.runsOutAt).toBeUndefined();
		expect(forecast?.unusedAtReset).toBe(30);
	});

	test("readings from before a window reset are ignored", () => {
		const forecast = forecastAccount(account("a", [weekly(5, 100 * HOUR)]), rows("a", [[3, 90], [2.5, 95], [1, 2], [0, 5]]), NOW);
		expect(forecast?.ratePerHour).toBeCloseTo(3);
	});

	test("too little history gives no forecast", () => {
		expect(forecastAccount(account("a", [weekly(40, 48 * HOUR)]), rows("a", [[0.1, 39], [0, 40]]), NOW)).toBeUndefined();
	});
});

describe("autopilot priority", () => {
	const soon = account("soon", [weekly(20, 10 * HOUR)]);
	const later = account("later", [weekly(20, 120 * HOUR)]);
	const unknown = account("unknown", []);

	test("drains the account whose quota resets first; unknown resets go last", () => {
		expect(effectivePriority([], [unknown, later, soon], true)).toEqual(["soon", "later", "unknown"]);
	});

	test("an explicit order always wins, and autopilot can be turned off", () => {
		expect(effectivePriority(["later"], [later, soon], true)).toEqual(["later"]);
		expect(effectivePriority([], [later, soon], false)).toEqual([]);
	});

	test("routing pins the soonest-reset account when both have room", () => {
		const slots: SlotView[] = [later, soon].map((a) => ({ provider: a.provider, lane: "stored", name: a.account }));
		const plan = planRouting({
			provider: "chatgpt-subscription",
			slots,
			accounts: new Map([later, soon].map((a) => [a.account, a])),
			priority: effectivePriority([], [later, soon], true),
			owned: [],
			paidPolicy: "last-resort",
			needPercent: 5,
			cooledUntil: new Map(),
			now: NOW,
			softBlockMs: 600_000,
			staleAfterMs: 900_000,
		});
		expect(plan.pin).toBe("soon");
	});
});
