import { expect, test } from "bun:test";
import { backoffDelay, fetchWithRetry, isRetryableStatus } from "../src/index.ts";

function scripted(statuses: Array<number | "error">) {
	const calls: number[] = [];
	const fetch = async (): Promise<Response> => {
		const next = statuses[calls.length] ?? 200;
		calls.push(calls.length);
		if (next === "error") throw new TypeError("network down");
		return new Response(null, { status: next });
	};
	return { calls, fetch };
}

const noSleep = async (): Promise<void> => {};

test("returns the first success without retrying", async () => {
	const { calls, fetch } = scripted([200]);
	expect((await fetchWithRetry("https://x.test", undefined, { fetch, sleep: noSleep })).status).toBe(200);
	expect(calls.length).toBe(1);
});

test("retries a 503 until it succeeds", async () => {
	const { calls, fetch } = scripted([503, 503, 200]);
	expect((await fetchWithRetry("https://x.test", undefined, { fetch, sleep: noSleep })).status).toBe(200);
	expect(calls.length).toBe(3);
});

test("stops after three retries by default", async () => {
	const { calls, fetch } = scripted([500, 500, 500, 500, 500, 500]);
	expect((await fetchWithRetry("https://x.test", undefined, { fetch, sleep: noSleep })).status).toBe(500);
	expect(calls.length).toBe(4);
});

test("does not retry a 404", async () => {
	const { calls, fetch } = scripted([404]);
	expect((await fetchWithRetry("https://x.test", undefined, { fetch, sleep: noSleep })).status).toBe(404);
	expect(calls.length).toBe(1);
});

test("throws the network error once retries run out", async () => {
	const { fetch } = scripted(["error", "error"]);
	expect(fetchWithRetry("https://x.test", undefined, { fetch, sleep: noSleep, retries: 1 })).rejects.toThrow("network down");
});

test("waits with capped exponential backoff", async () => {
	const waits: number[] = [];
	const { fetch } = scripted([500, 500, 500, 200]);
	await fetchWithRetry("https://x.test", undefined, { fetch, sleep: async (ms) => void waits.push(ms), baseMs: 100, maxMs: 300 });
	expect(waits).toEqual([100, 200, 300]);
	expect(backoffDelay(10)).toBe(2000);
});

test("classifies statuses", () => {
	expect([408, 429, 500, 503].every(isRetryableStatus)).toBe(true);
	expect([200, 301, 400, 404].some(isRetryableStatus)).toBe(false);
});
