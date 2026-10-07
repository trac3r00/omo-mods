import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UsageStore } from "../src/modules/usage/store.ts";
import { renderClock } from "../src/modules/dashboard/render.ts";
import { readSetupState } from "../src/modules/console/state.ts";

const strip = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, "");
const row = (provider: string, account = "default") => ({ provider, account, label: provider, source: "api" as const, windows: [], subLimits: [], models: [], tier: "included" as const, fetchedAt: 0 });

test("a refresh that covers a provider drops accounts it no longer returns (logout), others stay", () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-logout-"));
	try {
		const store = new UsageStore(dir);
		store.mergeAccounts([row("vercel-ai-gateway"), row("openrouter"), row("zai")], 1);
		const next = store.mergeAccounts([row("openrouter")], 2, new Set(["vercel-ai-gateway", "openrouter"]));
		expect(next.accounts.map((a) => a.provider).sort()).toEqual(["openrouter", "zai"]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("providers signed in through the environment are listed with the accounts", () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-envprov-"));
	try {
		const agentDir = join(dir, "agent"), dataDir = join(agentDir, "omo-mods");
		mkdirSync(join(dataDir, "usage"), { recursive: true });
		writeFileSync(join(agentDir, "auth.json"), JSON.stringify({ openrouter: { type: "api_key", key: "x" } }));
		writeFileSync(join(dataDir, "usage", "models.json"), JSON.stringify({ "zai/glm": { provider: "zai", available: true }, "gone/m": { provider: "gone", available: false } }));
		const state = readSetupState({ agentDir, home: dir, dataDir, moduleInfo: [] });
		expect(state.providers.map((p) => `${p.id}:${p.type}`)).toEqual(["openrouter:api_key", "zai:env"]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("the clock shows when the session last ran, or that a turn is running", () => {
	const now = Date.UTC(2026, 9, 6, 15, 0, 0);
	const last = strip(renderClock({ now, lastRunAt: now - 3 * 60_000, timeZone: "UTC" }, 60, 4).join("\n"));
	expect(last).toContain("last run 3m");
	expect(strip(renderClock({ now, running: true, lastRunAt: now }, 60, 4).join("\n"))).toContain("running now");
	expect(strip(renderClock({ now }, 60, 4).join("\n"))).toContain("no run yet");
});
