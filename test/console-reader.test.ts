import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API_CREDIT_READERS } from "../src/modules/usage/providers/api-credits.ts";
import {
	consoleBudgetFor,
	openCodePlanFor,
	parseAnthropicConsoleBilling,
	parseAnthropicConsoleKeySuffixes,
	parseOpenCodeConsolePlan,
	readConsoleCache,
	refreshConsoleCache,
} from "../src/modules/usage/providers/console.ts";

const NOW = Date.parse("2026-10-25T03:00:00Z");
const BILLING = `Credits
Example User
Example Org
Billing
Credit balance
$0.00
$200.00 promotional credit available
Spend limits
$0.00 spent
Resets Nov 1, 2026 (UTC)
0% used
Monthly spend limit
$200`;
const KEYS = `API keys
key-one
sk-ant-...AAAA
key-two
sk-ant-...BBBB
key-three
sk-ant-...CCCC`;
const OPENCODE = `Go Plus Subscription
Rolling usage
0% used`;
const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempCache(): string {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-console-reader-"));
	dirs.push(dir);
	return join(dir, "console-cache.json");
}

describe("Anthropic Console reader", () => {
	test("parses the organization cap, available credit, and spend without inventing a balance", () => {
		expect(parseAnthropicConsoleBilling(BILLING)).toMatchObject({
			available: 200,
			cash: 0,
			promotional: 200,
			cap: 200,
			spent: 0,
			percentUsed: 0,
			currency: "USD",
			organization: "Example Org",
		});
		expect(parseAnthropicConsoleBilling(BILLING).resetsAt).toBeGreaterThan(NOW);
	});

	test("masks the key list to suffixes and matches only the key in that Console organization", async () => {
		const path = tempCache();
		const pages: string[] = [];
		const cache = await refreshConsoleCache(path, {
			force: true,
			now: NOW,
			readPages: async (requested) => {
				pages.push(...requested.map((page) => page.url));
				return [BILLING, KEYS, OPENCODE];
			},
		});
		expect(pages).toHaveLength(3);
		expect(parseAnthropicConsoleKeySuffixes(KEYS)).toEqual(["AAAA", "BBBB", "CCCC"]);
		expect(consoleBudgetFor(cache, "sk-ant-...BBBB")).toMatchObject({
			available: 200,
			cap: 200,
			spent: 0,
			percentUsed: 0,
			organization: "Example Org",
			source: "anthropic-console",
		});
		expect(consoleBudgetFor(cache, "sk-ant-...bgAA")).toBeUndefined();
		expect(openCodePlanFor(cache)?.plan).toBe("Go Plus");
		expect(readConsoleCache(path)).toEqual(cache);
	});

	test("a background read reuses the cache instead of opening a browser", async () => {
		const path = tempCache();
		const cache = await refreshConsoleCache(path, {
			force: true,
			now: NOW,
			readPages: async () => [BILLING, KEYS, OPENCODE],
		});
		let reads = 0;
		const reused = await refreshConsoleCache(path, {
			readPages: async () => {
				reads++;
				return [BILLING, KEYS, OPENCODE];
			},
		});
		expect(reads).toBe(0);
		expect(reused).toEqual(cache);
	});

	test("the Anthropic API reader attaches the Console budget only to the matching key", async () => {
		const path = tempCache();
		await refreshConsoleCache(path, { force: true, now: NOW, readPages: async () => [BILLING, KEYS, OPENCODE] });
		const reader = API_CREDIT_READERS.find((item) => item.provider === "anthropic");
		if (!reader) throw new Error("missing Anthropic API reader");
		const matching = await reader.read("sk-ant-...BBBB", undefined, { cachePath: path });
		expect(matching.console).toMatchObject({ available: 200, cap: 200, organization: "Example Org" });
		expect(matching.tier).toBe("included");
		const other = await reader.read("sk-ant-...bgAA", undefined, { cachePath: path });
		expect(other.console).toBeUndefined();
		expect(other.tier).toBe("unknown");
		expect(other.error).toContain("Console key not found in Example Org");
	});

	test("a failed page preserves the last good section and records the failure", async () => {
		const path = tempCache();
		await refreshConsoleCache(path, { force: true, now: NOW, readPages: async () => [BILLING, KEYS, OPENCODE] });
		const next = await refreshConsoleCache(path, {
			force: true,
			now: NOW + 1,
			readPages: async () => [BILLING, KEYS, "No subscription"],
		});
		expect(next.anthropic?.fetchedAt).toBe(NOW + 1);
		expect(next.opencodeGo?.plan).toBe("Go Plus");
		expect(next.opencodeGo?.fetchedAt).toBe(NOW);
		expect(next.errors).toContain("OpenCode Console did not show a Go subscription");
	});
});

describe("OpenCode Console plan", () => {
	test("reads the real plan label instead of hardcoding lowercase go", () => {
		expect(parseOpenCodeConsolePlan(OPENCODE)).toBe("Go Plus");
		expect(parseOpenCodeConsolePlan("Go Subscription\nRolling usage")).toBe("Go");
		expect(parseOpenCodeConsolePlan("No subscription")).toBeUndefined();
	});
});
