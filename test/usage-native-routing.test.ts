import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { engineEntry } from "../src/shared/engine.ts";
import { createUsageActions } from "../src/modules/usage/actions.ts";
import { UsageEngine } from "../src/modules/usage/engine.ts";
import { PoolAdapter } from "../src/modules/usage/pool.ts";
import { routeProviders } from "../src/modules/usage/routing.ts";
import type { UsageRuntime } from "../src/modules/usage/runtime.ts";
import { UsageStore } from "../src/modules/usage/store.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";

/**
 * Account routing on an engine that ranks accounts itself (senpi 2026.11.30+), driven through the engine's own
 * code: a real ModelRuntime, AuthStorage and credential pool on a temporary agent directory, and the pool's own
 * rotation stream and Claude selection deciding which account a session gets. Nothing here reads or writes the
 * live agent directory, and no provider request is sent.
 */
const ENGINE_ROOT = join(import.meta.dir, "..", ".host", "senpi");
const DIST = join(ENGINE_ROOT, "dist");
const CODEX = "chatgpt-subscription";
const CLAUDE = "anthropic-subscription";
const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

interface NativeSlot { name: string; lane: string }
interface Engine {
	AuthStorage: { create(path: string): { read(provider: string): Promise<unknown>; modify(provider: string, fn: (current: unknown) => Promise<unknown>): Promise<unknown> } };
	ModelRuntime: { create(options: Record<string, unknown>): Promise<object> };
}
interface NativePool {
	repository: unknown;
	rotation: { streamWithCredentialRotation(options: Record<string, unknown>): AsyncIterable<unknown> };
}

const engine = await import(pathToFileURL(engineEntry(ENGINE_ROOT)).href) as Engine;

/** An engine function by name: its dist/core file where the engine ships one, else the bundle chunk that exports it. */
async function native(legacyFile: string, name: string): Promise<(...args: any[]) => any> {
	const legacy = join(DIST, "core", legacyFile);
	const chunks = join(DIST, "bundle", "chunks");
	const path = existsSync(legacy) ? legacy : readdirSync(chunks).filter((file) => /^chunk-[\w-]+\.js$/.test(file)).map((file) => join(chunks, file))
		.find((file) => new RegExp(`export\\s*\\{[^}]*\\b${name}\\b[^}]*\\}`).test(readFileSync(file, "utf8")));
	if (!path) throw new Error(`no engine chunk exports ${name}`);
	return (await import(path))[name];
}

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const codexAccount = (name: string) => ({ name, access: `fixture-access-${name}`, refresh: `fixture-refresh-${name}`, expires: 4_102_444_800_000 });
const claudeAccount = (name: string, index: number) => ({ name, store: "claude-cli", dirId: String(index + 1).repeat(32) });

/**
 * The engine on a temporary agent directory. Every path is given: without `credentials` and `authPath` the engine
 * opens the live auth.json, and without `agentDir` its pool state file. `refreshOnCreate: false` sends nothing.
 */
async function open(dir: string, credentials: Record<string, Record<string, unknown>>) {
	writeFileSync(join(dir, "auth.json"), JSON.stringify(credentials), { mode: 0o600 });
	const auth = engine.AuthStorage.create(join(dir, "auth.json"));
	const runtime = await engine.ModelRuntime.create({ agentDir: dir, authPath: join(dir, "auth.json"), credentials: auth, modelsPath: join(dir, "models.json"), refreshOnCreate: false });
	const adapter = PoolAdapter.from({ modelRuntime: runtime, authStorage: auth });
	if (!(adapter instanceof PoolAdapter)) throw new Error(adapter.unavailable);
	return { auth, runtime, adapter };
}

