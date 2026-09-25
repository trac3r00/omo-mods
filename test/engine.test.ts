import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UsageEngine } from "../src/modules/usage/engine.ts";
import type { PoolAdapter } from "../src/modules/usage/pool.ts";
import { UsageStore } from "../src/modules/usage/store.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";

const dirs: string[] = [];
const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const good: AccountUsage = {
	provider: "chatgpt-subscription",
	account: "login-3",
	label: "login-3",
	source: "subscription",
	windows: [{ id: "primary", label: "Weekly", kind: "weekly", usedPercent: 9, resetsAt: 9_000_000 }],
	subLimits: [],
	models: [],
	tier: "included",
	fetchedAt: 1_000,
};

describe("full poll schedule", () => {
	test("a single-provider refresh does not postpone polling the other accounts, and a failing account does not force a poll every tick", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-ext-engine-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		store.mergeAccounts([good], 1_000);
		store.mergeAccounts([{ ...good, provider: "anthropic-subscription", account: "default", label: "default", fetchedAt: 300_000 }], 300_000);
		let clock = 305_000;
		const pool = {
			slots: async () => [{ provider: "chatgpt-subscription", lane: "stored", name: "login-3" }],
			token: async () => "token",
		} as unknown as PoolAdapter;
		globalThis.fetch = (async () => new Response("slow down", { status: 429 })) as unknown as typeof fetch;
		const engine = new UsageEngine(store, pool, () => clock);
		expect(engine.fullRefreshDue(300_000)).toBe(true);

		clock = 400_000;
		await engine.refresh();
		expect(store.snapshot().accounts.find((a) => a.account === "login-3")?.fetchedAt).toBe(1_000);
		expect(engine.fullRefreshDue(300_000, 500_000)).toBe(false);
		expect(engine.fullRefreshDue(300_000, 700_000)).toBe(true);
	});
});

describe("refresh failures", () => {
	test("a failed refresh keeps the last good reading, marks it, and teaches the burn estimator nothing", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-ext-engine-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		store.mergeAccounts([good], 1_000);
		const pool = {
			slots: async () => [{ provider: "chatgpt-subscription", lane: "stored", name: "login-3" }],
			token: async () => "token",
		} as unknown as PoolAdapter;
		globalThis.fetch = (async () => new Response("slow down", { status: 429 })) as unknown as typeof fetch;
		const engine = new UsageEngine(store, pool, () => 2_000);
		const snapshot = await engine.refresh({ providers: ["chatgpt-subscription"], includeApi: false });
		const kept = snapshot.accounts.find((a) => a.account === "login-3");
		expect(kept).toMatchObject({ tier: "included", fetchedAt: 1_000, refreshError: "usage endpoint returned HTTP 429" });
		expect(kept?.windows[0]?.usedPercent).toBe(9);
		expect(store.burn().perRun).toEqual({});
		expect(store.history(0)).toEqual([]);
	});

	test("with no earlier reading the account is reported unknown with the error", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-ext-engine-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		const pool = {
			slots: async () => [{ provider: "chatgpt-subscription", lane: "stored", name: "new" }],
			token: async () => "token",
		} as unknown as PoolAdapter;
		globalThis.fetch = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
		const snapshot = await new UsageEngine(store, pool, () => 2_000).refresh({ providers: ["chatgpt-subscription"], includeApi: false });
		expect(snapshot.accounts[0]).toMatchObject({ tier: "unknown", error: "usage endpoint returned HTTP 500" });
	});
});
