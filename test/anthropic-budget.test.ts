import { afterEach, describe, expect, test } from "bun:test";
import { fork, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnthropicBudget, type AnthropicBudgetBaseline, type AnthropicBudgetRequest, type AnthropicUsageFingerprint } from "../src/modules/anthropic/budget.ts";

const dirs: string[] = [];
const children: ChildProcess[] = [];
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 9, 12);

afterEach(() => {
	for (const child of children.splice(0)) child.kill();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(limits: { dailyUsd?: number; monthlyUsd?: number }, baseline?: AnthropicBudgetBaseline): { root: string; budget: AnthropicBudget } {
	const root = mkdtempSync(join(tmpdir(), "anthropic-budget-"));
	dirs.push(root);
	return { root, budget: new AnthropicBudget({ agentDir: root, limits, ...(baseline ? { baseline } : {}) }) };
}

function request(requestId: string, timestamp = NOW, estimateUsd = 1): AnthropicBudgetRequest {
	return { requestId, timestamp, estimateUsd, provider: "anthropic-api", model: "claude-sonnet" };
}

function fingerprint(timestamp: number, totalTokens: number): AnthropicUsageFingerprint {
	return { timestamp, provider: "anthropic-api", model: "claude-sonnet", totalTokens, output: 10 };
}

function workerPath(): string {
	return new URL("./fixtures/anthropic-budget-worker.ts", import.meta.url).pathname;
}

function waitForMessage<T>(child: ChildProcess, predicate: (message: unknown) => message is T, description: string): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`${description} timed out`)), 10_000);
		const onMessage = (message: unknown) => {
			if (!predicate(message)) return;
			clearTimeout(timer);
			child.off("exit", onExit);
			resolve(message);
		};
		const onExit = (code: number | null) => {
			clearTimeout(timer);
			child.off("message", onMessage);
			reject(new Error(`${description}: worker exited with code ${code}`));
		};
		child.on("message", onMessage);
		child.once("exit", onExit);
	});
}

describe("AnthropicBudget", () => {
	test("admits exactly one concurrent process at the cap using readiness IPC", async () => {
		const { root, budget } = setup({ dailyUsd: 1 });
		budget.close();
		const workers = ["process-a", "process-b"].map((id) => {
			const child = fork(workerPath(), [root, id, "hold"], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
			children.push(child);
			return {
				child,
				ready: waitForMessage(child, (message): message is { ready: true } =>
					typeof message === "object" && message !== null && "ready" in message && message.ready === true, "worker readiness"),
				result: waitForMessage(child, (message): message is { admitted: boolean } =>
					typeof message === "object" && message !== null && "admitted" in message && typeof message.admitted === "boolean", "worker admission"),
			};
		});
		await Promise.all(workers.map(({ ready }) => ready));
		for (const { child } of workers) child.send({ start: true });
		const results = await Promise.all(workers.map(({ result }) => result));
		expect(results.filter(({ admitted }) => admitted)).toHaveLength(1);
	});

	test("settlement replaces estimate and applies local day and rolling-month boundaries", () => {
		const { budget } = setup({ dailyUsd: 2, monthlyUsd: 2 });
		const olderThanWindow = NOW - 30 * DAY;
		expect(budget.reserve(request("older", olderThanWindow, 1))).toMatchObject({ admitted: true });
		budget.releaseBeforeDispatch("older");
		expect(budget.reserve(request("today", NOW, 1.75))).toMatchObject({ admitted: true });
		budget.settle("today", 0.25, { timestamp: NOW, provider: "anthropic-api", model: "claude-sonnet", totalTokens: 42, output: 10 });
		expect(budget.settledEntries()).toMatchObject([{ requestId: "today", actualUsd: 0.25, fingerprint: { totalTokens: 42, output: 10 } }]);
		expect(budget.reserve(request("today-limit", NOW, 1.76))).toEqual({ admitted: false, reason: "daily-limit" });
		expect(budget.reserve(request("monthly-limit", NOW + DAY, 1.76))).toEqual({ admitted: false, reason: "monthly-limit" });
		expect(budget.reserve(request("outside-window", NOW + 30 * DAY, 2))).toMatchObject({ admitted: true });
		budget.close();
	});

	test("enforces a configured zero cap", () => {
		const { budget } = setup({ dailyUsd: 0 });
		expect(budget.reserve(request("zero", NOW, 0))).toMatchObject({ admitted: true });
		expect(budget.reserve(request("over-zero", NOW, 0.01))).toEqual({ admitted: false, reason: "daily-limit" });
		budget.close();
	});

	test("retains uncertain reservations, and releases only before dispatch", () => {
		const { budget } = setup({ dailyUsd: 1 });
		const old = NOW - 60 * DAY;
		expect(budget.reserve(request("uncertain", old))).toMatchObject({ admitted: true });
		expect(budget.reserve(request("blocked"))).toMatchObject({ admitted: false });
		expect(budget.reserve(request("still-blocked"))).toMatchObject({ admitted: false });
		budget.close();
		const beforeDispatch = setup({ dailyUsd: 1 });
		expect(beforeDispatch.budget.reserve(request("pre-dispatch"))).toMatchObject({ admitted: true });
		beforeDispatch.budget.releaseBeforeDispatch("pre-dispatch");
		expect(beforeDispatch.budget.reserve(request("after-release"))).toMatchObject({ admitted: true });
		beforeDispatch.budget.close();
	});

	test("subtracts only exact recorded fingerprints and keeps unmatched ledger spend", () => {
		const recorded = fingerprint(NOW, 42);
		const unmatched = fingerprint(NOW + 1, 43);
		const baseline: AnthropicBudgetBaseline = {
			days: [{ day: "2026-10-09", spendUsd: 1 }],
			recordedFingerprints: [recorded],
			watermark: "sessions-snapshot-1",
		};
		const { budget } = setup({ dailyUsd: 1.5 }, baseline);
		expect(budget.reserve(request("logged", NOW, 0.4))).toMatchObject({ admitted: true });
		budget.settle("logged", 0.4, recorded);
		expect(budget.reserve(request("not-logged", NOW + 1, 0.2))).toMatchObject({ admitted: true });
		budget.settle("not-logged", 0.2, unmatched);
		expect(budget.reserve(request("blocked-by-unmatched", NOW + 2, 0.41))).toEqual({ admitted: false, reason: "daily-limit" });
		budget.close();
	});

	test("has no default caps", () => {
		const uncapped = setup({});
		expect(uncapped.budget.reserve(request("uncapped", NOW, 1_000_000))).toMatchObject({ admitted: true });
		uncapped.budget.close();
	});
});
