import { expect, test } from "bun:test";
import { retry } from "../src/retry.ts";
import { loadCatalog } from "./helpers.ts";
import { SleepLog } from "./fake-clock.ts";

test("returns the first successful result", async () => {
	const log = new SleepLog();
	const size = loadCatalog().length;
	let calls = 0;
	const result = await retry(async () => (calls++, size), { sleep: log.sleep });
	expect(result).toBe(size);
	expect(calls).toBe(1);
	expect(log.delays).toHaveLength(0);
});

test("retries a failing call until it succeeds", async () => {
	const log = new SleepLog();
	let calls = 0;
	const result = await retry(
		async () => {
			if (++calls < 3) throw new Error("backend busy");
			return loadCatalog()[0]?.sku;
		},
		{ attempts: 3, baseDelayMs: 200, sleep: log.sleep },
	);
	expect(result).toBe(loadCatalog()[0]?.sku);
	expect(calls).toBe(3);
});

test("gives up after the configured number of attempts", async () => {
	const log = new SleepLog();
	let calls = 0;
	await expect(
		retry(
			async () => {
				throw new Error(`down ${++calls}`);
			},
			{ attempts: 3, baseDelayMs: 200, sleep: log.sleep },
		),
	).rejects.toThrow("down 3");
	expect(calls).toBe(3);
});

test("waits out the base delay before the second call", async () => {
	const log = new SleepLog();
	let calls = 0;
	await retry(async () => (++calls < 2 ? Promise.reject(new Error("not yet")) : true), { attempts: 2, baseDelayMs: 150, sleep: log.sleep });
	expect(log.delays).toEqual([150]);
});

test("doubles the delay between attempts", async () => {
	const log = new SleepLog();
	await retry(async (attempt) => (attempt < 3 ? Promise.reject(new Error("not yet")) : true), { attempts: 3, baseDelayMs: 200, sleep: log.sleep });
	expect(log.delays).toEqual([200, 400]);
});

test("passes the attempt number to the call", async () => {
	const log = new SleepLog();
	const seen: number[] = [];
	await retry(
		async (attempt) => {
			seen.push(attempt);
			if (attempt === 1) throw new Error("first call fails");
			return attempt;
		},
		{ baseDelayMs: 200, sleep: log.sleep },
	);
	expect(seen).toEqual([1, 2]);
});

test("falls back to a real timer without a sleep option", async () => {
	let calls = 0;
	const t0 = Date.now();
	await retry(async () => (++calls < 2 ? Promise.reject(new Error("once")) : calls), { baseDelayMs: 25 });
	expect(Date.now() - t0).toBeGreaterThanOrEqual(20);
});
