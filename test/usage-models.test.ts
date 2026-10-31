import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Api, Model } from "@earendil-works/pi-ai";
import { blockedBy, blacklistConfigPath, parseBlacklistConfig, readBlacklistConfig, writeBlacklistConfig } from "../src/modules/model-blacklist/config.ts";
import { withGptContext } from "../src/modules/gpt-context/runtime.ts";
import { headroomPercent, planRouting } from "../src/modules/usage/policy.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";
import { StallWatch } from "../src/modules/control/stall.ts";
import { Dedupe, sendNtfy } from "../src/modules/notify/deliver.ts";

test("blacklist rule order permits scoped exceptions and later exclusions", () => {
	const rules = parseBlacklistConfig({ models: [" openai/* ", "!openai/gpt-6-*", "openai/gpt-6-pro"] }).models;
	expect(blockedBy("openai/gpt-5", rules)).toBe("openai/*");
	expect(blockedBy("openai/gpt-6-sol", rules)).toBeUndefined();
	expect(blockedBy("openai/gpt-6-pro", rules)).toBe("openai/gpt-6-pro");
	expect(blockedBy("other/gpt-5", rules)).toBeUndefined();
	expect(blockedBy("openai/GPT-6-sol", rules)).toBe("openai/*");
	expect(blockedBy("openai/gpt-4", ["openai/gpt-[34]"])).toBe("openai/gpt-[34]");
	expect(blockedBy("google/gemini", ["{openai,google}/*"])).toBe("{openai,google}/*");
});
test("blacklist storage roundtrips and fails closed on malformed configuration", () => {
	const dir = mkdtempSync(join(tmpdir(), "usage-models-"));
	try {
		expect(readBlacklistConfig(dir)).toEqual({ models: [] });
		const config = { models: ["openai/*", "!openai/gpt-6-sol"] };
		writeBlacklistConfig(dir, config);
		expect(readBlacklistConfig(dir)).toEqual(config);
		writeFileSync(blacklistConfigPath(dir), "{bad-json");
		expect(() => readBlacklistConfig(dir)).toThrow();
		for (const value of [null, [], { models: "openai/*" }, { models: ["!"] }, { models: ["gpt-6"] }, { models: [1] }]) expect(() => parseBlacklistConfig(value)).toThrow();
	} finally { rmSync(dir, { recursive: true, force: true }); }
});

function model(extra: Partial<Model<Api>> = {}): Model<Api> {
	return { provider: "openai", id: "gpt-6-sol", name: "fixture", api: "openai-responses", baseUrl: "https://api.openai.com/v1", input: ["text"], contextWindow: 272000, maxTokens: 128000, reasoning: true, cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, ...extra };
}
test.each(["gpt-5.4", "gpt-5.5-fast", "gpt-6-sol", "gpt-6.1-sol-ultrafast"])("verified API context increases only the input budget for %s", (id) => {
	const original = model({ id });
	expect(withGptContext(original)).toEqual({ ...original, contextWindow: 922000 });
	expect(original.contextWindow).toBe(272000);
});
test.each([
	{ provider: "chatgpt-subscription" }, { baseUrl: "https://fixture.invalid/v1" },
	{ id: "gpt-7" }, { upstreamModelId: "gpt-5.4-mini" }, { contextWindow: 1047576 },
] satisfies Partial<Model<Api>>[])("unverified routes and larger catalog budgets remain untouched: %j", (extra) => {
	const original = model(extra);
	expect(withGptContext(original)).toBe(original);
});

test.each(["last-resort", "never"] as const)("routing policy preserves paid-credit choice %s and native auth blocks", (paidPolicy) => {
	const now = 1000;
	const reading = (account: string, tier: AccountUsage["tier"]): AccountUsage => ({
		provider: "p", account, label: account, source: "subscription", tier, fetchedAt: now,
		windows: [{ id: "weekly", label: "week", kind: "weekly", usedPercent: 100, resetsAt: 6000 }],
		subLimits: [], models: [],
	});
	const paid = reading("paid", "paid");
	expect(headroomPercent(paid)).toBe(0);
	const plan = planRouting({
		provider: "p", paidPolicy, now, slots: [{ provider: "p", lane: "stored", name: "auth", blockReason: "auth_error" }, { provider: "p", lane: "stored", name: "paid" }],
		accounts: new Map([["auth", reading("auth", "included")], ["paid", paid]]),
		priority: ["auth", "paid"], owned: [], cooledUntil: new Map(), needPercent: 3, softBlockMs: 1000, staleAfterMs: 10000,
	});
	expect(plan.pin).toBe(paidPolicy === "never" ? undefined : "paid");
	expect(plan.usable).toEqual(paidPolicy === "never" ? [] : ["paid"]);
	expect(plan.actions.some((action) => action.name === "auth")).toBe(false);
});

test("watchdog rearms on progress and grants running tools their longer silence budget", () => {
	const watch = new StallWatch();
	watch.start(0);
	expect(watch.check(59999, 1)).toBeUndefined();
	expect(watch.check(60000, 1)).toEqual({ silentMs: 60000, inTool: false });
	expect(watch.check(60001, 1)).toBeUndefined();
	watch.toolStart(70000);
	expect(watch.check(249999, 1)).toBeUndefined();
	expect(watch.check(250000, 1)).toEqual({ silentMs: 180000, inTool: true });
	watch.settle();
	expect(watch.check(900000, 1)).toBeUndefined();
});
test("notification publishing preserves auth and structured alert values, and deduplicates by injected timestamps", async () => {
	let captured: unknown;
	const alert = { kind: "done" as const, title: "fixture-title", body: "fixture-body", at: 0, urgent: true };
	await sendNtfy({ server: "https://fixture.invalid/", topic: "topic", token: "fixture-token" }, alert, async (url, init) => {
		captured = { url, authorization: new Headers(init.headers).get("authorization"), body: JSON.parse(String(init.body)) };
		return Response.json({});
	});
	expect(captured).toEqual({ url: "https://fixture.invalid/", authorization: "Bearer fixture-token", body: { topic: "topic", title: alert.title, message: alert.body, priority: 4, tags: ["white_check_mark"] } });
	await expect(sendNtfy({ server: "https://fixture.invalid", topic: "topic" }, alert, async () => new Response("", { status: 403 }))).rejects.toThrow();
	const dedupe = new Dedupe(60000);
	expect([0, 30000, 91000].map((at) => dedupe.fresh({ ...alert, at }))).toEqual([true, false, true]);
});
