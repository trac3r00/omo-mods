import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dayKey, emptyPerf } from "../src/modules/usage/analytics.ts";
import { renderDashboard } from "../src/modules/usage/render.ts";
import { UsageStore } from "../src/modules/usage/store.ts";
import { buildDashboard } from "../src/modules/usage/view.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("multiple Anthropic API keys are separate rows with shared spend", () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-anthropic-api-multi-"));
	dirs.push(dir);
	const now = Date.parse("2026-10-25T03:00:00Z");
	const store = new UsageStore(dir);
	store.saveModels({ "anthropic/claude": { provider: "anthropic", id: "claude", available: true, firstSeen: now, lastSeen: now } });
	store.saveConfig({ spendCap: { monthlyUsd: 200 } });
	const analytics = {
		hourly: {},
		projects: {},
		sessions: {},
		models: { [dayKey(now)]: { "anthropic/claude": { ...emptyPerf(), requests: 1, cost: 3.9 } } },
	};
	const error = "Per-key usage requires an Anthropic Admin API key; showing shared local spend";
	store.mergeAccounts([
		{ provider: "anthropic", account: "default", label: "Anthropic API · default", source: "api", windows: [], subLimits: [], models: [], tier: "unknown", fetchedAt: now, error },
		{ provider: "anthropic", account: "login-2", label: "Anthropic API · login-2", source: "api", windows: [], subLimits: [], models: [], tier: "unknown", fetchedAt: now, error },
	], now);
	const state = buildDashboard({ store, ledgerDays: {}, steeringAvailable: true, analytics, now });
	const rows = state.api.filter((account) => account.provider === "anthropic");
	expect(rows.map((account) => account.label)).toEqual(["Anthropic API · default", "Anthropic API · login-2"]);
	expect(rows.every((account) => account.localSpend?.shared === true)).toBe(true);
	expect(rows.every((account) => account.credits === undefined)).toBe(true);
	expect(state.apiGroups).toEqual([expect.objectContaining({
		title: "Anthropic API",
		provider: "anthropic",
		accounts: expect.arrayContaining([expect.objectContaining({ account: "default" }), expect.objectContaining({ account: "login-2" })]),
	})]);
});

test("Anthropic API rows are grouped and show the Console cap only on login-2", () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-anthropic-api-console-"));
	dirs.push(dir);
	const now = Date.parse("2026-10-25T03:00:00Z");
	const store = new UsageStore(dir);
	store.mergeAccounts([
		{
			provider: "anthropic", account: "default", label: "Anthropic API · default", source: "api",
			windows: [], subLimits: [], models: [], tier: "unknown", fetchedAt: now,
			error: "Per-key usage requires an Anthropic Admin API key; showing shared local spend",
		},
		{
			provider: "anthropic", account: "login-2", label: "Anthropic API · login-2", source: "api",
			windows: [], subLimits: [], models: [], tier: "included", fetchedAt: now,
			console: {
				available: 200, cap: 200, spent: 0, percentUsed: 0, currency: "USD",
				organization: "Example Org", fetchedAt: now, source: "anthropic-console",
			},
		},
	], now);
	const state = buildDashboard({ store, ledgerDays: {}, steeringAvailable: true, now });
	expect(state.apiGroups).toHaveLength(1);
	expect(state.apiGroups?.[0]?.accounts.map((account) => account.account)).toEqual(["default", "login-2"]);
	const plain = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
	const text = renderDashboard(state, 180, plain, { keyHints: false, steeringNote: false }).join("\n");
	expect(text).toContain("Anthropic API");
	expect(text).toContain("login-2");
	expect(text).toContain("$200 available");
	expect(text).toContain("$200 cap");
	expect(text).toContain("Example Org");
	expect(text).not.toContain("Anthropic API · login-2");
});

test("Anthropic API spend is shown from OmO records with the shared cap and no invented balance", () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-anthropic-api-"));
	dirs.push(dir);
	const now = Date.parse("2026-10-25T03:00:00Z");
	const store = new UsageStore(dir);
	store.saveModels({ "anthropic/claude": { provider: "anthropic", id: "claude", available: true, firstSeen: now, lastSeen: now } });
	store.saveConfig({ spendCap: { monthlyUsd: 200 } });
	const analytics = {
		hourly: {},
		projects: {},
		sessions: {},
		models: { [dayKey(now)]: { "anthropic/claude": { ...emptyPerf(), requests: 1, cost: 3.9 } } },
	};
	const state = buildDashboard({ store, ledgerDays: {}, steeringAvailable: true, analytics, now });
	const row = state.api.find((account) => account.provider === "anthropic");
	expect(row).toMatchObject({
		label: "Anthropic API",
		spend: { monthly: 3.9, currency: "USD" },
		localSpend: { today: 3.9, month: 3.9, monthlyCap: 200 },
	});
	expect(row?.credits).toBeUndefined();
});
