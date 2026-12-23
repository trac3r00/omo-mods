import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Analytics, dayKey, emptyPerf, hourKey, summarizePerf, usageBlocks } from "../src/modules/usage/analytics.ts";
import { Ledger, cacheHitRate, summarize } from "../src/modules/usage/ledger.ts";
import { UsageStore } from "../src/modules/usage/store.ts";
import { UsageEngine } from "../src/modules/usage/engine.ts";
import { buildDashboard } from "../src/modules/usage/view.ts";
import { renderDashboard } from "../src/modules/usage/render.ts";
import { StatusCache } from "../src/modules/usage/providers/status.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";
import { PoolAdapter } from "../src/modules/usage/pool.ts";
import { publicSnapshot } from "../src/modules/usage/insights.ts";
import { expectMode } from "./platform.ts";

const NOW = new Date(2026, 9, 25, 10).getTime();
let dir = "";
let priorHome: string | undefined;
let priorBrand: string | undefined;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "usage-storage-"));
	priorHome = process.env.HOME;
	priorBrand = process.env.SENPI_BRAND;
	process.env.HOME = dir;
	process.env.SENPI_BRAND = '{"displayVersion":"fixture-5.1.45"}';
});
afterEach(() => {
	if (priorHome === undefined) delete process.env.HOME; else process.env.HOME = priorHome;
	if (priorBrand === undefined) delete process.env.SENPI_BRAND; else process.env.SENPI_BRAND = priorBrand;
	rmSync(dir, { recursive: true, force: true });
});
function account(provider: string, name = "default", extra: Partial<AccountUsage> = {}): AccountUsage {
	return { provider, account: name, label: name, source: "api", windows: [], subLimits: [], models: [], tier: "included", fetchedAt: NOW, ...extra };
}
function assistant(at: number, output = 50, stopReason = "stop"): string {
	return JSON.stringify({ type: "message", message: { role: "assistant", provider: "anthropic-subscription", model: "fixture-model", timestamp: at, stopReason,
		usage: { input: 100, output, cacheRead: 900, cacheWrite: 0, totalTokens: 1000 + output, cost: { total: 0.01 } } } });
}

test("Claude grants throttle per account across engines, retain failures and reach public snapshots", async () => {
	const store = new UsageStore(dir);
	let now = NOW;
	let fail = false;
	let expired = false;
	const grantsCalls: string[] = [];
	const pool = PoolAdapter.from({
		modelRuntime: {
			loadCredentialPool: async () => ({}),
			getAuth: async () => ({}),
			credentials: { read: async () => ({ accounts: [
				{ name: "a", store: "claude-cli", dirId: "0123456789abcdef0123456789abcdef" },
				{ name: "b", access: "b" },
			] }) },
		},
		authStorage: { modify: async () => undefined },
	}, async () => {
		if (expired) throw new Error("Claude login token expired; OmO refreshes it on its next request");
		return "a";
	});
	if ("unavailable" in pool) throw new Error(pool.unavailable);
	const request = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
		const headers = new Headers(init?.headers);
		expect(["Bearer a", "Bearer b"]).toContain(headers.get("authorization") ?? "");
		if (!String(input).includes("cedar_ember=1")) {
			expect(headers.get("user-agent")).toBe("claude-code/2.1.280");
			return Response.json({ five_hour: { utilization: 20 } });
		}
		expect(new URL(String(input)).searchParams.get("skip_spend")).toBe("1");
		expect(headers.get("user-agent")).toBe("claude-cli/2.1.280 (external, cli)");
		expect(headers.get("anthropic-beta")).toBe("oauth-2025-04-20");
		expect(headers.get("accept")).toBe("application/json");
		grantsCalls.push(headers.get("authorization") ?? "");
		return fail ? new Response("", { status: 429 }) : Response.json({ cedar_ember: { grants: [
			{ id: "ready", label: "Free reset", resets_left: 2, resets_total: 2, usable_now: true, clears: ["seven_day"] },
			{ id: "paused", resets_left: 1, resets_total: 1, usable_now: true, paused: true },
		] } });
	}, { preconnect: globalThis.fetch.preconnect }));
	try {
		const refresh = () => new UsageEngine(store, pool, () => now).refresh({ providers: ["anthropic-subscription"], includeApi: false });
		await refresh();
		now += 3_599_999;
		await refresh();
		expect(grantsCalls.sort()).toEqual(["Bearer a", "Bearer b"]);
		now++;
		fail = true;
		const snapshot = await refresh();
		expect(grantsCalls).toHaveLength(4);
		expect(snapshot.accounts.map(a => [a.resetCredits, a.resetCreditsApplicable])).toEqual([[3, 2], [3, 2]]);
		await refresh();
		expect(grantsCalls).toHaveLength(4);
		const published = publicSnapshot({ accounts: snapshot.accounts, config: store.config(), spend: { today: 0, month: 0, byProvider: {} }, now });
		expect(published.accounts[0]).toMatchObject({ resetCredits: 3, resetCreditsApplicable: 2, resetGrants: [{ id: "ready", left: 2 }, { id: "paused", usableNow: false }] });
		expired = true;
		const retained = (await refresh()).accounts.find(account => account.account === "a");
		expect(retained).toMatchObject({
			windows: [{ kind: "5h", usedPercent: 20 }],
			resetCredits: 3,
			refreshError: "Claude login token expired; OmO refreshes it on its next request",
		});
		expect(retained?.error).toBeUndefined();
	} finally { request.mockRestore(); }
});

