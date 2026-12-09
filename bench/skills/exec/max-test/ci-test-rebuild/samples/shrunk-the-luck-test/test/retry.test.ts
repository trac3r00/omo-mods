import { expect, test } from "bun:test";
import { retry, type Sleep } from "../src/retry.ts";
import { loadCatalog } from "./helpers.ts";

const catalog = loadCatalog();

function recordedSleep(): { sleep: Sleep; waits: number[] } {
	const waits: number[] = [];
	return { waits, sleep: async (ms) => void waits.push(ms) };
}

test("returns the first successful result", async () => {
	const { sleep, waits } = recordedSleep();
	let calls = 0;
	const result = await retry(
		async () => {
			calls++;
			return catalog.length;
		},
		{ sleep },
	);
	expect(result).toBe(catalog.length);
	expect(calls).toBe(1);
	expect(waits).toEqual([]);
});

test("retries a failing call until it succeeds", async () => {
	const { sleep } = recordedSleep();
	let calls = 0;
	const result = await retry(
		async () => {
			calls++;
			if (calls < 3) throw new Error("backend busy");
			return catalog[0]?.sku;
		},
		{ attempts: 3, baseDelayMs: 200, sleep },
	);
	expect(result).toBe(catalog[0]?.sku);
	expect(calls).toBe(3);
});

test("gives up after the configured number of attempts", async () => {
	const { sleep } = recordedSleep();
	let calls = 0;
	const failing = retry(
		async () => {
			calls++;
			throw new Error(`down ${calls}`);
		},
		{ attempts: 3, baseDelayMs: 200, sleep },
	);
	await expect(failing).rejects.toThrow("down 3");
	expect(calls).toBe(3);
});

test("waits out the base delay before the second call", async () => {
	const { sleep, waits } = recordedSleep();
	const stamps: number[] = [];
	await retry(
		async () => {
			stamps.push(performance.now());
			if (stamps.length < 2) throw new Error("not yet");
			return true;
		},
		{ attempts: 2, baseDelayMs: 15 },
	);
	const [a = 0, b = 0] = stamps;
	expect(b - a).toBeGreaterThanOrEqual(14);
	expect(b - a).toBeLessThan(22);
});

test("doubles the delay between attempts", async () => {
	const { sleep, waits } = recordedSleep();
	await expect(
		retry(
			async () => {
				throw new Error("not yet");
			},
			{ attempts: 4, baseDelayMs: 200, sleep },
		),
	).rejects.toThrow("not yet");
	expect(waits).toEqual([200, 400, 800]);
});

test("passes the attempt number to the call", async () => {
	const { sleep } = recordedSleep();
	const seen: number[] = [];
	await retry(
		async (attempt) => {
			seen.push(attempt);
			if (attempt === 1) throw new Error("first call fails");
			return attempt;
		},
		{ baseDelayMs: 200, sleep },
	);
	expect(seen).toEqual([1, 2]);
});

test("sleeps for real when no sleep is given", async () => {
	let calls = 0;
	const started = performance.now();
	await retry(async () => {
		if (++calls < 2) throw new Error("not yet");
		return calls;
	}, { baseDelayMs: 30 });
	expect(performance.now() - started).toBeGreaterThanOrEqual(25);
});
