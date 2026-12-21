import { expect, onTestFinished, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UsageEngine } from "../src/modules/usage/engine.ts";
import { CODEX_PROVIDER, PoolAdapter } from "../src/modules/usage/pool.ts";
import { UsageStore } from "../src/modules/usage/store.ts";

const owned = { provider: CODEX_PROVIDER, lane: "stored", name: "a", blockedUntil: 200, reason: "quota", setAt: 50 };
const cooldown = { blockedUntil: 200, blockReason: "rate_limit", failureCount: 2 };
type Health = Partial<typeof cooldown>;

function fixture() {
	const dir = mkdtempSync(join(tmpdir(), "usage-release-"));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	const store = new UsageStore(dir);
	const slots = new Map<string, Health>();
	const unavailable = new Set<string>();
	const repository = {
		async mutateSlotState(provider: string, lane: string, name: string, update: (state?: Health) => Health | undefined) {
			if (provider !== CODEX_PROVIDER || lane !== "stored" || unavailable.has(name)) throw new Error("slot unavailable");
			const next = update(slots.get(name));
			if (next) slots.set(name, next);
			else slots.delete(name);
		},
	};
	const pool = PoolAdapter.from({
		modelRuntime: {
			loadCredentialPool: async () => ({ repository }),
			credentials: { read: async () => undefined },
			getAuth: async () => undefined,
		},
		authStorage: { modify: async () => undefined },
	});
	if (!(pool instanceof PoolAdapter)) throw new Error(pool.unavailable);
	return { engine: new UsageEngine(store, pool, () => 100), store, slots, unavailable };
}

test("releaseAll leaves a native replacement intact and clears only the matching deadline", async () => {
	const { engine, store, slots } = fixture();
	store.saveOwned([owned, { ...owned, name: "b" }]);
	const replacement = { ...cooldown, blockedUntil: 201 };
	slots.set("a", replacement);
	slots.set("b", cooldown);

	await engine.releaseAll();

	expect(slots.get("a")).toEqual({ ...cooldown, blockedUntil: 201 });
	expect(slots.get("b")).toEqual({ failureCount: 2 });
	expect(store.owned()).toEqual([]);
});

test("releaseAll retains only failed ownership for a later retry", async () => {
	const { engine, store, slots, unavailable } = fixture();
	store.saveOwned([owned, { ...owned, name: "b" }]);
	slots.set("a", cooldown);
	slots.set("b", cooldown);
	unavailable.add("a");

	expect(await engine.releaseAll()).toBe(1);
	expect(store.owned()).toEqual([owned]);
	expect(slots.get("b")).toEqual({ failureCount: 2 });
	expect(store.events()).toMatchObject([{ kind: "error", to: "a" }]);

	unavailable.clear();
	expect(await engine.releaseAll()).toBe(1);
	expect(slots.get("a")).toEqual({ failureCount: 2 });
	expect(store.owned()).toEqual([]);
});

test("releaseAll does not discard renewed ownership while the pool write is pending", async () => {
	const { engine, store, slots } = fixture();
	store.saveOwned([owned]);
	const renewed = { ...owned, blockedUntil: 300, setAt: 101 };
	const pending = engine.releaseAll();
	slots.set("a", { ...cooldown, blockedUntil: 300 });
	store.saveOwned([renewed]);

	await pending;

	expect(store.owned()).toEqual([renewed]);
	expect(slots.get("a")?.blockedUntil).toBe(300);
});

test("releaseAll cannot clear a native cooldown without a persisted deadline", async () => {
	const { engine, store, slots } = fixture();
	writeFileSync(store.path("owned-blocks.json"), JSON.stringify([{ ...owned, blockedUntil: undefined }]));
	slots.set("a", cooldown);

	expect(await engine.releaseAll()).toBe(0);
	expect(slots.get("a")?.blockedUntil).toBe(200);
});
