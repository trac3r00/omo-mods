import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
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
		const root = mkdtempSync(join(tmpdir(), "omo-mods-ledger-"));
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

	test("counts model calls an Aside handoff served, under the responding model, incrementally", () => {
		const root = mkdtempSync(join(tmpdir(), "omo-mods-ledger-"));
		dirs.push(root);
		mkdirSync(join(root, "sessions"), { recursive: true });
		const handoffs = join(root, "aside");
		mkdirSync(handoffs, { recursive: true });
		const at = Date.now();
		const metric = (offset: number, fields: Record<string, unknown>) =>
			JSON.stringify({ type: "metric", at: at + offset, kind: "chat", model: "anthropic-subscription/claude-opus-5-5", ms: 10, outcome: "done", input: 2, output: 100, cacheRead: 20000, cacheWrite: 500, ...fields });
		const log = join(handoffs, "handoff-1.jsonl");
		writeFileSync(log, [JSON.stringify({ type: "line", at, role: "user", text: "hi" }), metric(0, { cost: 0.02 }), metric(1, { kind: "dream", outcome: "deferred", model: "none", input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })].join("\n") + "\n");

		const ledger = new Ledger(join(root, "sessions"), join(root, "ledger.json"), [handoffs]);
		expect(ledger.scan().newMessages).toBe(1);
		appendFileSync(log, `${metric(2, { output: 50 })}\n`);
		expect(ledger.scan().newMessages).toBe(1);

		const month = summarize(ledger.days(), at);
		expect(month.byModel).toEqual([{ bucket: "anthropic-subscription/claude-opus-5-5", month: { messages: 2, input: 4, output: 150, cacheRead: 40000, cacheWrite: 1000, total: 41154, cost: 0.02 } }]);
	});
});

describe("Ledger scan cost", () => {
	const DAY = 86_400_000;
	const usage = { input: 100, output: 50, cacheRead: 900, cacheWrite: 0, totalTokens: 1050, cost: { total: 0.01 } };

	function setup(): { root: string; file: string; ledgerPath: string; at: number } {
		const root = mkdtempSync(join(tmpdir(), "omo-mods-ledger-"));
		dirs.push(root);
		mkdirSync(join(root, "sessions", "proj"), { recursive: true });
		return { root, file: join(root, "sessions", "proj", "a.jsonl"), ledgerPath: join(root, "ledger.json"), at: Date.now() };
	}

	test("a scan with nothing new does not rewrite ledger.json", () => {
		const { root, file, ledgerPath, at } = setup();
		writeFileSync(file, `${assistantLine(at, usage)}\n`);
		const ledger = new Ledger(join(root, "sessions"), ledgerPath);
		expect(ledger.scan().newMessages).toBe(1);
		const past = new Date(at - 1_000_000);
		utimesSync(ledgerPath, past, past);
		const before = statSync(ledgerPath).mtimeMs;
		expect(ledger.scan().newMessages).toBe(0);
		expect(ledger.scan().newMessages).toBe(0);
		expect(statSync(ledgerPath).mtimeMs).toBe(before);
	});

	test("cold files lose their keys but keep totals; a file that grows again is recounted once", () => {
		const { root, file, ledgerPath, at } = setup();
		const old = at - 40 * DAY;
		writeFileSync(file, `${assistantLine(old, usage)}\n${assistantLine(old + 1, { ...usage, output: 60, totalTokens: 1060 })}\n`);
		utimesSync(file, new Date(old), new Date(old));
		const ledger = new Ledger(join(root, "sessions"), ledgerPath);
		ledger.scan(at);
		const before = summarize(ledger.days(), at).all;
		ledger.scan(at);
		const doc = JSON.parse(readFileSync(ledgerPath, "utf8")) as { files: Record<string, { keys: string[]; pruned?: boolean }> };
		expect(doc.files["proj/a.jsonl"]?.keys).toEqual([]);
		expect(doc.files["proj/a.jsonl"]?.pruned).toBe(true);
		expect(summarize(ledger.days(), at).all).toEqual(before);
		expect(summarize(new Ledger(join(root, "sessions"), ledgerPath).days(), at).all).toEqual(before);

		appendFileSync(file, `${assistantLine(at, { ...usage, output: 70, totalTokens: 1070 })}\n`);
		const grown = new Ledger(join(root, "sessions"), ledgerPath);
		expect(grown.scan(at).newMessages).toBe(3);
		const all = summarize(grown.days(), at).all;
		expect(all.messages).toBe(3);
		expect(all.total).toBe(before.total + 1070);
	});
});
