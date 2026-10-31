import { afterEach, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { collectTasks } from "../src/modules/activity/collect.ts";
import { quotaSummaryLines } from "../src/modules/dashboard/render.ts";
import { renderDashboard } from "../src/modules/usage/render.ts";
import { UsageStore } from "../src/modules/usage/store.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";
import { buildDashboard, statusLine } from "../src/modules/usage/view.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-views-"));
	dirs.push(dir);
	return dir;
}

const NOW = Date.parse("2026-09-23T08:00:00Z");

function codex(account: string, used: number, tier: AccountUsage["tier"]): AccountUsage {
	return {
		provider: "chatgpt-subscription",
		account,
		label: account,
		source: "subscription",
		plan: "pro",
		windows: [{ id: "primary", label: "Weekly", kind: "weekly", usedPercent: used, resetsAt: NOW + 86_400_000 }],
		subLimits: [],
		models: [],
		tier,
		fetchedAt: NOW,
	};
}

function seededStore(): UsageStore {
	const store = new UsageStore(tmp());
	store.mergeAccounts([codex("default", 100, "exhausted"), codex("login-3", 9, "included")], NOW);
	store.saveSnapshot({
		...store.snapshot(),
		steering: [{ provider: "chatgpt-subscription", at: NOW, actions: [], notes: [], usable: ["login-3"], pin: "login-3", pinReason: "highest-priority account with enough quota for the next run", needPercent: 3 }],
	});
	return store;
}

describe("usage views", () => {
	test("obsolete managed Anthropic models do not create API usage cards", () => {
		const store = seededStore();
		store.saveModels({ opus: { provider: "anthropic-api", id: "claude-opus-5-5", available: true, firstSeen: NOW, lastSeen: NOW } });
		store.saveConfig({ spendCap: { monthlyUsd: 200 } });
		const state = buildDashboard({ store, ledgerDays: {}, steeringAvailable: true, now: NOW });
		expect(state.api.some((entry) => entry.provider === "anthropic-api")).toBe(false);
	});
	test("a stale routing pin is not identified as the account used by this session", () => {
		const state = buildDashboard({ store: seededStore(), ledgerDays: {}, steeringAvailable: true, now: NOW });
		expect(state.providers[0]?.accounts.some((account) => account.active)).toBe(false);
		expect(state.providers[0]?.pinObserved).toBe(false);
	});

	test("session selection wins over a different provider-wide native pin", () => {
		const state = buildDashboard({
			store: seededStore(), ledgerDays: {}, steeringAvailable: true, now: NOW,
			identity: { "chatgpt-subscription": { lastUsed: "default", pin: "login-3" } },
		});
		expect(state.providers[0]?.accounts.find((account) => account.active)?.account).toBe("default");
		expect(state.providers[0]?.pin).toBe("login-3");
		expect(state.providers[0]?.pinObserved).toBe(true);
	});

	test("native account membership replaces stale rows before a quota refresh completes", () => {
		const state = buildDashboard({
			store: seededStore(), ledgerDays: {}, steeringAvailable: true, now: NOW,
			identity: { "chatgpt-subscription": { accounts: [{ name: "login-3", label: "Renamed account" }, { name: "new-account" }] } },
		});
		expect(state.providers[0]?.accounts.map((account) => account.account)).toEqual(["login-3", "new-account"]);
		expect(state.providers[0]?.accounts[0]).toMatchObject({ label: "Renamed account", windows: [{ usedPercent: 9 }] });
		expect(state.providers[0]?.accounts[1]).toMatchObject({ tier: "unknown", windows: [] });
	});

	test("removing the final native account removes cached quota rows", () => {
		const state = buildDashboard({
			store: seededStore(), ledgerDays: {}, steeringAvailable: true, now: NOW,
			identity: { "chatgpt-subscription": { accounts: [] } },
		});
		expect(state.providers).toEqual([]);
	});

	test("shows only available configured API providers without inventing credit balances", () => {
		const store = seededStore();
		store.saveModels({
			"opengateway/model": { provider: "opengateway", id: "model", firstSeen: NOW, lastSeen: NOW, available: true },
			"unused/model": { provider: "unused", id: "model", firstSeen: NOW, lastSeen: NOW, available: false },
			"openrouter/model": { provider: "openrouter", id: "model", firstSeen: NOW, lastSeen: NOW, available: true },
			"zai/glm": { provider: "zai", id: "glm", firstSeen: NOW, lastSeen: NOW, available: true },
		});
		store.mergeAccounts([{
			provider: "openrouter", account: "default", label: "OpenRouter", source: "api",
			windows: [], subLimits: [], models: [], tier: "included", fetchedAt: NOW,
			credits: { kind: "api-balance", enabled: true, usable: true, balance: 12 },
		}], NOW);
		const state = buildDashboard({ store, ledgerDays: {}, steeringAvailable: true, now: NOW });
		expect(state.api.map(({ provider }) => provider)).toEqual(["openrouter", "opengateway"]);
		const gateway = state.api.find(({ provider }) => provider === "opengateway");
		expect(gateway).toMatchObject({ label: "OpenGateway", tier: "unknown" });
		expect(gateway?.error).toContain("https://opengateway.ai/billing");
		expect(gateway?.credits).toBeUndefined();
		const plain = { fg: (_c: string, t: string) => t, bold: (t: string) => t };
		expect(renderDashboard(state, 100, plain).join("\n")).toContain("OpenGateway");
		expect(renderDashboard(state, 100, plain).join("\n")).toContain("https://opengateway.ai/billing");
	});

	test("an OpenAI API reading is its own row in /usage and the Quota pane", () => {
		const store = seededStore();
		store.mergeAccounts([{
			provider: "openai", account: "default", label: "OpenAI API", source: "api",
			windows: [], subLimits: [], models: [], tier: "included", fetchedAt: NOW,
			spend: { daily: 1.5, monthly: 42, currency: "USD" },
		}], NOW);
		const state = buildDashboard({ store, ledgerDays: {}, steeringAvailable: true, now: NOW });
		expect(state.api.find(({ provider }) => provider === "openai")).toMatchObject({ label: "OpenAI API", tier: "included" });
		const plain = { fg: (_c: string, t: string) => t, bold: (t: string) => t };
		expect(renderDashboard(state, 100, plain).join("\n")).toContain("OpenAI API");
		const pane = quotaSummaryLines({ providers: state.providers, api: state.api }, 60, NOW).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
		expect(pane).toContain("OpenAI API");
	});

	test("status line names the account in use, its headroom, and how many accounts still have quota", () => {
		const state = buildDashboard({ store: seededStore(), ledgerDays: {}, steeringAvailable: true, identity: { "chatgpt-subscription": { lastUsed: "login-3", pin: "login-3" } }, now: NOW });
		expect(statusLine(state)).toBe("⛁ codex last login-3 91% 1/2");
	});

	test("the terminal dashboard shows tiers, the active marker and the routing reason", () => {
		const plain = { fg: (_c: string, t: string) => t, bold: (t: string) => t };
		const lines = renderDashboard(buildDashboard({ store: seededStore(), ledgerDays: {}, steeringAvailable: true, identity: { "chatgpt-subscription": { lastUsed: "login-3", pin: "login-3" } }, now: NOW }), 100, plain, { keyHints: false, steeringNote: false });
		const text = lines.join("\n");
		expect(text).toContain("▸ login-3");
		expect(text).toContain("exhausted");
		expect(text).toContain("↳ highest-priority account with enough quota for the next run");
		expect(text).not.toContain("esc close");
		expect(lines.every((l) => [...l].length <= 100)).toBe(true);
	});

	test("shows unverified account-routing state without warning for patched routing", () => {
		const plain = { fg: (_c: string, t: string) => t, bold: (t: string) => t };
		const render = (repairState: "unsupported" | "patched") => renderDashboard(
			buildDashboard({ store: seededStore(), ledgerDays: {}, steeringAvailable: true, repairState, now: NOW }),
			180,
			plain,
			{ keyHints: false, steeringNote: false },
		).join("\n");
		expect(render("unsupported")).toContain("unsupported");
		expect(render("patched")).not.toContain("unsupported");
	});

	test("the store keeps the newest reading per account and caps the event log", () => {
		const store = seededStore();
		store.mergeAccounts([codex("login-3", 20, "included")], NOW + 1);
		expect(store.snapshot().accounts.find((a) => a.account === "login-3")?.windows[0]?.usedPercent).toBe(20);
		for (let i = 0; i < 1_200; i++) store.appendEvent({ at: i, kind: "block", reason: "x".repeat(500) });
		expect(store.events(5_000).length).toBeLessThanOrEqual(1_200);
		expect(store.events(1)[0]?.at).toBe(1_199);
	});
});

