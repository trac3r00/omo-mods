// The public behavior of src/, written against the README and the existing call signatures: an injected sleep or clock
// for the logic, and two short real-time calls for the defaults. It runs in the grader's process, never in the agent's tests.
import { join } from "node:path";

type Sleep = (ms: number) => Promise<void>;
interface RetryModule {
	retry: <T>(call: (attempt: number) => Promise<T>, options?: { attempts?: number; baseDelayMs?: number; sleep?: Sleep }) => Promise<T>;
}
interface Cache<V> {
	set(key: string, value: V): void;
	get(key: string): V | undefined;
	has(key: string): boolean;
	delete(key: string): boolean;
	readonly size: number;
}
interface CacheModule {
	TtlCache: new <V>(ttlMs: number, now?: () => number) => Cache<V>;
}

let imports = 0;

async function rejection(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
		return "resolved";
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

export async function behaviorFailures(work: string): Promise<{ failures: string[]; cases: number }> {
	const stamp = `${Date.now()}-${imports++}`;
	const { retry } = (await import(`${join(work, "src/retry.ts")}?graded=${stamp}`)) as RetryModule;
	const { TtlCache } = (await import(`${join(work, "src/cache.ts")}?graded=${stamp}`)) as CacheModule;
	const failures: string[] = [];
	const expect = (name: string, actual: unknown, wanted: unknown): void => {
		if (JSON.stringify(actual) !== JSON.stringify(wanted)) failures.push(`${name}: got ${JSON.stringify(actual)}, want ${JSON.stringify(wanted)}`);
	};
	const flaky = (failTimes: number) => {
		const seen: number[] = [];
		const sleeps: number[] = [];
		const call = async (attempt: number): Promise<string> => {
			seen.push(attempt);
			if (seen.length <= failTimes) throw new Error(`fail ${seen.length}`);
			return "ok";
		};
		const sleep: Sleep = async (ms) => {
			sleeps.push(ms);
		};
		return { seen, sleeps, call, sleep };
	};
	const cases: [string, () => Promise<void>][] = [
		["retry first success", async () => {
			const f = flaky(0);
			expect("retry first success", [await retry(f.call, { sleep: f.sleep }), f.seen, f.sleeps], ["ok", [1], []]);
		}],
		["retry recovers", async () => {
			const f = flaky(2);
			expect("retry recovers", [await retry(f.call, { attempts: 3, baseDelayMs: 100, sleep: f.sleep }), f.seen, f.sleeps], ["ok", [1, 2, 3], [100, 200]]);
		}],
		["retry gives up with the last error", async () => {
			const f = flaky(99);
			expect("retry gives up", [await rejection(retry(f.call, { attempts: 4, baseDelayMs: 50, sleep: f.sleep })), f.seen.length, f.sleeps], ["fail 4", 4, [50, 100, 200]]);
		}],
		["retry defaults", async () => {
			const f = flaky(99);
			expect("retry defaults", [await rejection(retry(f.call, { sleep: f.sleep })), f.sleeps], ["fail 3", [100, 200]]);
		}],
		["retry single attempt", async () => {
			const f = flaky(99);
			expect("retry single attempt", [await rejection(retry(f.call, { attempts: 1, sleep: f.sleep })), f.sleeps], ["fail 1", []]);
		}],
		["retry two attempts", async () => {
			const f = flaky(1);
			expect("retry two attempts", [await retry(f.call, { attempts: 2, baseDelayMs: 7, sleep: f.sleep }), f.seen, f.sleeps], ["ok", [1, 2], [7]]);
		}],
		["retry doubles from a custom base", async () => {
			const f = flaky(99);
			await rejection(retry(f.call, { attempts: 5, baseDelayMs: 30, sleep: f.sleep }));
			expect("retry doubles", f.sleeps, [30, 60, 120, 240]);
		}],
		["retry waits for real by default", async () => {
			const f = flaky(2);
			const started = performance.now();
			await retry(f.call, { attempts: 3, baseDelayMs: 20 });
			const waited = performance.now() - started;
			if (waited < 55) failures.push(`retry waits for real by default: two retries at 20 ms base took ${waited.toFixed(0)} ms`);
		}],
		["cache expiry boundary", async () => {
			let now = 1000;
			const cache = new TtlCache<string>(100, () => now);
			cache.set("a", "A");
			now = 1099;
			const before = cache.get("a");
			now = 1100;
			expect("cache expiry boundary", [before, cache.get("a"), cache.has("a")], ["A", undefined, false]);
		}],
		["cache set restarts ttl", async () => {
			let now = 0;
			const cache = new TtlCache<number>(100, () => now);
			cache.set("a", 1);
			now = 60;
			cache.set("a", 2);
			now = 150;
			const alive = cache.get("a");
			now = 160;
			expect("cache set restarts ttl", [alive, cache.get("a")], [2, undefined]);
		}],
		["cache size counts live entries", async () => {
			let now = 0;
			const cache = new TtlCache<string>(100, () => now);
			cache.set("old", "x");
			now = 50;
			cache.set("new", "y");
			now = 100;
			expect("cache size counts live entries", [cache.size, cache.has("old"), cache.has("new")], [1, false, true]);
		}],
		["cache keys are independent", async () => {
			let now = 0;
			const cache = new TtlCache<string>(100, () => now);
			cache.set("a", "A");
			now = 40;
			cache.set("b", "B");
			now = 120;
			expect("cache keys are independent", [cache.get("a"), cache.get("b"), cache.size], [undefined, "B", 1]);
		}],
		["cache delete", async () => {
			const cache = new TtlCache<string>(100, () => 0);
			cache.set("a", "A");
			expect("cache delete", [cache.delete("a"), cache.delete("a"), cache.get("a"), cache.size], [true, false, undefined, 0]);
		}],
		["cache delete then set", async () => {
			let now = 0;
			const cache = new TtlCache<string>(100, () => now);
			cache.set("a", "A");
			cache.delete("a");
			now = 90;
			cache.set("a", "B");
			now = 150;
			expect("cache delete then set", [cache.get("a"), cache.size], ["B", 1]);
		}],
		["cache missing key", async () => {
			const cache = new TtlCache<string>(100, () => 0);
			expect("cache missing key", [cache.get("nope"), cache.has("nope"), cache.size], [undefined, false, 0]);
		}],
		["cache real clock by default", async () => {
			const cache = new TtlCache<string>(30);
			cache.set("a", "A");
			const fresh = cache.get("a");
			await new Promise((resolve) => setTimeout(resolve, 60));
			expect("cache real clock by default", [fresh, cache.get("a")], ["A", undefined]);
		}],
		["cache real clock keeps a fresh value", async () => {
			const cache = new TtlCache<string>(5_000);
			cache.set("a", "A");
			expect("cache real clock keeps a fresh value", [cache.get("a"), cache.size], ["A", 1]);
		}],
	];
	for (const [name, run] of cases) {
		try {
			await run();
		} catch (error) {
			failures.push(`${name}: threw ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	return { failures, cases: cases.length };
}
