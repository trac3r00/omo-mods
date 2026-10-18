import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fork } from "node:child_process";
import { readApiRequestSummary, recordApiRequest } from "../src/modules/anthropic/metrics.ts";

const directories: string[] = [];

function agentDir(): string {
	const path = mkdtempSync(join(tmpdir(), "anthropic-metrics-"));
	directories.push(path);
	return path;
}

afterEach(() => {
	for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe("Anthropic API request metrics", () => {
	test("bounds retained records and persists only explicit allowlisted fields", () => {
		const dir = agentDir();
		const sentinel = "SENSITIVE_SENTINEL";
		const record = {
			requestId: "id",
			provider: "anthropic",
			model: "claude",
			startedAt: 1,
			durationMs: 2,
			outcome: "success" as const,
			secret: sentinel,
			headers: sentinel,
			body: sentinel,
			apiKey: sentinel,
			prompt: sentinel,
		};
		for (let i = 0; i < 2_005; i++) recordApiRequest(dir, { ...record, requestId: String(i), startedAt: i });
		const summary = readApiRequestSummary(dir);
		expect(summary.requests).toBe(2_000);
		expect(readApiRequestSummary(dir, { since: 2_000 }).requests).toBe(5);
		const persisted = readFileSync(join(dir, "omo-mods", "anthropic", "usage.sqlite"));
		expect(persisted.toString("utf8")).not.toContain(sentinel);
		expect(statSync(join(dir, "omo-mods", "anthropic", "usage.sqlite")).mode & 0o777).toBe(0o600);
	}, 30_000); // 2,005 synchronous durable writes: about 6 s on this disk, over the 5 s default.

	test("summarizes mixed cache writes, attempts, outcomes, and unknown first output", () => {
		const dir = agentDir();
		recordApiRequest(dir, {
			requestId: "one", provider: "anthropic", model: "a", startedAt: 10, durationMs: 100,
			firstOutputMs: 0, httpAttempts: 2, outcome: "success", inputTokens: 60, outputTokens: 20,
			cacheReadTokens: 30, cacheWriteTokens: 10, cacheWrite1hTokens: 5, costUSD: 0.2,
		});
		recordApiRequest(dir, {
			requestId: "two", provider: "anthropic", model: "a", startedAt: 11, durationMs: 300,
			firstOutputMs: null, httpAttempts: 3, outcome: "error", inputTokens: 40,
			cacheReadTokens: 10, cacheWriteTokens: 5, costUSD: 0.1,
		});
		recordApiRequest(dir, {
			requestId: "three", provider: "anthropic", model: "b", startedAt: 12, durationMs: 50,
			outcome: "aborted", httpAttempts: 1, inputTokens: 20,
		});
		const summary = readApiRequestSummary(dir, { provider: "anthropic", model: "a" });
		expect(summary).toMatchObject({
			requests: 2, successes: 1, errors: 1, aborted: 0, blocked: 0,
			inputTokens: 100, outputTokens: 20, cacheReadTokens: 40, cacheWriteTokens: 15,
			cacheWrite1hTokens: 5, httpAttempts: 5, averageDurationMs: 200,
			averageFirstOutputMs: 0, timedRequests: 1,
		});
		expect(summary.costUSD).toBeCloseTo(0.3);
		expect(summary.cacheReuseRatio).toBeCloseTo(40 / 155);
		expect(summary.cacheWriteRatio).toBeCloseTo(15 / 155);
		expect(readApiRequestSummary(dir).aborted).toBe(1);
	});

	test("handles concurrent independent appenders without losing records", async () => {
		const dir = agentDir();
		const workers = Array.from({ length: 4 }, (_, worker) => fork(
			new URL("./fixtures/anthropic-metrics-worker.ts", import.meta.url).pathname,
			[dir, String(worker)],
			{ stdio: ["ignore", "ignore", "inherit", "ipc"] },
		));
		try {
			const ready = workers.map((child) => new Promise<void>((resolve, reject) => {
				child.once("message", () => resolve());
				child.once("error", reject);
				child.once("exit", (code) => reject(new Error(`worker exited before readiness: ${code}`)));
			}));
			const exits = workers.map((child) => new Promise<void>((resolve, reject) => {
				child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`worker failed: ${code}`)));
				child.once("error", reject);
			}));
			await Promise.all(ready);
			for (const child of workers) child.send({ start: true });
			await Promise.all(exits);
		} finally {
			for (const child of workers) child.kill();
		}
		expect(readApiRequestSummary(dir).requests).toBe(200);
	}, 10_000);
});
