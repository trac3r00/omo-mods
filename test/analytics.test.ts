import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Analytics, cacheSavings, emptyPerf, hourKey, parseAssistant, type PerfAggregate, projectFromDir, summarizePerf, usageBlocks } from "../src/modules/usage/analytics.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const T0 = new Date(2026, 8, 23, 10, 0, 0).getTime();

function user(at: number): string {
	return JSON.stringify({ type: "message", timestamp: new Date(at).toISOString(), message: { role: "user", timestamp: at, content: "hi" } });
}

function assistant(at: number, extra: { output?: number; input?: number; cacheRead?: number; stop?: string; model?: string; costInput?: number; costCache?: number } = {}): string {
	const usage = {
		input: extra.input ?? 100,
		output: extra.output ?? 200,
		cacheRead: extra.cacheRead ?? 1_000,
		cacheWrite: 0,
		totalTokens: (extra.input ?? 100) + (extra.output ?? 200) + (extra.cacheRead ?? 1_000),
		cost: { input: extra.costInput ?? 0.0005, output: 0.005, cacheRead: extra.costCache ?? 0.0005, cacheWrite: 0, total: (extra.costInput ?? 0.0005) + 0.005 + (extra.costCache ?? 0.0005) },
	};
	return JSON.stringify({ type: "message", timestamp: new Date(at).toISOString(), message: { role: "assistant", provider: "anthropic-subscription", model: extra.model ?? "claude-opus", usage, stopReason: extra.stop ?? "stop", timestamp: at } });
}

describe("message parsing", () => {
	test("response time comes from the message being answered; errors and missing gaps are not timed", () => {
		const timed = parseAssistant(JSON.parse(assistant(T0 + 4_000, { output: 400 })), T0);
		expect(timed?.perf).toMatchObject({ requests: 1, timedRequests: 1, timedMs: 4_000, timedOutput: 400 });
		expect(parseAssistant(JSON.parse(assistant(T0 + 4_000, { stop: "error", output: 0 })), T0)?.perf).toMatchObject({ errors: 1, timedRequests: 0 });
		expect(parseAssistant(JSON.parse(assistant(T0)), undefined)?.perf.timedRequests).toBe(0);
		expect(parseAssistant(JSON.parse(user(T0)), undefined)).toBeUndefined();
	});

	test("session directory names map back to project paths", () => {
		expect(projectFromDir("--Users-me-Developer-app--")).toBe("/Users/me/Developer/app");
	});
});

describe("Analytics scan", () => {
	test("an empty initial scan creates its state only once", () => {
		const root = mkdtempSync(join(tmpdir(), "omo-mods-analytics-"));
		dirs.push(root);
		const state = join(root, "analytics.json");
		const analytics = new Analytics(join(root, "sessions"), state);

		expect(analytics.scan(T0)).toBe(0);
		const inode = statSync(state).ino;
		expect(analytics.scan(T0)).toBe(0);
		expect(statSync(state).ino).toBe(inode);
	});

	test("an unchanged scan keeps the persisted state file intact", () => {
		const root = mkdtempSync(join(tmpdir(), "omo-mods-analytics-"));
		dirs.push(root);
		const sessions = join(root, "sessions");
		mkdirSync(sessions);
		writeFileSync(join(sessions, "s1.jsonl"), `${user(T0)}\n${assistant(T0 + 2_000)}\n`);
		const state = join(root, "analytics.json");
		const analytics = new Analytics(sessions, state);
		expect(analytics.scan(T0 + 60_000)).toBe(1);
		const inode = statSync(state).ino;

		expect(analytics.scan(T0 + 60_000)).toBe(0);
		expect(statSync(state).ino).toBe(inode);
		expect(analytics.data().sessions.s1?.perf.requests).toBe(1);
	});

	test("an unchanged session still persists retention pruning", () => {
		const root = mkdtempSync(join(tmpdir(), "omo-mods-analytics-"));
		dirs.push(root);
		const sessions = join(root, "sessions");
		mkdirSync(sessions);
		writeFileSync(join(sessions, "s1.jsonl"), `${user(T0)}\n${assistant(T0 + 2_000)}\n`);
		const state = join(root, "analytics.json");
		const analytics = new Analytics(sessions, state);
		expect(analytics.scan(T0 + 60_000)).toBe(1);
		const inode = statSync(state).ino;

		expect(analytics.scan(T0 + 15 * 86_400_000)).toBe(0);
		expect(analytics.data().hourly[hourKey(T0)]).toBeUndefined();
		expect(statSync(state).ino).not.toBe(inode);
		expect(new Analytics(sessions, state).data().hourly[hourKey(T0)]).toBeUndefined();
	});

	test("scans incrementally, de-duplicates forked copies, and groups by hour, project, model and session", () => {
		const root = mkdtempSync(join(tmpdir(), "omo-mods-analytics-"));
		dirs.push(root);
		const sessions = join(root, "sessions");
		const projectDir = join(sessions, "--Users-me-app--");
		mkdirSync(projectDir, { recursive: true });
		const file = join(projectDir, "2026-09-23T10-00-00-000Z_s1.jsonl");
		writeFileSync(file, [JSON.stringify({ type: "session", cwd: "/Users/me/app" }), user(T0), assistant(T0 + 2_000), ""].join("\n"));
		const analytics = new Analytics(sessions, join(root, "analytics.json"));
		expect(analytics.scan(T0 + 60_000)).toBe(1);

		appendFileSync(file, [user(T0 + 10_000), assistant(T0 + 16_000, { stop: "error", output: 0 }), ""].join("\n"));
		writeFileSync(join(projectDir, "2026-09-23T10-00-00-000Z_s1-fork.jsonl"), [user(T0), assistant(T0 + 2_000), ""].join("\n"));
		expect(analytics.scan(T0 + 60_000)).toBe(1);

		const reloaded = new Analytics(sessions, join(root, "analytics.json"));
		expect(reloaded.scan(T0 + 60_000)).toBe(0);
		const data = reloaded.data();
		const hour = data.hourly[hourKey(T0)]?.["anthropic-subscription"];
		expect(hour).toMatchObject({ requests: 2, errors: 1, timedRequests: 1, timedMs: 2_000 });
		expect(Object.keys(data.projects)).toEqual(["/Users/me/app"]);
		expect(data.sessions.s1?.perf.requests).toBe(2);
	});
});