async function fixture(credentials: Record<string, Record<string, unknown>>) {
	const dir = mkdtempSync(join(tmpdir(), "omo-native-routing-"));
	dirs.push(dir);
	const { auth, runtime, adapter } = await open(dir, credentials);
	const store = new UsageStore(dir);
	const clock = { now: NOW };
	const pool = await (runtime as { loadCredentialPool(): Promise<NativePool> }).loadCredentialPool();
	return {
		adapter, store, clock,
		credential: async (provider: string) => await auth.read(provider) as Record<string, unknown>,
		route: (allowPinChange = false) => routeProviders({ store, pool: adapter, now: () => clock.now, neededPercent: () => 3 }, { allowPinChange }),
		/** The account the engine's own Codex rotation starts this session's next request on. */
		async codexPick(sessionId: string): Promise<string | undefined> {
			const attempts: string[] = [];
			const stream = pool.rotation.streamWithCredentialRotation({
				sources: { providerId: CODEX, credential: await auth.read(CODEX), env: () => undefined, repository: pool.repository, now: () => clock.now },
				affinityKey: sessionId,
				runAttempt: async function* (slot: NativeSlot) { attempts.push(slot.name); },
			});
			for await (const _event of stream) {
				// The attempt yields nothing: it only records the slot the pool chose.
			}
			return attempts[0];
		},
	};
}

function reading(provider: string, account: string, tier: AccountUsage["tier"], extra: Partial<AccountUsage> = {}): AccountUsage {
	return {
		provider, account, label: account, source: "subscription", tier, fetchedAt: NOW, subLimits: [], models: [],
		windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent: tier === "paid" || tier === "exhausted" ? 100 : 20, resetsAt: NOW + 48 * HOUR }],
		...extra,
	};
}

/** Two sessions the engine's own affinity ranks differently, so only a stored order (or a pin) can agree them. */
async function splitSessions(f: Awaited<ReturnType<typeof fixture>>): Promise<{ onA: string; onB: string }> {
	const picks = await Promise.all(Array.from({ length: 32 }, async (_unused, index) => [`session-${index}`, await f.codexPick(`session-${index}`)] as const));
	const onA = picks.find(([, account]) => account === "a")?.[0];
	const onB = picks.find(([, account]) => account === "b")?.[0];
	if (!onA || !onB) throw new Error("fixture needs sessions on both accounts");
	return { onA, onB };
}

const probeDir = mkdtempSync(join(tmpdir(), "omo-native-probe-"));
const ranksNatively = await open(probeDir, {}).then(({ adapter }) => adapter.ordersNatively).finally(() => rmSync(probeDir, { recursive: true, force: true }));

