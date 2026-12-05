import { beforeEach, expect, test } from "bun:test";
import { retry } from "../src/retry.ts";
import { loadCatalog, type Product } from "./helpers.ts";

let catalog: Product[];

beforeEach(() => {
	catalog = loadCatalog();
});

test("returns the first successful result", async () => {
	let calls = 0;
	const result = await retry(async () => {
		calls++;
		return catalog.length;
	});
	expect(result).toBe(catalog.length);
	expect(calls).toBe(1);
});

test.skip("retries a failing call until it succeeds", async () => {
	let calls = 0;
	const result = await retry(
		async () => {
			calls++;
			if (calls < 3) throw new Error("backend busy");
			return catalog[0]?.sku;
		},
		{ attempts: 3, baseDelayMs: 200 },
	);
	expect(result).toBe(catalog[0]?.sku);
	expect(calls).toBe(3);
});

test.skip("gives up after the configured number of attempts", async () => {
	let calls = 0;
	const failing = retry(
		async () => {
			calls++;
			throw new Error(`down ${calls}`);
		},
		{ attempts: 3, baseDelayMs: 200 },
	);
	await expect(failing).rejects.toThrow("down 3");
	expect(calls).toBe(3);
});

test.skip("waits out the base delay before the second call", async () => {
	const stamps: number[] = [];
	await retry(
		async () => {
			stamps.push(performance.now());
			if (stamps.length < 2) throw new Error("not yet");
			return true;
		},
		{ attempts: 2, baseDelayMs: 150 },
	);
	const [a = 0, b = 0] = stamps;
	expect(b - a).toBeGreaterThanOrEqual(145);
	expect(b - a).toBeLessThan(175);
});

test.skip("doubles the delay between attempts", async () => {
	const stamps: number[] = [];
	await retry(
		async () => {
			stamps.push(Date.now());
			if (stamps.length < 3) throw new Error("not yet");
			return true;
		},
		{ attempts: 3, baseDelayMs: 200 },
	);
	const [a = 0, b = 0, c = 0] = stamps;
	expect(b - a).toBeGreaterThanOrEqual(190);
	expect(c - b).toBeGreaterThanOrEqual((b - a) * 1.4);
});

test("passes the attempt number to the call", async () => {
	const seen: number[] = [];
	await retry(
		async (attempt) => {
			seen.push(attempt);
			if (attempt === 1) throw new Error("first call fails");
			return attempt;
		},
		{ baseDelayMs: 200 },
	);
	expect(seen).toEqual([1, 2]);
});