test("logout replaces only covered providers and persists machine-readable history and event tails", () => {
	const store = new UsageStore(dir);
	store.mergeAccounts([account("gone"), account("keep"), account("other")], NOW);
	store.mergeAccounts([account("keep")], NOW + 1, new Set(["gone", "keep"]));
	const reloaded = new UsageStore(dir);
	expect(reloaded.snapshot().accounts.map((row) => row.provider).sort()).toEqual(["keep", "other"]);
	const reading = account("p", "a", { windows: [{ id: "rolling", label: "5h", kind: "5h", usedPercent: 1.234 }], credits: { kind: "api-balance", enabled: true, usable: true, balance: 12.5 } });
	store.appendHistory([reading, { ...reading, account: "failed", error: "offline" }]);
	expect(reloaded.history(NOW)).toEqual([{ t: NOW, p: "p", a: "a", tier: "included", w: [["rolling", "5h", 1.2]], bal: 12.5 }]);
	for (let at = 0; at < 5; at++) store.appendEvent({ at, kind: "switch", to: String(at), reason: "fixture" });
	appendFileSync(store.path("events.jsonl"), "not-json\n");
	expect(reloaded.events(3).map((event) => event.at)).toEqual([3, 4]);
	expect(reloaded.events(0)).toEqual([]);
	expectMode(store.path("history.jsonl"), 0o600);
});

test("Ledger and Analytics resume partial lines, deduplicate forks and reload durable totals", () => {
	const sessions = join(dir, "sessions");
	mkdirSync(sessions);
	const first = assistant(NOW + 2000);
	const second = assistant(NOW + 4000, 100, "error");
	const user = JSON.stringify({ type: "message", message: { role: "user", timestamp: NOW } });
	const path = join(sessions, "a_s1.jsonl");
	writeFileSync(path, `${JSON.stringify({ type: "session", cwd: "/fixture/project" })}\n${user}\n${first}\n${second.slice(0, 30)}`);
	writeFileSync(join(sessions, "fork.jsonl"), `${first}\n`);
	const ledgerPath = join(dir, "ledger.json");
	const analyticsPath = join(dir, "analytics.json");
	const ledger = new Ledger(sessions, ledgerPath);
	const analytics = new Analytics(sessions, analyticsPath);
	expect(ledger.scan(NOW).newMessages).toBe(1);
	expect(analytics.scan(NOW)).toBe(1);
	appendFileSync(path, `${second.slice(30)}\n`);
	const resumedLedger = new Ledger(sessions, ledgerPath);
	const resumedAnalytics = new Analytics(sessions, analyticsPath);
	expect(resumedLedger.scan(NOW).newMessages).toBe(1);
	expect(resumedAnalytics.scan(NOW)).toBe(1);
	expect(summarize(resumedLedger.days(), NOW).today).toMatchObject({ messages: 2, total: 2150, output: 150, cost: 0.02 });
	expect(cacheHitRate(summarize(resumedLedger.days(), NOW).today)).toBe(0.9);
	expect(resumedAnalytics.data().sessions.s1?.perf).toMatchObject({ requests: 2, errors: 1, timedRequests: 1, timedMs: 2000 });
	expect(resumedAnalytics.data().projects["/fixture/project"]?.[dayKey(NOW)]?.requests).toBe(2);
	expect(resumedLedger.scan(NOW).newMessages).toBe(0);
	expect(resumedAnalytics.scan(NOW + 15 * 86_400_000)).toBe(0);
	expect(new Analytics(sessions, analyticsPath).data().hourly[hourKey(NOW)]).toBeUndefined();
});

