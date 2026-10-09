import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PoolAdapter } from "../src/modules/usage/pool.ts";
import { routeProviders } from "../src/modules/usage/routing.ts";
import { UsageStore } from "../src/modules/usage/store.ts";
import type { SlotView, SteeringAction } from "../src/modules/usage/types.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fakePool(slots: Record<string, SlotView[]>) {
	const pins: string[] = [];
	const applied: SteeringAction[] = [];
	const pool = {
		slots: async (provider: string) => slots[provider] ?? [],
		setPin: async (provider: string, name: string) => {
			pins.push(`${provider}:${name}`);
		},
		apply: async (action: SteeringAction) => {
			applied.push(action);
		},
	} as unknown as PoolAdapter;
	return { pool, pins, applied };
}

describe("routeProviders", () => {
	test("never pins or blocks a provider with a single account, whatever its pin state", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-routing-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		const { pool, pins, applied } = fakePool({ "anthropic-subscription": [{ provider: "anthropic-subscription", lane: "stored", name: "default", pinned: true }] });
		const reports = await routeProviders({ store, pool, now: () => 1_000, neededPercent: () => 3 }, { allowPinChange: true });
		expect(pins).toEqual([]);
		expect(applied).toEqual([]);
		expect(reports).toEqual([{ provider: "anthropic-subscription", at: 1_000, actions: [], notes: [], usable: ["default"], pin: "default", pinReason: "only one account; nothing to route" }]);
		expect(store.events()).toEqual([]);
	});

	test("a manual pin whose account was replaced by a re-login no longer pauses priority routing", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-routing-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		store.saveRouting({ pins: {}, manualOverride: { "chatgpt-subscription": { name: "default", since: 500 } }, cooled: {} });
		const { pool, pins } = fakePool({ "chatgpt-subscription": [
			{ provider: "chatgpt-subscription", lane: "stored", name: "login-3" },
			{ provider: "chatgpt-subscription", lane: "stored", name: "login-4" },
		] });
		const [report] = await routeProviders({ store, pool, now: () => 1_000, neededPercent: () => 3 }, { allowPinChange: false });
		expect(store.routing().manualOverride).toEqual({});
		expect(report?.manualPin).toBeUndefined();
		expect(pins).toHaveLength(1);
		expect(store.events()[0]).toMatchObject({ kind: "manual", to: "default", reason: "manual pin no longer in place; priority routing resumed" });
	});

	test("a manual override follows a pin replaced outside omo-mods", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-routing-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		store.saveRouting({ pins: {}, manualOverride: { "chatgpt-subscription": { name: "a", since: 500 } }, cooled: {} });
		const { pool, pins } = fakePool({ "chatgpt-subscription": [
			{ provider: "chatgpt-subscription", lane: "stored", name: "a" },
			{ provider: "chatgpt-subscription", lane: "stored", name: "b", pinned: true },
		] });
		const [report] = await routeProviders({ store, pool, now: () => 1_000, neededPercent: () => 3 }, { allowPinChange: true });
		expect(store.routing().manualOverride).toEqual({ "chatgpt-subscription": { name: "b", since: 1_000 } });
		expect(report?.manualPin).toBe("b");
		expect(pins).toEqual([]);
	});

	test("steering off means observe only", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-routing-"));
		dirs.push(dir);
		const store = new UsageStore(dir);
		store.saveConfig({ steering: false });
		const { pool, pins } = fakePool({ "chatgpt-subscription": [{ provider: "chatgpt-subscription", lane: "stored", name: "a" }, { provider: "chatgpt-subscription", lane: "stored", name: "b" }] });
		expect(await routeProviders({ store, pool, now: () => 1_000, neededPercent: () => 3 }, { allowPinChange: true })).toEqual([]);
		expect(pins).toEqual([]);
	});
});
