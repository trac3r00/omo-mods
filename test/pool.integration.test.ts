import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUsageActions } from "../src/modules/usage/actions.ts";
import { Analytics } from "../src/modules/usage/analytics.ts";
import { UsageEngine } from "../src/modules/usage/engine.ts";
import { ExternalUsage } from "../src/modules/usage/external.ts";
import { Ledger } from "../src/modules/usage/ledger.ts";
import { PoolAdapter } from "../src/modules/usage/pool.ts";
import { UsageRuntime } from "../src/modules/usage/runtime.ts";
import { UsageStore } from "../src/modules/usage/store.ts";
import { RECIPES } from "../src/modules/repair/catalog.ts";
import { accountRoutingRepairState, repairStatus } from "../src/modules/repair/engine.ts";

const ENGINE = join(import.meta.dir, "..", ".host", "senpi");
const HOST = join(ENGINE, "dist", "core", "credential-pool");
// The manual-pin behavior comes from the reviewed repair; an engine without it runs stock account code.
const engineUnrepaired = !["patched", "fixed"].includes(accountRoutingRepairState(repairStatus({ engineRoot: ENGINE, recipes: RECIPES })));
if (!existsSync(HOST)) throw new Error("run `npm run link-host` first: the pool integration test drives the installed OmO engine");

const { CredentialSlotRepository } = await import(join(HOST, "state-store.js"));
const rotation = await import(join(HOST, "rotation-stream.js"));

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fakeCredential(): Record<string, unknown> {
	const account = (name: string) => ({ name, access: `access-${name}`, refresh: `refresh-${name}`, expires: Date.now() + 3_600_000, source: "oauth" });
	return {
		type: "oauth",
		access: "access-default",
		refresh: "refresh-default",
		expires: Date.now() + 3_600_000,
		accounts: [account("default"), account("login-2"), account("login-3")],
	};
}

function harness(policy?: { slots: Record<string, { env: string }> }) {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-pool-"));
	dirs.push(dir);
	const repository = new CredentialSlotRepository(join(dir, "credential-pool-state.json"));
	let credential = fakeCredential();
	let missingCredential = false;
	let writes = 0;
	const runtime = {
		loadCredentialPool: async () => ({ repository, rotation }),
		credentials: { read: async () => missingCredential ? undefined : credential },
		config: { getProvider: () => policy === undefined ? undefined : { credentials: policy } },
		getAuth: async (_provider: string, overrides?: { slotName?: string }) => overrides?.slotName === "fallback" ? undefined : { auth: { apiKey: `access-${overrides?.slotName}` } },
	};
	const authStorage = {
		read: async () => missingCredential ? undefined : credential,
		// Like AuthStorage.modify: returning undefined leaves the stored credential untouched.
		modify: async (_provider: string, fn: (current: unknown) => Promise<unknown>) => {
			const next = await fn(credential);
			if (next !== undefined) {
				credential = next as Record<string, unknown>;
				writes++;
			}
			return credential;
		},
	};
	const adapter = PoolAdapter.from({ modelRuntime: runtime, authStorage });
	if (!(adapter instanceof PoolAdapter)) throw new Error(adapter.unavailable);
	return { adapter, repository, credential: () => credential, writes: () => writes, setCredential: (next: Record<string, unknown> | undefined) => {
		missingCredential = next === undefined;
		if (next !== undefined) credential = next;
	} };
}

type Account = Record<string, unknown>;
const accountNamed = (credential: Record<string, unknown>, name: string): Account | undefined =>
	(credential.accounts as Account[]).find((account) => account.name === name);