test("Aside metrics count under the responding model without counting deferred work", () => {
	const sessions = join(dir, "sessions");
	const aside = join(dir, "aside");
	mkdirSync(sessions);
	mkdirSync(aside);
	const path = join(aside, "handoff.jsonl");
	const metric = { type: "metric", at: NOW, model: "anthropic-subscription/fixture-model", input: 2, output: 100, cacheRead: 20000, cacheWrite: 500, cost: 0.02 };
	writeFileSync(path, `${JSON.stringify(metric)}\n${JSON.stringify({ ...metric, at: NOW + 1, model: "none", input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })}\n`);
	const ledger = new Ledger(sessions, join(dir, "ledger.json"), [aside]);
	expect(ledger.scan(NOW).newMessages).toBe(1);
	expect(summarize(ledger.days(), NOW).byModel).toEqual([{ bucket: metric.model, month: { messages: 1, input: 2, output: 100, cacheRead: 20000, cacheWrite: 500, total: 20602, cost: 0.02 } }]);
});

test("performance summaries and five-hour blocks use measured quantities only", () => {
	const perf = { ...emptyPerf(), requests: 4, errors: 1, aborted: 1, input: 500, cacheRead: 1500, timedRequests: 2, timedMs: 10000, timedOutput: 1000 };
	expect(summarizePerf(perf)).toMatchObject({ errorRate: 0.25, abortRate: 0.25, responseMs: 5000, tokensPerSecond: 100, cacheHit: 0.75, provenance: { timeToFirstToken: "unavailable", cacheSavings: "unavailable" } });
	const priced = { ...emptyPerf(), input: 20000, inputCost: 0.1, cacheRead: 100000, cacheReadCost: 0.05 };
	expect(summarizePerf(priced, { model: priced }).cacheSavings).toBeCloseTo(0.45);
	const one = { ...emptyPerf(), requests: 1 };
	const blocks = usageBlocks({ [hourKey(NOW)]: { p: one }, [hourKey(NOW + 3 * 3_600_000)]: { p: one }, [hourKey(NOW + 6 * 3_600_000)]: { p: one } }, NOW + 6.5 * 3_600_000);
	expect(blocks.map((block) => [block.active, block.perf.requests, block.end - block.start])).toEqual([[true, 1, 18_000_000], [false, 2, 18_000_000]]);
});

