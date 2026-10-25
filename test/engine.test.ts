import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UsageEngine } from "../src/modules/usage/engine.ts";
import { PoolAdapter } from "../src/modules/usage/pool.ts";
import { API_CREDIT_READERS } from "../src/modules/usage/providers/api-credits.ts";
import { OpenGatewayBalanceError } from "../src/modules/usage/providers/opengateway.ts";
import { UsageStore } from "../src/modules/usage/store.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";
import { buildDashboard } from "../src/modules/usage/view.ts";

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
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-engine-"));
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
	test("Go quota remains visible when the default key expired but another slot works", async () => {
		// Given two native Go slots, with only the second key still valid.
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-go-engine-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		const pool = PoolAdapter.from({
			modelRuntime: {
				loadCredentialPool: async () => ({
					rotation: { listRotationSlots: async () => [
						{ name: "default", lane: "stored" },
						{ name: "login-2", lane: "stored" },
					] },
				}),
				getAuth: async (_provider: string, options?: { slotName?: string }) => ({
					auth: { apiKey: options?.slotName === "login-2" ? "valid-key" : "expired-key" },
				}),
				credentials: { read: async () => undefined },
			},
			authStorage: { modify: async () => undefined },
			getApiKeyForProvider: async (provider) => provider === "opencode-go" ? "expired-key" : undefined,
		});
		if ("unavailable" in pool) throw new Error(pool.unavailable);
		const request = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
			expect(String(input)).toBe("https://opencode.ai/zen/go/v1/usage");
			return new Headers(init?.headers).get("Authorization") === "Bearer valid-key"
				? Response.json({ usage: { rolling: { percent: 0 }, weekly: { percent: 25 }, monthly: { percent: 40 } } })
				: Response.json({ error: { code: "api_key_expired" } }, { status: 401 });
		}, { preconnect: realFetch.preconnect }));
		try {
			// When the API-inclusive poll reads quota and builds the dashboard.
			await new UsageEngine(store, pool, () => 2_000).refresh({ providers: [] });
			const dashboard = buildDashboard({ store, ledgerDays: {}, steeringAvailable: true, now: 2_000 });

			// Then the failed slot does not hide the valid subscription's windows.
			const go = dashboard.providers.find((provider) => provider.id === "opencode-go");
			expect(go?.accounts.find((account) => account.account === "default")).toMatchObject({ tier: "unknown", error: "credits endpoint returned HTTP 401" });
			expect(go?.accounts.find((account) => account.account === "login-2")).toMatchObject({
				source: "subscription", tier: "included",
				windows: [{ id: "rolling", usedPercent: 0 }, { id: "weekly", usedPercent: 25 }, { id: "monthly", usedPercent: 40 }],
			});
			expect(dashboard.api.some((account) => account.provider === "opencode-go")).toBe(false);
		} finally {
			request.mockRestore();
		}
	});

	test("multiple Anthropic API keys become separate shared-spend rows", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-anthropic-api-engine-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		const pool = {
			slots: async () => [],
			token: async () => undefined,
			oauthToken: async () => undefined,
			apiAccounts: async (provider: string) => provider === "anthropic"
				? [
					{ name: "default", label: "default", key: "key-a" },
					{ name: "login-2", label: "login-2", key: "key-b" },
				]
				: [],
		} as unknown as PoolAdapter;
		const snapshot = await new UsageEngine(store, pool, () => 2_000).refresh({ providers: [] });
		const rows = snapshot.accounts.filter((account) => account.provider === "anthropic");
		expect(rows.map((account) => account.label)).toEqual(["Anthropic API · default", "Anthropic API · login-2"]);
		expect(rows.every((account) => account.error?.includes("Admin API key"))).toBe(true);
	});

	test("a plan-less API reading keeps the last known account level", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-cursor-plan-engine-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		store.mergeAccounts([{
			provider: "cursor", account: "default", label: "Cursor", source: "subscription", plan: "Ultra",
			windows: [], subLimits: [], models: [], tier: "included", fetchedAt: 1_000,
		}], 1_000);
		const pool = {
			slots: async () => [],
			token: async () => undefined,
			oauthToken: async () => "cursor-token",
			apiAccounts: async () => [],
		} as unknown as PoolAdapter;
		const reader = API_CREDIT_READERS.find((item) => item.provider === "cursor");
		if (!reader) throw new Error("missing Cursor reader");
		const read = spyOn(reader, "read").mockResolvedValue({ windows: [], subLimits: [], models: [], tier: "included" });
		try {
			const snapshot = await new UsageEngine(store, pool, () => 2_000).refresh({ providers: [] });
			expect(snapshot.accounts.find((account) => account.provider === "cursor")?.plan).toBe("Ultra");
		} finally {
			read.mockRestore();
		}
	});

	test("OpenGateway login keeps its display label and drops a stale balance", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-opengateway-label-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		store.mergeAccounts([{
			provider: "opengateway", account: "default", label: "default", source: "api",
			windows: [], subLimits: [], models: [], tier: "included", fetchedAt: 1_000,
			credits: { kind: "api-balance", enabled: true, usable: true, balance: 29.02, currency: "USD" },
		}], 1_000);
		const pool = PoolAdapter.from({
			modelRuntime: {
				loadCredentialPool: async () => ({ repository: { mutateSlotState: async () => undefined }, rotation: { listRotationSlots: async () => [] } }),
				getAuth: async () => undefined,
				credentials: { read: async () => undefined },
			},
			authStorage: { modify: async () => undefined, read: async () => ({ type: "api_key", key: "gateway-key" }) },
			getApiKeyForProvider: async (provider) => provider === "opengateway" ? "gateway-key" : undefined,
		});
		if ("unavailable" in pool) throw new Error(pool.unavailable);
		const reader = API_CREDIT_READERS.find((item) => item.provider === "opengateway");
		if (!reader) throw new Error("missing OpenGateway reader");
		const read = spyOn(reader, "read").mockRejectedValue(new OpenGatewayBalanceError("login-required", "OpenGateway Billing session is signed out in the dedicated monitor profile; run /usage opengateway login"));
		try {
			const snapshot = await new UsageEngine(store, pool, () => 2_000).refresh({ providers: [] });
			const row = snapshot.accounts.find((account) => account.provider === "opengateway");
			expect(row).toMatchObject({ label: "OpenGateway", error: "OpenGateway Billing session is signed out in the dedicated monitor profile; run /usage opengateway login", tier: "unknown" });
			expect(row?.credits).toBeUndefined();
		} finally {
			read.mockRestore();
		}
	});

	test("a failed browser refresh retains its balance timestamp and adds no fresh history", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-browser-engine-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		store.mergeAccounts([{
			provider: "opengateway", account: "default", label: "OpenGateway", source: "api",
			windows: [], subLimits: [], models: [], tier: "included", fetchedAt: 1_000,
			credits: { kind: "api-balance", enabled: true, usable: true, balance: 29.02, currency: "USD" },
		}], 1_000);
		const pool = PoolAdapter.from({
			modelRuntime: {
				loadCredentialPool: async () => { throw new Error("subscription pool is not used by this API-only refresh"); },
				getAuth: async () => undefined,
				credentials: { read: async () => undefined },
			},
			authStorage: { modify: async () => undefined },
			getApiKeyForProvider: async (provider) => provider === "opengateway" ? "fixture-key" : undefined,
		});
		if ("unavailable" in pool) throw new Error(pool.unavailable);
		const reader = API_CREDIT_READERS.find((item) => item.provider === "opengateway");
		if (!reader) throw new Error("missing OpenGateway reader");
		const read = spyOn(reader, "read").mockRejectedValue(new Error("login expired"));
		try {
			const snapshot = await new UsageEngine(store, pool, () => 2_000).refresh({ providers: [] });
			expect(snapshot.accounts[0]).toMatchObject({ fetchedAt: 1_000, refreshError: "login expired", credits: { balance: 29.02 } });
			expect(store.history(0)).toEqual([]);
		} finally {
			read.mockRestore();
		}
	});

	test("a failed refresh keeps the last good reading, marks it, and teaches the burn estimator nothing", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-engine-"));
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
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-engine-"));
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

describe("hung refresh recovery", () => {
	test("a refresh stuck past the deadline is abandoned so the next poll reads again", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-engine-stuck-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		let clock = 1_000;
		let reads = 0;
		let release: (() => void) | undefined;
		const pool = {
			slots: async () => {
				reads++;
				if (reads === 1) await new Promise<void>((resolve) => { release = resolve; });
				return [{ provider: "chatgpt-subscription", lane: "stored", name: "login-3" }];
			},
			token: async () => "token",
		} as unknown as PoolAdapter;
		globalThis.fetch = (async () => new Response("slow down", { status: 429 })) as unknown as typeof fetch;
		const engine = new UsageEngine(store, pool, () => clock);
		const stuck = engine.refresh({ providers: ["chatgpt-subscription"], includeApi: false });
		expect(reads).toBe(1);
		// Inside the deadline a second poll joins the in-flight read instead of starting one.
		expect(engine.refresh({ providers: ["chatgpt-subscription"], includeApi: false })).toBe(stuck);
		clock += 120_001;
		const snapshot = await engine.refresh({ providers: ["chatgpt-subscription"], includeApi: false });
		expect(reads).toBe(2);
		expect(snapshot.accounts.find((a) => a.account === "login-3")).toMatchObject({ tier: "unknown", error: "usage endpoint returned HTTP 429" });
		// The abandoned read finishing late must not clear the settled refresh.
		release?.();
		await stuck.catch(() => undefined);
		expect(engine.refresh({ providers: ["chatgpt-subscription"], includeApi: false })).not.toBe(stuck);
		expect(reads).toBe(3);
	});
});
