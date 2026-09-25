import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cacheHitRate, Ledger, summarize } from "../src/modules/usage/ledger.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function assistantLine(at: number, usage: Record<string, unknown>, model = "gpt-6-astra"): string {
	return JSON.stringify({
		type: "message",
		id: "x",
		timestamp: new Date(at).toISOString(),
		message: { role: "assistant", provider: "chatgpt-subscription", model, usage, timestamp: at, content: [] },
	});
}

describe("Ledger", () => {
	test("scans incrementally, ignores partial lines, and de-duplicates forked copies", () => {
		const root = mkdtempSync(join(tmpdir(), "omo-ext-ledger-"));
		dirs.push(root);
		const sessions = join(root, "sessions", "proj");
		mkdirSync(sessions, { recursive: true });
		const at = Date.now();
		const usage = { input: 100, output: 50, cacheRead: 900, cacheWrite: 0, totalTokens: 1050, cost: { total: 0.01 } };
		const first = assistantLine(at, usage);
		writeFileSync(join(sessions, "a.jsonl"), `${JSON.stringify({ type: "session" })}\n${first}\n${first.slice(0, 20)}`);
		writeFileSync(join(sessions, "fork.jsonl"), `${first}\n`);

		const ledger = new Ledger(join(root, "sessions"), join(root, "ledger.json"));
		expect(ledger.scan().newMessages).toBe(1);

		appendFileSync(join(sessions, "a.jsonl"), `${first.slice(20)}\n${assistantLine(at + 1, { ...usage, totalTokens: 2000, output: 950 })}\n`);
		expect(new Ledger(join(root, "sessions"), join(root, "ledger.json")).scan().newMessages).toBe(1);

		const summary = summarize(ledger.days(), at);
		expect(summary.today.messages).toBe(1);
		const reloaded = new Ledger(join(root, "sessions"), join(root, "ledger.json"));
		const total = summarize(reloaded.days(), at).today;
		expect(total.messages).toBe(2);
		expect(total.total).toBe(3050);
		expect(cacheHitRate(total)).toBeCloseTo(1800 / 2000, 5);
	});
});
