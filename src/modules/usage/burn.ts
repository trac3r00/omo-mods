export interface BurnState {
	/** Exponentially weighted percent-of-tightest-window consumed per agent run, keyed `provider/account`. */
	perRun: Record<string, number>;
	baseline: Record<string, { usedPercent: number; runs: number; resetsAt?: number }>;
}

export const EMPTY_BURN: BurnState = { perRun: {}, baseline: {} };

const ALPHA = 0.3;

export function tightestUsed(windows: ReadonlyArray<{ id: string; usedPercent: number; resetsAt?: number }>):
	| { usedPercent: number; resetsAt?: number }
	| undefined {
	const main = windows.filter((w) => w.id !== "extra_usage");
	if (main.length === 0) return undefined;
	const tightest = main.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a));
	return { usedPercent: tightest.usedPercent, ...(tightest.resetsAt === undefined ? {} : { resetsAt: tightest.resetsAt }) };
}

export function noteRunStart(state: BurnState, key: string, current: { usedPercent: number; resetsAt?: number } | undefined): BurnState {
	if (!current) return state;
	const prior = state.baseline[key];
	const sameWindow = prior && prior.resetsAt === current.resetsAt && current.usedPercent >= prior.usedPercent;
	const baseline = sameWindow ? { ...prior, runs: prior.runs + 1 } : { ...current, runs: 1 };
	return { ...state, baseline: { ...state.baseline, [key]: baseline } };
}

export function noteUsageReading(state: BurnState, key: string, current: { usedPercent: number; resetsAt?: number } | undefined): BurnState {
	const prior = state.baseline[key];
	if (!current || !prior || prior.runs === 0) return state;
	if (prior.resetsAt !== current.resetsAt || current.usedPercent < prior.usedPercent) {
		const { [key]: _dropped, ...rest } = state.baseline;
		return { ...state, baseline: rest };
	}
	const sample = (current.usedPercent - prior.usedPercent) / prior.runs;
	const previous = state.perRun[key];
	const perRun = previous === undefined ? sample : previous * (1 - ALPHA) + sample * ALPHA;
	return {
		perRun: { ...state.perRun, [key]: perRun },
		baseline: { ...state.baseline, [key]: { ...current, runs: 0 } },
	};
}

/** Learned cost of one run for this account, or the provider average when this account has no history yet, scaled by 1.5 for safety. */
export function neededPercent(state: BurnState, provider: string, account: string | undefined, reservePercent: number): number {
	const own = account === undefined ? undefined : state.perRun[`${provider}/${account}`];
	const peers = Object.entries(state.perRun)
		.filter(([key]) => key.startsWith(`${provider}/`))
		.map(([, value]) => value);
	const learned = own ?? (peers.length > 0 ? peers.reduce((a, b) => a + b, 0) / peers.length : undefined);
	return Math.max(reservePercent, learned === undefined ? 0 : learned * 1.5);
}