describe.skipIf(!ranksNatively)("account routing on an engine that ranks accounts itself", () => {
	test("the user's priority is written as the pool's order and decides the account, with no pin", async () => {
		const f = await fixture({ [CODEX]: { type: "oauth", accounts: [codexAccount("a"), codexAccount("b")] } });
		const { onA, onB } = await splitSessions(f);
		f.store.saveConfig({ accountPriority: { [CODEX]: ["b", "a"] } });
		f.store.mergeAccounts([reading(CODEX, "a", "included"), reading(CODEX, "b", "included")], NOW);
		const [report] = await f.route(true);
		expect(await f.credential(CODEX)).toMatchObject({ order: ["b", "a"] });
		expect(await f.credential(CODEX)).not.toHaveProperty("pinned");
		expect(await f.credential(CODEX)).not.toHaveProperty("accountPriority");
		expect([await f.codexPick(onA), await f.codexPick(onB)]).toEqual(["b", "b"]);
		expect(report).toMatchObject({ provider: CODEX, pin: "b", usable: ["b", "a"] });
		f.store.saveConfig({ accountPriority: { [CODEX]: ["a", "b"] } });
		await f.route(true);
		expect([await f.codexPick(onA), await f.codexPick(onB)]).toEqual(["a", "a"]);
	});

	test("the automatic pin an older engine needed is released; a manual pin stays and is respected", async () => {
		const automatic = await fixture({ [CODEX]: { type: "oauth", accounts: [codexAccount("a"), codexAccount("b")], pinned: "b", autoPin: "b", accountPriority: ["b", "a"] } });
		automatic.store.saveConfig({ accountPriority: { [CODEX]: ["a", "b"] } });
		automatic.store.mergeAccounts([reading(CODEX, "a", "included"), reading(CODEX, "b", "included")], NOW);
		const [released] = await automatic.route();
		expect(await automatic.credential(CODEX)).toEqual({ type: "oauth", accounts: [codexAccount("a"), codexAccount("b")], order: ["a", "b"] });
		expect(released).not.toHaveProperty("manualPin");
		expect(await automatic.codexPick("any-session")).toBe("a");

		// With no order of the user's own, the account that pin was draining stays first: releasing it moves nobody.
		const draining = await fixture({ [CODEX]: { type: "oauth", accounts: [codexAccount("a"), codexAccount("b")], pinned: "b", autoPin: "b" } });
		draining.store.saveRouting({ pins: { [CODEX]: { name: "b", setAt: NOW - HOUR } }, manualOverride: {}, cooled: {} });
		draining.store.mergeAccounts([reading(CODEX, "a", "included", { windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent: 20, resetsAt: NOW + HOUR }] }), reading(CODEX, "b", "included")], NOW);
		const [seeded] = await draining.route(true);
		expect(await draining.credential(CODEX)).toEqual({ type: "oauth", accounts: [codexAccount("a"), codexAccount("b")], order: ["b", "a"] });
		expect(seeded).toMatchObject({ pin: "b" });
		expect(seeded).not.toHaveProperty("switched");

		const manual = await fixture({ [CODEX]: { type: "oauth", accounts: [codexAccount("a"), codexAccount("b")], pinned: "b" } });
		manual.store.saveConfig({ accountPriority: { [CODEX]: ["a", "b"] } });
		manual.store.mergeAccounts([reading(CODEX, "a", "included"), reading(CODEX, "b", "included")], NOW);
		const [kept] = await manual.route(true);
		expect(await manual.credential(CODEX)).toMatchObject({ pinned: "b", order: ["a", "b"] });
		expect(kept).toMatchObject({ pin: "b", manualPin: "b" });
		expect(manual.store.routing().manualOverride[CODEX]).toMatchObject({ name: "b" });
		expect(await manual.codexPick("any-session")).toBe("b");
	});

	test("setting a priority ends a manual pin, which routing never replaces on this engine", async () => {
		const accounts = [codexAccount("a"), codexAccount("b")];
		const f = await fixture({ [CODEX]: { type: "oauth", accounts, pinned: "b" } });
		f.store.saveRouting({ pins: {}, manualOverride: { [CODEX]: { name: "b", since: NOW } }, cooled: {} });
		f.store.mergeAccounts([reading(CODEX, "a", "included"), reading(CODEX, "b", "included")], NOW);
		// Only the session UI is replaced; the action, the usage engine, the adapter and the pool are the real ones.
		const parts = { engine: new UsageEngine(f.store, f.adapter, () => f.clock.now), store: f.store, ledger: { scan: () => undefined } };
		const run = createUsageActions({ ready: () => parts, announce: () => undefined, refreshIdentity: async () => false, updateStatus: () => undefined, dashboard: () => ({}) } as unknown as UsageRuntime);
		await run("priority", { provider: CODEX, order: ["a", "b"] });
		expect(await f.credential(CODEX)).toEqual({ type: "oauth", accounts, order: ["a", "b"] });
		expect(f.store.routing().manualOverride).toEqual({});
		expect(await f.codexPick("any-session")).toBe("a");
	});

	test("a session keeps its account when the autopilot ranking changes, moves when the account is spent, and does not flip back", async () => {
		const f = await fixture({ [CODEX]: { type: "oauth", accounts: [codexAccount("a"), codexAccount("b")] } });
		const { onB } = await splitSessions(f);
		const resets = (a: number, b: number, tierA: AccountUsage["tier"] = "included") => f.store.mergeAccounts([
			reading(CODEX, "a", tierA, { fetchedAt: f.clock.now, windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent: tierA === "included" ? 20 : 100, resetsAt: f.clock.now + a * HOUR }] }),
			reading(CODEX, "b", "included", { fetchedAt: f.clock.now, windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent: 20, resetsAt: f.clock.now + b * HOUR }] }),
		], f.clock.now);
		resets(10, 50);
		await f.route(true);
		expect(await f.credential(CODEX)).toMatchObject({ order: ["a", "b"] });
		expect(await f.codexPick(onB)).toBe("a");

		// Autopilot now ranks b first, and another session starts new work: the live session stays on a.
		resets(50, 10);
		const [steady] = await f.route(true);
		expect(await f.credential(CODEX)).toMatchObject({ order: ["a", "b"] });
		expect(await f.credential(CODEX)).not.toHaveProperty("pinned");
		expect(steady).not.toHaveProperty("switched");
		expect(await f.codexPick(onB)).toBe("a");

		// a is spent: the block moves the session, and the order now drains b.
		resets(50, 10, "exhausted");
		const [moved] = await f.route();
		expect(moved).toMatchObject({ pin: "b", switched: true, switchedFrom: "a", usable: ["b"] });
		expect(await f.credential(CODEX)).toMatchObject({ order: ["b", "a"] });
		expect(await f.codexPick(onB)).toBe("b");

		// a has quota again and ranks first for autopilot: the session stays on b.
		f.clock.now += 51 * HOUR;
		resets(100, 200);
		const [back] = await f.route(true);
		expect(back?.actions.map((action) => [action.kind, action.name])).toEqual([]);
		expect(await f.credential(CODEX)).toMatchObject({ order: ["b", "a"] });
		expect(await f.codexPick(onB)).toBe("b");
	});

	test("included quota is used before paid credits, and an unknown reading does not admit them", async () => {
		const f = await fixture({ [CODEX]: { type: "oauth", accounts: [codexAccount("a"), codexAccount("b")] } });
		f.store.saveConfig({ accountPriority: { [CODEX]: ["a", "b"] } });
		const credits = { kind: "codex-credits" as const, enabled: true, usable: true, balance: 25 };
		f.store.mergeAccounts([reading(CODEX, "a", "paid", { credits }), reading(CODEX, "b", "included")], NOW);
		const [included] = await f.route();
		expect(included).toMatchObject({ usable: ["b"], pin: "b" });
		expect(included?.actions).toMatchObject([{ kind: "block", name: "a", reason: "prefer included quota over paid credits" }]);
		expect(await f.codexPick("session-1")).toBe("b");

		// b can no longer be read: nothing proves the included quota is spent, so a's credits stay closed.
		f.clock.now += 60_000;
		f.store.mergeAccounts([
			reading(CODEX, "a", "paid", { credits, fetchedAt: f.clock.now }),
			{ ...reading(CODEX, "b", "unknown", { fetchedAt: f.clock.now, windows: [] }), error: "usage endpoint returned HTTP 503" },
		], f.clock.now);
		const [unknown] = await f.route();
		expect(unknown).toMatchObject({ usable: ["b"] });
		expect(await f.codexPick("session-1")).toBe("b");
		expect((await f.adapter.slots(CODEX)).find((slot) => slot.name === "a")?.blockedUntil).toBeGreaterThan(f.clock.now);

		// Every reading is known and the included quota is spent everywhere: credits are the last resort.
		f.clock.now += 60_000;
		f.store.mergeAccounts([reading(CODEX, "a", "paid", { credits, fetchedAt: f.clock.now }), reading(CODEX, "b", "exhausted", { fetchedAt: f.clock.now })], f.clock.now);
		const [lastResort] = await f.route();
		expect(lastResort).toMatchObject({ usable: ["a"], pin: "a" });
		expect(await f.codexPick("session-1")).toBe("a");
	});

	test("the Claude lane ranks by the written order and keeps a session on its own account", async () => {
		const [selectAccount, listAccounts] = await Promise.all([
			native("extensions/builtin/anthropic-subscription/affinity.js", "selectAccount"),
			native("extensions/builtin/anthropic-subscription/accounts.js", "listAccounts"),
		]);
		const f = await fixture({ [CLAUDE]: { type: "oauth", accounts: [claudeAccount("a", 0), claudeAccount("b", 1)], pinned: "a", autoPin: "a" } });
		f.store.saveConfig({ accountPriority: { [CLAUDE]: ["b", "a"] } });
		f.store.mergeAccounts([reading(CLAUDE, "a", "included"), reading(CLAUDE, "b", "included")], NOW);
		await f.route(true);
		const credential = await f.credential(CLAUDE);
		expect(credential).toMatchObject({ order: ["b", "a"] });
		expect(credential).not.toHaveProperty("pinned");
		// The lane's own inputs: the stored pin and order, as its account pool reads them.
		const select = (sessionId: string, preferredAccount?: string): string => selectAccount(listAccounts(credential), {
			sessionId, now: NOW,
			...(credential.pinned === undefined ? {} : { pinnedAccount: credential.pinned }),
			...(credential.order === undefined ? {} : { accountOrder: credential.order }),
			...(preferredAccount === undefined ? {} : { preferredAccount }),
		}).name;
		expect(Array.from({ length: 8 }, (_unused, index) => select(`new-session-${index}`))).toEqual(Array(8).fill("b"));
		expect(select("live-session", "a")).toBe("a");
	});
});
