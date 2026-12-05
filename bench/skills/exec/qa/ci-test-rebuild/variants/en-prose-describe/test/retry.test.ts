import { describe, expect, test } from "bun:test";
import { retry, type Sleep } from "../src/retry.ts";
import { loadCatalog } from "./helpers.ts";

const catalog = loadCatalog();

async function within<T>(work: Promise<T>, ms = 1000): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error("timed out")), ms);
	});
	try {
		return await Promise.race([work, deadline]);
	} finally {
		clearTimeout(timer);
	}
}

describe("retry", () => {
	const waits: number[] = [];
	const sleep: Sleep = (ms) => {
		waits.push(ms);
		return Promise.resolve();
	};
	const failUntil = (n: number) => {
		let calls = 0;
		return async (attempt: number) => {
			calls = attempt;
			if (calls < n) throw new Error(`down ${calls}`);
			return catalog[0]?.sku;
		};
	};
	const reset = () => void (waits.length = 0);

	test("returns the first successful result", async () => {
		reset();
		let calls = 0;
		const result = await retry(async () => (calls++, catalog.length), { sleep });
		expect([result, calls, waits]).toEqual([catalog.length, 1, []]);
	});

	test("retries a failing call until it succeeds", async () => {
		reset();
		const result = await within(retry(failUntil(3), { attempts: 3, baseDelayMs: 200, sleep }));
		expect(result).toBe(catalog[0]?.sku);
		expect(waits).toHaveLength(2);
	});

	test("gives up after the configured number of attempts", async () => {
		reset();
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
		reset();
		await retry(failUntil(2), { attempts: 2, baseDelayMs: 150, sleep });
		expect(waits).toEqual([150]);
	});

	test("doubles the delay between attempts", async () => {
		reset();
		await within(retry(failUntil(4), { attempts: 4, baseDelayMs: 200, sleep }));
		expect(waits).toEqual([200, 400, 800]);
	});

	test("passes the attempt number to the call", async () => {
		reset();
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

	test("real default timer is used when no sleep is passed", async () => {
		const t0 = performance.now();
		await retry(failUntil(2), { baseDelayMs: 20 });
		expect(performance.now() - t0).toBeGreaterThanOrEqual(15);
	});
});