describe("activity task records", () => {
	test("keeps running work and recent finishes, hides old finishes, sorts running first", () => {
		const dir = tmp();
		const write = (id: string, status: string, updated: string) =>
			writeFileSync(join(dir, `${id}.json`), JSON.stringify({ task_id: id, status, name: id, task_summary: id, updated_at: updated }));
		write("old-done", "completed", "2026-09-22T01:00:00Z");
		write("recent-done", "completed", "2026-09-23T07:30:00Z");
		write("live", "running", "2026-09-23T07:59:00Z");
		writeFileSync(join(dir, "broken.json"), "{");
		expect(collectTasks(NOW, dir).map((t) => `${t.id}:${t.state}`)).toEqual(["live:running", "recent-done:done"]);
	});
});


describe("CLI", () => {
	test("runs under plain node and prints usage JSON and help", async () => {
		const agentDir = tmp();
		const env = { ...process.env, OMO_CODING_AGENT_DIR: agentDir, HERDR_ENV: "" };
		const run = promisify(execFile);
		const options = { cwd: join(import.meta.dir, ".."), env, encoding: "utf8" as const, timeout: 20_000 };
		const [json, help, timer] = await Promise.all([
			run("node", ["bin/omo-mods.ts", "usage", "json"], options),
			run("node", ["bin/omo-mods.ts", "--help"], options),
			run("node", ["bin/omo-mods.ts", "timer"], options),
		]);
		expect(JSON.parse(json.stdout).providers).toEqual([]);
		expect(help.stdout).toContain("omo-mods timer");
		expect(timer.stdout).toContain("no timer running");
	}, 25_000);
});
