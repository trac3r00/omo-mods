import type { AccountUsage, UsageWindow } from "./types.ts";

export interface HistoryRow {
	t: number;
	p: string;
	a: string;
	w: Array<[string, string, number]>;
}

export interface AccountForecast {
	windowLabel: string;
	/** Percent of the window used per hour over the recent readings. */
	ratePerHour: number;
	/** When the window hits 100% at this pace, if that happens before it resets. */
	runsOutAt?: number;
	resetsAt?: number;
	/** Percent of a weekly window that will reset unused at this pace (only reported inside its last day). */
	unusedAtReset?: number;
}

const LOOKBACK_MS = 6 * 3_600_000;
const MIN_SPAN_MS = 20 * 60_000;
const HOUR = 3_600_000;

function series(rows: readonly HistoryRow[], windowId: string, now: number): Array<{ t: number; used: number }> {
	const points = rows
		.flatMap((row) => {
			const hit = row.w.find(([id]) => id === windowId);
			return hit ? [{ t: row.t, used: hit[2] }] : [];
		})
		.sort((a, b) => a.t - b.t);
	let start = 0;
	for (let i = 1; i < points.length; i++) {
		const previous = points[i - 1];
		const current = points[i];
		if (previous && current && current.used < previous.used - 1) start = i;
	}
	return points.slice(start).filter((point) => now - point.t <= LOOKBACK_MS);
}

function windowForecast(window: UsageWindow, rows: readonly HistoryRow[], now: number): AccountForecast | undefined {
	const points = series(rows, window.id, now);
	const first = points[0];
	const last = points.at(-1);
	if (!first || !last || last.t - first.t < MIN_SPAN_MS) return undefined;
	const ratePerHour = Math.max(0, (last.used - first.used) / ((last.t - first.t) / HOUR));
	const base = { windowLabel: window.label, ratePerHour, ...(window.resetsAt === undefined ? {} : { resetsAt: window.resetsAt }) };
	if (ratePerHour < 0.05) return base;
	const runsOutAt = now + ((100 - window.usedPercent) / ratePerHour) * HOUR;
	const beforeReset = window.resetsAt === undefined || runsOutAt < window.resetsAt;
	const hoursToReset = window.resetsAt === undefined ? undefined : (window.resetsAt - now) / HOUR;
	const unused = window.kind === "weekly" && hoursToReset !== undefined && hoursToReset < 24 ? 100 - (window.usedPercent + ratePerHour * hoursToReset) : undefined;
	return {
		...base,
		...(beforeReset ? { runsOutAt } : {}),
		...(unused !== undefined && unused >= 10 ? { unusedAtReset: Math.round(unused) } : {}),
	};
}

/** The window that will run dry first at the recent pace; otherwise the one with quota about to expire unused. */
export function forecastAccount(account: AccountUsage, rows: readonly HistoryRow[], now: number): AccountForecast | undefined {
	const mine = rows.filter((row) => row.p === account.provider && row.a === account.account);
	const forecasts = account.windows
		.filter((window) => window.id !== "extra_usage")
		.map((window) => windowForecast(window, mine, now))
		.filter((forecast): forecast is AccountForecast => forecast !== undefined);
	const dry = forecasts.filter((f) => f.runsOutAt !== undefined).sort((a, b) => (a.runsOutAt ?? 0) - (b.runsOutAt ?? 0))[0];
	return dry ?? forecasts.find((f) => f.unusedAtReset !== undefined);
}

function longestReset(account: AccountUsage): number | undefined {
	const windows = account.windows.filter((w) => w.id !== "extra_usage" && w.resetsAt !== undefined);
	if (windows.length === 0) return undefined;
	const longest = windows.reduce((a, b) => ((b.windowSeconds ?? 0) > (a.windowSeconds ?? 0) || (b.kind === "weekly" && a.kind !== "weekly") ? b : a));
	return longest.resetsAt;
}

/**
 * Autopilot order when the user has not set one: drain the account whose long window
 * resets soonest, because its remaining quota is lost at that reset while the others keep.
 * An explicit priority always wins.
 */
export function effectivePriority(explicit: readonly string[], accounts: readonly AccountUsage[], autopilot: boolean): string[] {
	if (explicit.length > 0 || !autopilot) return [...explicit];
	return accounts
		.filter((account) => account.source === "subscription")
		.map((account, index) => ({ name: account.account, reset: longestReset(account), index }))
		.sort((a, b) => (a.reset ?? Number.POSITIVE_INFINITY) - (b.reset ?? Number.POSITIVE_INFINITY) || a.index - b.index)
		.map((entry) => entry.name);
}