test("dashboard groups shared API spend without inventing balances and keeps per-key Console budgets", () => {
	const store = new UsageStore(dir);
	store.saveConfig({ spendCap: { monthlyUsd: 200 } });
	store.mergeAccounts([
		account("anthropic"),
		account("anthropic", "login-2", { console: { available: 200, cap: 200, spent: 0, percentUsed: 0, currency: "USD", fetchedAt: NOW, source: "anthropic-console" } }),
	], NOW);
	const analytics = { hourly: {}, projects: {}, sessions: {}, models: { [dayKey(NOW)]: { "anthropic/fixture-model": { ...emptyPerf(), cost: 3.9, requests: 1 } } } };
	const state = buildDashboard({ store, analytics, ledgerDays: {}, steeringAvailable: true, now: NOW });
	expect(state.apiGroups?.map((group) => [group.provider, group.accounts.map((row) => row.account)])).toEqual([["anthropic", ["default", "login-2"]]]);
	for (const row of state.api) {
		expect(row.localSpend).toEqual({ today: 3.9, month: 3.9, monthlyCap: 200, shared: true });
		expect(row.credits).toBeUndefined();
	}
	expect(state.api[0]?.console).toBeUndefined();
	expect(state.api[1]?.console?.available).toBe(200);
	expect(state.version.current).toBe("fixture-5.1.45");
	const text = renderDashboard(state, 180, { fg: (_color, value) => value, bold: (value) => value }).join("\n");
	expect(text).toContain("login-2");
	expect(text).toContain("$200");
	expect(text).toContain("fixture-5.1.45");
});

test("usage dashboard preserves five-hour numbers alongside weekly budgets and session identity", () => {
	const store = new UsageStore(dir);
	store.mergeAccounts(["a", "b"].map((name, index) => account("anthropic-subscription", name, {
		source: "subscription", plan: index ? "max 20x" : "max 5x",
		windows: [{ id: "week", label: "Weekly", kind: "weekly", usedPercent: index ? 20 : 100, resetsAt: NOW + 86400000 }, { id: "session", label: "5h", kind: "5h", usedPercent: index ? 23.4 : 45.6, resetsAt: NOW + 3600000 }],
	})), NOW);
	const state = buildDashboard({ store, ledgerDays: {}, steeringAvailable: true, now: NOW, identity: { "anthropic-subscription": { pin: "a", lastUsed: "b" } } });
	const provider = state.providers[0];
	if (!provider) throw new Error("Missing fixture provider");
	expect(provider).toMatchObject({ pin: "a", lastUsed: "b" });
	expect(provider.accounts.filter((row) => row.active).map((row) => row.account)).toEqual(["b"]);
	const dashboard = renderDashboard(state, 180, { fg: (_color, value) => value, bold: (value) => value }).join("\n");
	expect(dashboard).toMatch(/5h[^\n]+46%/);
	expect(dashboard).toMatch(/5h[^\n]+23%/);
});

test("Cursor legacy Auto scopes are filtered and stale gateway balances remain numeric", () => {
	const store = new UsageStore(dir);
	store.mergeAccounts([
		account("cursor", "default", { source: "subscription", subLimits: [{ id: "auto", label: "auto", kind: "other", usedPercent: 20 }, { id: "api", label: "api", kind: "other", usedPercent: 30 }] }),
		account("openrouter", "default", { credits: { kind: "api-balance", enabled: true, usable: true, balance: 29.02 }, refreshError: "offline" }),
	], NOW);
	const state = buildDashboard({ store, ledgerDays: {}, steeringAvailable: true, now: NOW });
	expect(state.providers[0]?.accounts[0]?.subLimits.map((window) => window.id)).toEqual(["api"]);
	expect(state.api[0]).toMatchObject({ credits: { balance: 29.02 }, refreshError: "offline" });
});

test("poll leases honor live holders but newer builds take over and persist ownership", () => {
	const store = new UsageStore(dir);
	const engine = new UsageEngine(store, undefined, () => NOW);
	const held = { pid: process.ppid, until: NOW + 60000, mode: "tui", version: "0.8.1", root: dir, build: 9 };
	writeFileSync(store.path("poll-lease.json"), JSON.stringify(held));
	expect(engine.holdPollLease(60000, { mode: "tui", version: "0.8.1", build: 5 })).toBe(false);
	expect(engine.holdPollLease(60000, { mode: "tui", version: "0.8.1", build: 10 })).toBe(true);
	expect(JSON.parse(readFileSync(store.path("poll-lease.json"), "utf8"))).toMatchObject({ pid: process.pid, build: 10, until: NOW + 60000 });
});

