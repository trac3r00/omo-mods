import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PoolAdapter } from "../src/modules/usage/pool.ts";
import { UsageStore } from "../src/modules/usage/store.ts";
import { routeProviders } from "../src/modules/usage/routing.ts";
import { ApiFallbackRouter, decideFallback, type ModelRef } from "../src/modules/usage/subscription-fallback.ts";
import { EMPTY_BURN, neededPercent, noteRunStart, noteUsageReading } from "../src/modules/usage/burn.ts";
import { classifyFailure, pausedErrorMessage, TURN_RETRY_SUPPRESSION_PREFIX } from "../src/modules/usage/classify.ts";
import { accountChoices } from "../src/modules/usage/account-choices.ts";
import type { AccountUsage, SlotView, SteeringAction } from "../src/modules/usage/types.ts";
import { isRecord } from "../src/modules/usage/util.ts";

const NOW = 1_800_000_000_000;
const CODEX = "chatgpt-subscription";
const CLAUDE = "anthropic-subscription";
const directories: string[] = [];
afterEach(() => { for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function store(): UsageStore {
	const dir = mkdtempSync(join(tmpdir(), "usage-pool-"));
	directories.push(dir);
	return new UsageStore(dir);
}
interface Health {
	stateVersion?: number;
	blockedUntil?: number;
	blockReason?: string;
	failureCount?: number;
	credentialRevision?: string;
}
function pool(initial: unknown, slots: SlotView[] = [], seams: Record<string, unknown> = {}) {
	let credential = initial;
	let writes = 0;
	let health: Health | undefined;
	const auth = {
		read: async () => credential,
		modify: async (_provider: string, update: (current: unknown) => Promise<unknown>) => {
			const next = await update(credential);
			if (next !== undefined) { credential = next; writes++; }
			return credential;
		},
	};
	const native = {
		...seams,
		credentials: auth,
		getAuth: async (_provider: string, options?: { slotName?: string }) => ({ auth: { apiKey: `fresh-${options?.slotName ?? "oauth"}` } }),
		prepareRequest: async (_model: { provider: string }, options?: { sessionId?: string }, _slot?: { slotName?: string }) => ({
			options: { onPayload: async (...args: unknown[]) => ({ session: options?.sessionId, payload: args[0] }) },
		}),
		loadCredentialPool: async () => ({
			repository: { mutateSlotState: async (_provider: string, _lane: string, _name: string, update: (current: Health | undefined) => Health | undefined) => { health = update(health); } },
			rotation: { listRotationSlots: async () => slots.map((slot) => ({
				...slot, pinned: isRecord(credential) && credential.pinned === slot.name,
			})) },
		}),
	};
	const adapter = PoolAdapter.from({ modelRuntime: native, authStorage: auth, getApiKeyForProvider: async () => "registry-key" });
	if (!(adapter instanceof PoolAdapter)) throw new Error(adapter.unavailable);
	return { adapter, native, value: () => credential, writes: () => writes, health: () => health, setHealth: (next: Health) => { health = next; } };
}
const slots = (names: string[]): SlotView[] => names.map((name) => ({ provider: CODEX, lane: "stored", name }));
function reading(account: string, tier: AccountUsage["tier"] = "included", extra: Partial<AccountUsage> = {}): AccountUsage {
	return { provider: CODEX, account, label: account, source: "subscription", windows: [{ id: "primary", label: "5h", kind: "5h", usedPercent: tier === "exhausted" ? 100 : 20, resetsAt: NOW + 60_000 }], subLimits: [], models: [], tier, fetchedAt: NOW, ...extra };
}
function claude(account: string, tier: AccountUsage["tier"] = "included", extra: Partial<AccountUsage> = {}): AccountUsage {
	return reading(account, tier, { provider: CLAUDE, ...extra });
}

test("API accounts prefer stored keys, scrub email labels and resolve refreshed OAuth tokens", async () => {
	const h = pool({ accounts: [{ name: "default", key: "first" }, { name: "login-2", displayName: "person@example.com", key: "second" }] });
	expect(await h.adapter.apiAccounts("anthropic")).toEqual([{ name: "default", label: "default", key: "first" }, { name: "login-2", label: "login-2", key: "second" }]);
	expect(await pool({ key: "gateway" }).adapter.apiAccounts("opengateway")).toEqual([{ name: "default", label: "default", key: "gateway" }]);
	expect(await pool({}).adapter.apiAccounts("openrouter")).toEqual([{ name: "default", label: "default", key: "registry-key" }]);
	expect(await h.adapter.oauthToken("cursor")).toBe("fresh-oauth");
	expect(await h.adapter.token(CODEX, "login-2")).toBe("fresh-login-2");
	expect(PoolAdapter.from({})).toHaveProperty("unavailable");
});

test("automatic and manual pins preserve accounts and persist only changed priorities", async () => {
	const accounts = [{ name: "a", access: "fixture-a" }, { name: "b", access: "fixture-b" }];
	const h = pool({ type: "oauth", accounts, metadata: 42 }, slots(["a", "b"]));
	await h.adapter.setPin(CODEX, "a");
	expect(h.value()).toMatchObject({ pinned: "a", autoPin: "a", accounts, metadata: 42 });
	await h.adapter.pinManually(CODEX, "b");
	expect(h.value()).toMatchObject({ pinned: "b", accounts, metadata: 42 });
	expect(h.value()).not.toHaveProperty("autoPin");
	await h.adapter.setPriority(CODEX, ["b", "a"]);
	const writes = h.writes();
	await h.adapter.setPriority(CODEX, ["b", "a"]);
	expect(h.writes()).toBe(writes);
	await expect(h.adapter.pinManually(CODEX, "missing")).rejects.toThrow();
	await h.adapter.clearManualPin(CODEX);
	expect(h.value()).not.toHaveProperty("pinned");
	expect(h.value()).toMatchObject({ accountPriority: ["b", "a"], accounts, metadata: 42 });
});

test.each([CODEX, CLAUDE])("steering respects native health and clears only its own block for %s", async (provider) => {
	const h = pool({ accounts: [{ name: "a", access: "kept", blockReason: "auth_error" }] });
	const block: SteeringAction = { kind: "block", provider, lane: "stored", name: "a", blockedUntil: 100, revision: "revision-a", reason: "fixture" };
	h.setHealth({ blockReason: "auth_error", failureCount: 2 });
	await h.adapter.apply(block);
	expect(provider === CODEX ? h.health() : h.value()).toMatchObject(provider === CODEX ? { blockReason: "auth_error", failureCount: 2 } : { accounts: [{ access: "kept", blockReason: "auth_error" }] });
	const clean = pool({ accounts: [{ name: "a", access: "kept" }] });
	await clean.adapter.apply(block);
	if (provider === CODEX) expect(clean.health()).toMatchObject({ blockedUntil: 100, credentialRevision: "revision-a" });
	else expect(clean.value()).toMatchObject({ accounts: [{ blockedUntil: 100, access: "kept" }] });
	await clean.adapter.apply({ kind: "clear", provider, lane: "stored", name: "a", blockedUntil: 99, reason: "stale plan" });
	expect(provider === CODEX ? clean.health() : clean.value()).toMatchObject(provider === CODEX ? { blockedUntil: 100 } : { accounts: [{ blockedUntil: 100 }] });
	await clean.adapter.apply({ ...block, blockedUntil: 50 });
	expect(provider === CODEX ? clean.health() : clean.value()).toMatchObject(provider === CODEX ? { blockedUntil: 100 } : { accounts: [{ blockedUntil: 100 }] });
	await clean.adapter.apply({ kind: "clear", provider, lane: "stored", name: "a", blockedUntil: 100, reason: "recovered" });
	expect(provider === CODEX ? clean.health()?.blockedUntil : JSON.stringify(clean.value()).includes("blockedUntil")).toBe(provider === CODEX ? undefined : false);
});

test("request identity starts at payload dispatch, remains session scoped and preserves hook results", async () => {
	const h = pool({ accounts: [{ name: "a" }, { name: "b" }] });
	const a = await h.native.prepareRequest({ provider: CODEX }, { sessionId: "s1" }, { slotName: "a" });
	const b = await h.native.prepareRequest({ provider: CODEX }, { sessionId: "s2" }, { slotName: "b" });
	expect(await h.adapter.lastUsed(CODEX, "s1")).toBeUndefined();
	await h.adapter.token(CODEX, "a");
	expect(await h.adapter.lastUsed(CODEX, "s1")).toBeUndefined();
	const payload = { id: 42 };
	expect(await a.options.onPayload(payload)).toEqual({ session: "s1", payload });
	await b.options.onPayload({});
	expect(await h.adapter.lastUsed(CODEX, "s1")).toBe("a");
	expect(await h.adapter.lastUsed(CODEX, "s2")).toBe("b");
});

test("the runtime's native per-session slot record replaces request observation", async () => {
	const active = new Map([[`${CODEX}\0s1`, "b"]]);
	const prepareRequest = async () => ({ options: {} });
	const runtime = {
		credentials: { read: async () => ({ accounts: [{ name: "a" }, { name: "b" }] }) },
		getAuth: async () => undefined,
		loadCredentialPool: async () => ({}),
		prepareRequest,
		getActiveCredentialAccount(provider: string, sessionId: string) { return active.get(`${provider}\0${sessionId}`); },
	};
	const adapter = PoolAdapter.from({ modelRuntime: runtime, authStorage: { modify: async () => undefined } });
	if (!(adapter instanceof PoolAdapter)) throw new Error(adapter.unavailable);
	expect(runtime.prepareRequest).toBe(prepareRequest);
	expect(await adapter.lastUsed(CODEX, "s1")).toBe("b");
	expect(await adapter.lastUsed(CODEX, "s2")).toBeUndefined();
});

test("routing blocks exhausted accounts, switches to included quota and persists ownership", async () => {
	const s = store();
	s.saveConfig({ accountPriority: { [CODEX]: ["a", "b"] } });
	s.mergeAccounts([reading("a", "exhausted"), reading("b")], NOW);
	const h = pool({ pinned: "a", accounts: [{ name: "a" }, { name: "b" }] }, slots(["a", "b"]));
	const reports = await routeProviders({ store: s, pool: h.adapter, now: () => NOW, neededPercent: () => 3 }, { allowPinChange: false });
	expect(reports[0]).toMatchObject({ pin: "b", switched: true, usable: ["b"] });
	expect(h.value()).toMatchObject({ pinned: "b", autoPin: "b" });
	expect(new UsageStore(s.agentDir).owned()[0]).toMatchObject({ name: "a", blockedUntil: NOW + 60_000 });
	expect(s.events().map((event) => event.kind)).toEqual(["block", "switch"]);
});

test.each([
	{ engine: "pin-routed", seams: {}, ranksNatively: false },
	{ engine: "repaired", seams: { getActiveCredentialAccount: () => undefined, credentialSelectionState: new Map<string, string>() }, ranksNatively: false },
	{ engine: "natively ranking", seams: { getActiveCredentialAccount: () => undefined }, ranksNatively: true },
])("a $engine engine gets a pin or the account order by its own seams, not its version", async ({ seams, ranksNatively }) => {
	const s = store();
	// This double serves one credential to both providers, so both get the same priority.
	s.saveConfig({ accountPriority: { [CODEX]: ["b", "a"], [CLAUDE]: ["b", "a"] } });
	s.mergeAccounts([reading("a"), reading("b")], NOW);
	const accounts = [{ name: "a" }, { name: "b" }];
	const h = pool({ accounts }, slots(["a", "b"]), seams);
	expect(h.adapter.ordersNatively).toBe(ranksNatively);
	const reports = await routeProviders({ store: s, pool: h.adapter, now: () => NOW, neededPercent: () => 3 }, { allowPinChange: true });
	expect(h.value()).toEqual(ranksNatively ? { accounts, order: ["b", "a"] } : { accounts, pinned: "b", autoPin: "b", accountPriority: ["b", "a"] });
	expect(reports[0]).toMatchObject({ pin: "b", usable: ["b", "a"] });
});

test.each(["single", "disabled", "manual"] as const)("routing does not overwrite %s selection", async (mode) => {
	const s = store();
	const names = mode === "single" ? ["a"] : ["a", "b"];
	const h = pool({ pinned: "a", accounts: names.map((name) => ({ name })) }, slots(names));
	if (mode === "disabled") s.saveConfig({ steering: false });
	if (mode === "manual") s.saveRouting({ pins: {}, manualOverride: { [CODEX]: { name: "a", since: NOW } }, cooled: {} });
	await routeProviders({ store: s, pool: h.adapter, now: () => NOW, neededPercent: () => 3 }, { allowPinChange: true });
	expect(h.writes()).toBe(mode === "manual" ? 1 : 0); // Manual mode records priority, not a pin change.
	expect(h.value()).toMatchObject({ pinned: "a" });
	expect(s.owned()).toEqual([]);
});

test.each([
	{ tier: "included" }, { tier: "paid" }, { tier: "unknown" },
	{ tier: "exhausted", error: "failed" }, { tier: "exhausted", refreshError: "failed", fetchedAt: NOW - 180_001 },
	{ tier: "exhausted", fetchedAt: NOW - 180_001 },
] satisfies Partial<AccountUsage>[])("API fallback requires every login to be freshly exhausted: %j", (extra) => {
	expect(decideFallback({ model: { provider: CODEX, id: "gpt-6-luna" }, fallback: undefined, accounts: [reading("a", "exhausted"), reading("b", "exhausted", extra)], modelReady: () => true, preferSubscription: true, now: NOW, maxAgeMs: 180_000 }).kind).toBe("stay");
});

test("a failed refresh keeps a fresh exhausted reading as proof", () => {
	const limited = { provider: CLAUDE, refreshError: "usage endpoint returned HTTP 429", fetchedAt: NOW - 60_000 };
	const accounts = [reading("a", "exhausted", limited), reading("b", "exhausted", limited)];
	expect(decideFallback({ model: { provider: CLAUDE, id: "claude-opus-5-5" }, fallback: undefined, accounts, modelReady: () => true, preferSubscription: true, now: NOW, maxAgeMs: 180_000 })).toMatchObject({ kind: "fallback", to: { provider: "anthropic-api" } });
});

test.each([
	{ ready: ["anthropic-api", "anthropic"], codex: "included", expected: { kind: "fallback", to: { provider: "anthropic-api", id: "claude-opus-5-5" } } },
	{ ready: ["anthropic"], codex: "included", expected: { kind: "fallback", to: { provider: "anthropic", id: "claude-opus-5-5" } } },
	{ ready: [], codex: "included", expected: { kind: "stay", reason: "no anthropic-api/claude-opus-5-5 or anthropic/claude-opus-5-5 model with a stored Anthropic API key" } },
	{ ready: ["anthropic-api", "openai"], codex: "exhausted", claude: "included", expected: { kind: "stay" } },
] as const)("Claude falls back to the Anthropic API only on its own exhaustion: %j", ({ ready, codex, expected, ...rest }) => {
	const claude = "claude" in rest ? rest.claude : "exhausted";
	const accounts = [reading("c", codex), reading("a", claude, { provider: CLAUDE }), reading("b", claude, { provider: CLAUDE })];
	const model = { provider: CLAUDE, id: "claude-opus-5-5" };
	expect(decideFallback({ model, fallback: undefined, accounts, modelReady: (provider) => (ready as readonly string[]).includes(provider), preferSubscription: true, now: NOW, maxAgeMs: 180_000 })).toMatchObject(expected);
});

test.each([
	{ subscription: CODEX, api: "openai", id: "gpt-6-luna", intervened: false },
	{ subscription: CODEX, api: "openai", id: "gpt-6-luna", intervened: true },
	{ subscription: CLAUDE, api: "anthropic-api", id: "claude-opus-5-5", intervened: false },
	{ subscription: CLAUDE, api: "anthropic-api", id: "claude-opus-5-5", intervened: true },
])("fallback restores only its own selection: %j", async ({ subscription, api: apiProvider, id, intervened }) => {
	const s = store();
	s.mergeAccounts([reading("a", "exhausted", { provider: subscription })], NOW);
	const codex = { provider: subscription, id };
	const api = { ...codex, provider: apiProvider };
	const selected: ModelRef[] = [];
	const router = new ApiFallbackRouter<ModelRef>(async (model) => { selected.push(model); router.noteModelSelected("s1"); return true; });
	const follow = (model: ModelRef) => router.follow({ sessionId: "s1", model, registry: { find: (provider, id) => ({ provider, id }), hasConfiguredAuth: () => true }, store: s, now: NOW });
	expect(await follow(codex)).toBe(true);
	expect(router.tracking("s1")).toBe(true);
	if (intervened) router.noteModelSelected("s1");
	s.mergeAccounts([reading("a", "included", { provider: subscription })], NOW);
	expect(await follow(api)).toBe(!intervened);
	expect(selected).toEqual(intervened ? [api] : [api, codex]);
});

test.each([
	{ tier: "included" },
	{ tier: "paid" },
	{ tier: "unknown" },
	{ tier: "included", extra: { error: "auth stale - run /login" } },
	{ tier: "included", extra: { fetchedAt: NOW - 180_001 } },
] as Array<{ tier: AccountUsage["tier"]; extra?: Partial<AccountUsage> }>)("an API model moves to the subscription while its quota is not proven spent: %j", ({ tier, extra }) => {
	const decision = decideFallback({
		model: { provider: "anthropic", id: "claude-opus-5-5" },
		fallback: undefined,
		accounts: [claude("rtcminseo", tier, extra), claude("default", "exhausted")],
		modelReady: () => true,
		preferSubscription: true,
		now: NOW,
		maxAgeMs: 180_000,
	});
	expect(decision).toMatchObject({ kind: "prefer", to: { provider: CLAUDE, id: "claude-opus-5-5" } });
});

test("an API model stays on the API only when every subscription login is proven spent or the twin is missing", () => {
	const model = { provider: "anthropic", id: "claude-opus-5-5" };
	const decide = (extra: { accounts: AccountUsage[]; modelReady?: (provider: string, id: string) => boolean; preferSubscription?: boolean }) => decideFallback({
		model,
		fallback: undefined,
		accounts: extra.accounts,
		modelReady: extra.modelReady ?? (() => true),
		preferSubscription: extra.preferSubscription ?? true,
		now: NOW,
		maxAgeMs: 180_000,
	});
	expect(decide({ accounts: [claude("a", "exhausted"), claude("b", "exhausted")] }).kind).toBe("stay");
	expect(decide({ accounts: [claude("a")], preferSubscription: false }).kind).toBe("stay");
	expect(decide({ accounts: [claude("a")], modelReady: (provider) => provider === "anthropic" }).kind).toBe("stay");
});

test("the router spends the Claude subscription first and falls back to the API only once it is spent", async () => {
	const s = store();
	const api = { provider: "anthropic", id: "claude-opus-5-5" };
	const subscription = { provider: CLAUDE, id: "claude-opus-5-5" };
	const selected: ModelRef[] = [];
	s.mergeAccounts([claude("rtcminseo")], NOW);
	const router = new ApiFallbackRouter<ModelRef>(async (model) => { selected.push(model); router.noteModelSelected("s1"); return true; });
	const follow = (model: ModelRef) => router.follow({
		sessionId: "s1",
		model,
		registry: { find: (provider, id) => ({ provider, id }), hasConfiguredAuth: () => true },
		store: s,
		now: NOW,
	});
	expect(await follow(api)).toBe(true);
	expect(await follow(subscription)).toBe(false);
	expect(router.tracking("s1")).toBe(true);
	s.mergeAccounts([claude("rtcminseo", "exhausted")], NOW);
	expect(await follow(subscription)).toBe(true);
	expect(selected).toEqual([subscription, api]);
	expect(s.events().map((event) => event.kind)).toEqual(["switch", "switch"]);
});

test("burn math learns per-run headroom and discards reset baselines", () => {
	let state = noteRunStart(EMPTY_BURN, "p/a", { usedPercent: 10, resetsAt: 5 });
	state = noteRunStart(state, "p/a", { usedPercent: 10, resetsAt: 5 });
	state = noteUsageReading(state, "p/a", { usedPercent: 14, resetsAt: 5 });
	expect(state.perRun["p/a"]).toBe(2);
	expect(neededPercent(state, "p", "new", 1)).toBe(3);
	expect(neededPercent(state, "p", "a", 5)).toBe(5);
	state = noteRunStart(state, "p/a", { usedPercent: 90, resetsAt: 5 });
	expect(noteUsageReading(state, "p/a", { usedPercent: 1, resetsAt: 9 }).baseline["p/a"]).toBeUndefined();
});

test.each([
	["503 quota exceeded", "account"], ["503 upstream account service unavailable", "server"],
	["request timed out", "timeout"], ["prompt is too long", "context"],
	["WebSocket closed 1008", "other"], ["WebSocket closed 1006", "server"],
] as const)("failure classification distinguishes retry scope: %s", (message, expected) => { expect(classifyFailure(message)).toBe(expected); });
test("custom patterns take precedence and paused errors carry the native sentinel", () => {
	expect(classifyFailure("429 too many requests", { server: ["too many"] })).toBe("server");
	expect(classifyFailure("500 internal server error", { account: ["(invalid"] })).toBe("server");
	expect(pausedErrorMessage("502").startsWith(TURN_RETRY_SUPPRESSION_PREFIX)).toBe(true);
	expect(accountChoices([...slots(["a", "b"]), { provider: CODEX, lane: "env", name: "env" }], "b").map((choice) => choice.name)).toEqual(["b", "a", undefined]);
});

test("a Claude env-token account is blocked and read back through the credential's slotState", async () => {
	const saved = process.env.CLAUDE_CODE_OAUTH_TOKEN;
	process.env.CLAUDE_CODE_OAUTH_TOKEN = "fixture-env-token";
	try {
		const h = pool({ type: "oauth", accounts: [{ name: "a" }], slotState: { other: { blockedUntil: 7 } } });
		await h.adapter.apply({ kind: "block", provider: CLAUDE, lane: "env", name: "env", blockedUntil: NOW + 60_000, reason: "quota exhausted" });
		expect(h.value()).toMatchObject({ accounts: [{ name: "a" }], slotState: { other: { blockedUntil: 7 }, env: { blockedUntil: NOW + 60_000, blockReason: "rate_limit" } } });
		expect((await h.adapter.slots(CLAUDE)).find((slot) => slot.lane === "env")).toMatchObject({ name: "env", blockedUntil: NOW + 60_000, blockReason: "rate_limit" });
		await h.adapter.apply({ kind: "clear", provider: CLAUDE, lane: "env", name: "env", blockedUntil: NOW + 60_000, reason: "quota available again" });
		expect(h.value()).toMatchObject({ slotState: { other: { blockedUntil: 7 } } });
		expect((h.value() as { slotState: Record<string, unknown> }).slotState.env).toBeUndefined();
	} finally {
		if (saved === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
		else process.env.CLAUDE_CODE_OAUTH_TOKEN = saved;
	}
});

test("paid never counts a credits-only Codex login as spent, so the API takes over instead of credits", () => {
	const decide = (paidPolicy: "never" | "last-resort", accounts: AccountUsage[], provider = CODEX) => decideFallback({
		model: { provider, id: "fixture-model" }, fallback: undefined, accounts, modelReady: () => true, preferSubscription: true, now: NOW, maxAgeMs: 180_000, paidPolicy,
	}).kind;
	const codex = [reading("a", "exhausted"), reading("b", "paid")];
	expect(decide("never", codex)).toBe("fallback");
	expect(decide("last-resort", codex)).toBe("stay");
	expect(decide("never", [reading("a", "exhausted"), reading("b", "included")])).toBe("stay");
	expect(decide("never", [claude("a", "exhausted"), claude("b", "paid")], CLAUDE)).toBe("stay");
});