describe("summaries", () => {
	test("rates, speed and provenance labels; time to first token is never invented", () => {
		const perf = { ...emptyPerf(), requests: 4, errors: 1, aborted: 1, output: 1_000, input: 500, cacheRead: 1_500, cost: 1, timedRequests: 2, timedMs: 10_000, timedOutput: 1_000 };
		const summary = summarizePerf(perf);
		expect(summary).toMatchObject({ requests: 4, errorRate: 0.25, abortRate: 0.25, responseMs: 5_000, tokensPerSecond: 100, cacheHit: 0.75 });
		expect(summary.provenance).toMatchObject({ tokens: "official", responseMs: "estimate", timeToFirstToken: "unavailable", cacheSavings: "unavailable" });
	});

	test("cache savings are priced from a model's own fresh input and skipped when that price is unknown", () => {
		const priced = { ...emptyPerf(), input: 20_000, inputCost: 0.1, cacheRead: 100_000, cacheReadCost: 0.05 };
		expect(cacheSavings({ m: priced })).toBeCloseTo(0.45, 6);
		expect(cacheSavings({ m: { ...priced, input: 50 } })).toBeUndefined();
	});

	test("five-hour blocks open at the first active hour and split after five hours", () => {
		const one = { ...emptyPerf(), requests: 1 };
		const hourly: Record<string, Record<string, PerfAggregate>> = {
			[hourKey(T0)]: { claude: one },
			[hourKey(T0 + 3 * 3_600_000)]: { claude: one },
			[hourKey(T0 + 6 * 3_600_000)]: { claude: one, codex: one },
		};
		const blocks = usageBlocks(hourly, T0 + 6.5 * 3_600_000, ["claude"]);
		expect(blocks).toHaveLength(2);
		expect(blocks[0]).toMatchObject({ start: T0 + 6 * 3_600_000, active: true });
		expect(blocks[1]?.perf.requests).toBe(2);
	});
});

describe("Analytics scan cost", () => {
	test("an unchanged scan does not rewrite analytics.json", () => {
		const root = mkdtempSync(join(tmpdir(), "omo-mods-analytics-"));
		dirs.push(root);
		mkdirSync(join(root, "sessions", "p"), { recursive: true });
		writeFileSync(join(root, "sessions", "p", "a_s1.jsonl"), `${user(T0)}\n${assistant(T0 + 1_000)}\n`);
		const state = join(root, "analytics.json");
		const analytics = new Analytics(join(root, "sessions"), state);
		expect(analytics.scan(T0)).toBe(1);
		const past = new Date(T0 - 1_000_000);
		utimesSync(state, past, past);
		const before = statSync(state).mtimeMs;
		expect(analytics.scan(T0)).toBe(0);
		expect(analytics.scan(T0)).toBe(0);
		expect(statSync(state).mtimeMs).toBe(before);
	});

	test("cold files drop dedup keys without changing aggregates", () => {
		const root = mkdtempSync(join(tmpdir(), "omo-mods-analytics-"));
		dirs.push(root);
		mkdirSync(join(root, "sessions", "p"), { recursive: true });
		const file = join(root, "sessions", "p", "a_s1.jsonl");
		writeFileSync(file, `${user(T0)}\n${assistant(T0 + 1_000)}\n`);
		const state = join(root, "analytics.json");
		const analytics = new Analytics(join(root, "sessions"), state);
		const now = T0 + 40 * 86_400_000;
		const cold = new Date(T0);
		utimesSync(file, cold, cold);
		analytics.scan(now);
		const before = JSON.stringify(analytics.data());
		analytics.scan(now);
		const doc = JSON.parse(readFileSync(state, "utf8")) as { files: Record<string, { keys: string[] }> };
		expect(doc.files["p/a_s1.jsonl"]?.keys).toEqual([]);
		expect(JSON.stringify(new Analytics(join(root, "sessions"), state).data())).toBe(before);
		appendFileSync(file, `${assistant(T0 + 2_000, { output: 300 })}\n`);
		expect(analytics.scan(now)).toBe(1);
	});
});