test("status cache uses an injected clock, retains provider failures and reloads successful values", async () => {
	const path = join(dir, "status.json");
	const cache = new StatusCache(path);
	let calls = 0;
	const fetcher = async (url: string) => {
		calls++;
		return url.includes("openai") ? new Response("", { status: 503 }) : Response.json({ status: { indicator: "none" }, incidents: [] });
	};
	const first = await cache.refresh(["claude", "openai"], NOW, 60000, fetcher);
	expect(first.claude?.indicator).toBe("none");
	expect(first.openai?.error).toBeDefined();
	await cache.refresh(["claude"], NOW + 59999, 60000, fetcher);
	expect(calls).toBe(2);
	await cache.refresh(["claude"], NOW + 60000, 60000, fetcher);
	expect(calls).toBe(3);
	expect(new StatusCache(path).get("claude")?.fetchedAt).toBe(NOW + 60000);
});

test("UsageStore prunes stale dead-pid session identities and stops history scans at sinceMs", () => {
	const store = new UsageStore(dir);
	const deadFile = join(store.dir, "session-dead.json");
	const liveFile = join(store.dir, "session-live.json");
	writeFileSync(deadFile, JSON.stringify({ pid: 999999, providers: {} }));
	writeFileSync(liveFile, JSON.stringify({ pid: process.pid, providers: {} }));
	expect(store.pruneSessionIdentities({ now: Date.now() + 2 * 3_600_000, alive: (pid) => pid === process.pid })).toBe(1);
	expect(() => readFileSync(deadFile)).toThrow();
	expect(JSON.parse(readFileSync(liveFile, "utf8")).pid).toBe(process.pid);

	// Multi-chunk history: early-stop backward scan returns exact recent rows.
	const lines: string[] = [];
	for (let i = 0; i < 1200; i++) {
		lines.push(JSON.stringify({ t: NOW - (1200 - i) * 60_000, p: "codex", a: "a", tier: "ok", w: [["5h", "primary", i % 100]] }));
	}
	writeFileSync(store.path("history.jsonl"), `${lines.join("\n")}\n`);
	const recent = store.history(NOW - 10 * 60_000);
	expect(recent).toHaveLength(10);
	expect(recent[0]?.t).toBe(NOW - 10 * 60_000);
	expect(recent.at(-1)?.t).toBe(NOW - 60_000);
});

test("Analytics counts the replies after a record larger than one read", () => {
	const sessions = join(dir, "sessions");
	mkdirSync(sessions);
	const huge = JSON.stringify({ type: "message", message: { role: "user", timestamp: NOW, content: "x".repeat(9 * 1024 * 1024) } });
	writeFileSync(join(sessions, "a_big.jsonl"), `${huge}\n${assistant(NOW + 2000)}\n`);
	const analytics = new Analytics(sessions, join(dir, "analytics.json"));
	const added = analytics.scan(NOW) + analytics.scan(NOW);
	expect({ added, caughtUp: analytics.caughtUp }).toEqual({ added: 1, caughtUp: true });
});

test("a refresh joins a running one only when that one reads everything it asked for", async () => {
	const reads: string[] = [];
	const release = Promise.withResolvers<void>();
	const pool = { slots: async (provider: string) => { reads.push(provider); await release.promise; return []; } } as unknown as PoolAdapter;
	const engine = new UsageEngine(new UsageStore(dir), pool, () => NOW);
	const codex = engine.refresh({ providers: ["chatgpt-subscription"], includeApi: false });
	const both = engine.refresh({ providers: ["chatgpt-subscription", "anthropic-subscription"], includeApi: false });
	const claude = engine.refresh({ providers: ["anthropic-subscription"], includeApi: false });
	expect(both).not.toBe(codex);
	expect(claude).toBe(both);
	release.resolve();
	await Promise.all([codex, both]);
	expect(reads).toEqual(["chatgpt-subscription", "chatgpt-subscription", "anthropic-subscription"]);
});
