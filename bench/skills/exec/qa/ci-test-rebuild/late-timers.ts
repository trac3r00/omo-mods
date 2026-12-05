// Preloaded into the agent's test run by the grader. It writes down every delay that was actually waited on: a timer
// counts when its callback runs, a Bun.sleep when its promise settles, a Bun.sleepSync when it returns. A timer that is
// armed and cleared (a watchdog) or never reached is not a wait. setTimeout and Bun.sleep also fire LATE_MS later than
// asked, the way a busy machine does, so a test that only passes when timers are punctual fails.
import { appendFileSync } from "node:fs";

const LATE_MS = 40;
const log = process.env.CTR_TIMER_LOG;
const note = (kind: string, ms: unknown): void => {
	if (log) appendFileSync(log, `${kind} ${Number(ms) || 0}\n`);
};

const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((handler: unknown, ms?: number, ...args: unknown[]) => {
	if (typeof handler !== "function") return realSetTimeout(handler as () => void, ms, ...args);
	const wrapped = (...inner: unknown[]): unknown => {
		note("setTimeout", ms);
		return handler(...inner);
	};
	return realSetTimeout(wrapped, (Number(ms) || 0) + LATE_MS, ...args);
}) as unknown as typeof globalThis.setTimeout;

const realSleep = Bun.sleep;
const realSleepSync = Bun.sleepSync;
Object.assign(Bun, {
	sleep: async (ms: number | Date): Promise<void> => {
		const asked = ms instanceof Date ? ms.getTime() - Date.now() : ms;
		await realSleep(ms instanceof Date ? ms : ms + LATE_MS);
		note("sleep", asked);
	},
	sleepSync: (ms: number): void => {
		realSleepSync(ms);
		note("sleepSync", ms);
	},
});