describe("PoolAdapter against the installed engine's credential pool", () => {
	test("a block written by the extension is honored by the engine's own slot listing, and clears cleanly", async () => {
		const { adapter, repository, credential } = harness();
		const slots = await adapter.slots("chatgpt-subscription");
		expect(slots.map((s) => s.name)).toEqual(["default", "login-2", "login-3"]);
		const target = slots.find((s) => s.name === "login-2");
		expect(target?.revision).toBeString();

		const until = Date.now() + 3_600_000;
		await adapter.apply({ kind: "block", provider: "chatgpt-subscription", lane: "stored", name: "login-2", blockedUntil: until, revision: target?.revision, reason: "test" });

		const native = await rotation.listRotationSlots(
			{ providerId: "chatgpt-subscription", credential: credential(), env: () => undefined, repository, now: Date.now },
			{ acquireLeases: false },
		);
		expect(native.find((s: { name: string }) => s.name === "login-2")).toMatchObject({ blockedUntil: until, blockReason: "rate_limit" });

		await adapter.apply({ kind: "clear", provider: "chatgpt-subscription", lane: "stored", name: "login-2", reason: "test" });
		const cleared = await rotation.listRotationSlots(
			{ providerId: "chatgpt-subscription", credential: credential(), env: () => undefined, repository, now: Date.now },
			{ acquireLeases: false },
		);
		expect(cleared.find((s: { name: string }) => s.name === "login-2")?.blockedUntil).toBeUndefined();
	});

	test("a block bound to stale token material is ignored by the engine", async () => {
		const { adapter, repository, credential } = harness();
		await adapter.apply({ kind: "block", provider: "chatgpt-subscription", lane: "stored", name: "login-3", blockedUntil: Date.now() + 60_000, revision: "not-the-real-revision", reason: "test" });
		const native = await rotation.listRotationSlots(
			{ providerId: "chatgpt-subscription", credential: credential(), env: () => undefined, repository, now: Date.now },
			{ acquireLeases: false },
		);
		expect(native.find((s: { name: string }) => s.name === "login-3")?.blockedUntil).toBeUndefined();
	});

	test("pinning edits only the pin fields, marks the pin automatic, and the engine reports the pin", async () => {
		const { adapter, credential } = harness();
		const before = JSON.stringify({ ...credential(), pinned: undefined, autoPin: undefined });
		await adapter.setPin("chatgpt-subscription", "login-3");
		expect(credential().pinned).toBe("login-3");
		expect(credential().autoPin).toBe("login-3");
		expect(JSON.stringify({ ...credential(), pinned: undefined, autoPin: undefined })).toBe(before);
		expect((await adapter.slots("chatgpt-subscription")).find((s) => s.pinned)?.name).toBe("login-3");
		await adapter.setPin("chatgpt-subscription", "no-such-account");
		expect(credential().pinned).toBe("login-3");
	});

	test("manual account switch changes the native pin and removes automatic session stickiness", async () => {
		const { adapter, credential } = harness();
		await adapter.setPin("chatgpt-subscription", "default");
		await adapter.pinManually("chatgpt-subscription", "login-2");
		expect(credential().pinned).toBe("login-2");
		expect(credential().autoPin).toBeUndefined();
		expect((await adapter.slots("chatgpt-subscription")).find((slot) => slot.pinned)?.name).toBe("login-2");
		await adapter.clearManualPin("chatgpt-subscription");
		expect(credential().pinned).toBeUndefined();
		expect(credential().autoPin).toBeUndefined();
	});

	// Session stickiness exists only in a repaired engine; compat reports a missing recipe as its own failing check.
	test.skipIf(engineUnrepaired)("native request selects a manual pin over an established session account", async () => {
		const { adapter, credential, repository } = harness();
		const selectionState = new Map<string, string | number>([["chatgpt-subscription\0session-a", "default"]]);
		await adapter.setPin("chatgpt-subscription", "default");
		await adapter.pinManually("chatgpt-subscription", "login-2");
		const selected = await rotation.requestWithCredentialRotation({
			sources: {
				providerId: "chatgpt-subscription", credential: credential(), repository,
				env: () => undefined, now: Date.now, sessionId: "session-a", selectionState,
				getCodexUsage: async () => ({ rate_limit: { allowed: true, limit_reached: false, primary_window: { used_percent: 10 } } }),
			},
			runAttempt: async (slot: { name: string }) => slot.name,
		});
		expect(selected).toBe("login-2");
		expect(selectionState.get("chatgpt-subscription\0session-a")).toBe("login-2");
	});

	test("quota pin action switches the native account without rewriting priority", async () => {
		const { adapter, credential } = harness();
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-action-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		store.saveConfig({ accountPriority: { "chatgpt-subscription": ["default", "login-2", "login-3"] } });
		store.mergeAccounts(["default", "login-2", "login-3"].map((account) => ({
			provider: "chatgpt-subscription", account, label: account, source: "subscription" as const,
			windows: [], subLimits: [], models: [], tier: "included" as const, fetchedAt: Date.now(),
		})), Date.now());
		const rt = new UsageRuntime();
		rt.parts = {
			store, engine: new UsageEngine(store, adapter),
			ledger: new Ledger(join(dir, "sessions"), store.path("ledger.json")),
			analytics: new Analytics(join(dir, "sessions"), store.path("analytics.json")),
			external: new ExternalUsage(store.path("external.json")),
		};
		await createUsageActions(rt)("pin", { provider: "chatgpt-subscription", name: "login-2" });
		expect(credential().pinned).toBe("login-2");
		expect(credential().autoPin).toBeUndefined();
		expect(store.routing().manualOverride["chatgpt-subscription"]?.name).toBe("login-2");
		expect(store.config().accountPriority["chatgpt-subscription"]).toEqual(["default", "login-2", "login-3"]);
	});

	test("session selection is distinct from the provider pin and missing selections stay unknown", async () => {
		const { credential } = harness();
		const selection = new Map<string, string | number>([["chatgpt-subscription\0session-a", "default"]]);
		const runtime = {
			loadCredentialPool: async () => ({ repository: {}, rotation: {} }),
			credentials: { read: async () => credential() },
			getAuth: async () => undefined,
			credentialSelectionState: selection,
		};
		const authStorage = { modify: async () => undefined, read: async () => credential() };
		const observed = PoolAdapter.from({ modelRuntime: runtime, authStorage });
		if (!(observed instanceof PoolAdapter)) throw new Error(observed.unavailable);
		expect(await observed.lastUsed("chatgpt-subscription", "session-a")).toBe("default");
		expect(await observed.lastUsed("chatgpt-subscription", "session-b")).toBeUndefined();
	});

	test("Claude reports stored session affinity only while its automatic pin owns the lane", async () => {
		const { adapter, credential, setCredential } = harness();
		setCredential({ ...credential(), pinned: "login-2", autoPin: "login-2", sessionAccounts: { "session-a": { name: "default", at: Date.now() } } });
		expect(await adapter.lastUsed("anthropic-subscription", "session-a")).toBe("default");
		await adapter.pinManually("anthropic-subscription", "login-3");
		expect(await adapter.lastUsed("anthropic-subscription", "session-a")).toBeUndefined();
	});

	test("exposes every stored Anthropic account and persists the manual pin", async () => {
		const { adapter, credential } = harness();
		expect((await adapter.slots("anthropic-subscription")).map((slot) => slot.name)).toEqual(["default", "login-2", "login-3"]);
		await adapter.pinManually("anthropic-subscription", "login-2");
		expect(credential().pinned).toBe("login-2");
		expect(credential().autoPin).toBeUndefined();
		expect((await adapter.slots("anthropic-subscription")).find((slot) => slot.pinned)?.name).toBe("login-2");
	});

	test("anthropic accounts carry the block inline, the way the Claude lane reads it", async () => {
		const { adapter, credential } = harness();
		await adapter.apply({ kind: "block", provider: "anthropic-subscription", lane: "stored", name: "login-2", blockedUntil: 42, reason: "test" });
		const accounts = credential().accounts as Array<Record<string, unknown>>;
		expect(accounts.find((a) => a.name === "login-2")).toMatchObject({ blockedUntil: 42, blockReason: "rate_limit", access: "access-login-2" });
		await adapter.apply({ kind: "clear", provider: "anthropic-subscription", lane: "stored", name: "login-2", reason: "test" });
		expect((credential().accounts as Array<Record<string, unknown>>).find((a) => a.name === "login-2")?.blockedUntil).toBeUndefined();
	});

	test("a steering action never overrides a native auth block or a later native cooldown", async () => {
		const { adapter, repository, credential, setCredential } = harness();
		const later = Date.now() + 7_200_000;
		setCredential({
			...credential(),
			accounts: (credential().accounts as Account[]).map((account) =>
				account.name === "login-2" ? { ...account, blockReason: "auth_error" }
				: account.name === "login-3" ? { ...account, blockedUntil: later, blockReason: "rate_limit" } : account),
		});
		for (const name of ["login-2", "login-3"]) {
			await adapter.apply({ kind: "block", provider: "anthropic-subscription", lane: "stored", name, blockedUntil: Date.now() + 60_000, reason: "test" });
		}
		expect(accountNamed(credential(), "login-2")).toMatchObject({ blockReason: "auth_error" });
		expect(accountNamed(credential(), "login-3")).toMatchObject({ blockedUntil: later, blockReason: "rate_limit" });
		await adapter.apply({ kind: "clear", provider: "anthropic-subscription", lane: "stored", name: "login-2", reason: "test" });
		expect(accountNamed(credential(), "login-2")).toMatchObject({ blockReason: "auth_error" });

		await repository.mutateSlotState("chatgpt-subscription", "stored", "login-2", () => ({ blockReason: "auth_error" }));
		await adapter.apply({ kind: "block", provider: "chatgpt-subscription", lane: "stored", name: "login-2", blockedUntil: Date.now() + 60_000, reason: "test" });
		expect((await repository.listSlots("chatgpt-subscription", "stored"))["login-2"]).toMatchObject({ blockReason: "auth_error" });
	});

	test("clear removes only the block it was planned against", async () => {
		const { adapter, repository } = harness();
		const ours = Date.now() + 60_000;
		const native = Date.now() + 120_000;
		await adapter.apply({ kind: "block", provider: "chatgpt-subscription", lane: "stored", name: "login-3", blockedUntil: ours, reason: "test" });
		await repository.mutateSlotState("chatgpt-subscription", "stored", "login-3", (current: Record<string, unknown> | undefined) => {
			const { stateVersion: _version, ...rest } = current ?? {};
			return { ...rest, blockedUntil: native, blockReason: "rate_limit" };
		});
		await adapter.apply({ kind: "clear", provider: "chatgpt-subscription", lane: "stored", name: "login-3", blockedUntil: ours, reason: "test" });
		expect((await repository.listSlots("chatgpt-subscription", "stored"))["login-3"]).toMatchObject({ blockedUntil: native });
	});

	test("the priority order is recorded beside the pin and rewritten only when it changes", async () => {
		const { adapter, credential, writes } = harness();
		await adapter.setPriority("chatgpt-subscription", ["login-3", "default", "login-2"]);
		expect(credential().accountPriority).toEqual(["login-3", "default", "login-2"]);
		const before = writes();
		await adapter.setPriority("chatgpt-subscription", ["login-3", "default", "login-2"]);
		expect(writes()).toBe(before);
	});

	test("tokens come from the runtime's refresh-safe accessor", async () => {
		const { adapter } = harness();
		expect(await adapter.token("chatgpt-subscription", "login-2")).toBe("access-login-2");
	});

	test("Claude quota polling refreshes an expired account without changing the selected account", async () => {
		const { adapter, credential, setCredential } = harness();
		const expired = fakeCredential();
		const target = accountNamed(expired, "login-2");
		if (!target) throw new Error("missing fixture account");
		target.expires = 0;
		target.displayName = "Claude Max";
		expired.pinned = "default";
		setCredential(expired);
		const originalFetch = globalThis.fetch;
		const requests: unknown[] = [];
		globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
			expect(String(input)).toBe("https://platform.claude.com/v1/oauth/token");
			requests.push(JSON.parse(String(init?.body)));
			return Response.json({ access_token: "fresh-access", refresh_token: "fresh-refresh", expires_in: 3600 });
		}, { preconnect: originalFetch.preconnect });
		try {
			const token = await adapter.token("anthropic-subscription", "login-2");
			expect(token).toBe("fresh-access");
			expect(requests).toHaveLength(1);
			expect(requests[0]).toMatchObject({ grant_type: "refresh_token", refresh_token: "refresh-login-2" });
			expect(accountNamed(credential(), "login-2")).toMatchObject({ access: token, refresh: "fresh-refresh", displayName: "Claude Max" });
			expect(accountNamed(credential(), "default")?.access).toBe("access-default");
			expect(credential().pinned).toBe("default");
			expect(await adapter.token("anthropic-subscription", "login-2")).toBe(token);
			expect(requests).toHaveLength(1);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("lists Claude env tokens when the stored account list is empty", async () => {
		const { adapter, setCredential } = harness();
		setCredential({ type: "oauth", accounts: [] });
		const prior = process.env.CLAUDE_CODE_OAUTH_TOKEN_3;
		process.env.CLAUDE_CODE_OAUTH_TOKEN_3 = "test-claude-env-3";
		try {
			expect(await adapter.slots("anthropic-subscription")).toContainEqual(
				{ provider: "anthropic-subscription", lane: "env", name: "env-3", pinned: false },
			);
			expect(await adapter.token("anthropic-subscription", "env-3")).toBe("test-claude-env-3");
		} finally {
			if (prior === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN_3;
			else process.env.CLAUDE_CODE_OAUTH_TOKEN_3 = prior;
		}
	});

	test("lists Codex policy env slots alongside stored accounts", async () => {
		const { adapter } = harness({ slots: { fallback: { env: "OMO_TEST_CODEX_POLICY_SLOT" } } });
		const prior = process.env.OMO_TEST_CODEX_POLICY_SLOT;
		process.env.OMO_TEST_CODEX_POLICY_SLOT = "test-codex-policy";
		try {
			expect((await adapter.slots("chatgpt-subscription")).map(({ lane, name }) => `${lane}/${name}`)).toEqual([
				"stored/default", "stored/login-2", "stored/login-3", "env/fallback",
			]);
			expect(await adapter.token("chatgpt-subscription", "fallback")).toBe("test-codex-policy");
		} finally {
			if (prior === undefined) delete process.env.OMO_TEST_CODEX_POLICY_SLOT;
			else process.env.OMO_TEST_CODEX_POLICY_SLOT = prior;
		}
	});

	test("lists Codex env slots without a stored credential", async () => {
		const { adapter, setCredential } = harness({ slots: { fallback: { env: "OMO_TEST_CODEX_POLICY_SLOT" } } });
		setCredential(undefined);
		const prior = process.env.OMO_TEST_CODEX_POLICY_SLOT;
		process.env.OMO_TEST_CODEX_POLICY_SLOT = "test-codex-policy";
		try {
			expect((await adapter.slots("chatgpt-subscription")).map(({ lane, name }) => `${lane}/${name}`)).toEqual(["env/fallback"]);
		} finally {
			if (prior === undefined) delete process.env.OMO_TEST_CODEX_POLICY_SLOT;
			else process.env.OMO_TEST_CODEX_POLICY_SLOT = prior;
		}
	});
});
