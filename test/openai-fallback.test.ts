import { describe, expect, test } from "bun:test";
import { ApiFallbackRouter, decideFallback, subscriptionExhausted, type ApiFallback, type ModelRef } from "../src/modules/usage/openai-fallback.ts";
import type { UsageEvent } from "../src/modules/usage/store.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";

const NOW = 1_800_000_000_000;
const MAX_AGE = 180_000;
const codex = { provider: "chatgpt-subscription", id: "gpt-6-luna" };
const api = { provider: "openai", id: "gpt-6-luna" };

function reading(account: string, tier: AccountUsage["tier"], extra: Partial<AccountUsage> = {}): AccountUsage {
	return { provider: "chatgpt-subscription", account, label: account, source: "subscription", windows: [], subLimits: [], models: [], tier, fetchedAt: NOW - 1_000, ...extra };
}

const decide = (input: Partial<Parameters<typeof decideFallback>[0]>) =>
	decideFallback({ model: codex, fallback: undefined, accounts: [], apiModelReady: () => true, now: NOW, maxAgeMs: MAX_AGE, ...input });

describe("OpenAI API fallback decision", () => {
	test("falls back to the same model on the API when every ChatGPT login is exhausted", () => {
		const decision = decide({ accounts: [reading("a", "exhausted"), reading("b", "exhausted")] });
		expect(decision.kind).toBe("fallback");
		expect(decision.kind === "fallback" && decision.to).toEqual(api);
	});

	test("stays while any login still has quota or usable credits", () => {
		expect(decide({ accounts: [reading("a", "exhausted"), reading("b", "included")] }).kind).toBe("stay");
		expect(decide({ accounts: [reading("a", "exhausted"), reading("b", "paid")] }).kind).toBe("stay");
	});

	test("does not trust failed, stale or missing readings", () => {
		expect(subscriptionExhausted([], NOW, MAX_AGE)).toBe(false);
		expect(decide({ accounts: [reading("a", "exhausted", { error: "HTTP 500" })] }).kind).toBe("stay");
		expect(decide({ accounts: [reading("a", "exhausted", { refreshError: "timeout" })] }).kind).toBe("stay");
		expect(decide({ accounts: [reading("a", "exhausted", { fetchedAt: NOW - MAX_AGE - 1 })] }).kind).toBe("stay");
		expect(decide({ accounts: [reading("a", "exhausted"), reading("b", "unknown")] }).kind).toBe("stay");
	});

	test("stays with a reason when the API model or key is missing", () => {
		const decision = decide({ accounts: [reading("a", "exhausted")], apiModelReady: () => false });
		expect(decision).toEqual({ kind: "stay", reason: "no openai/gpt-6-luna model with a stored OpenAI API key" });
	});

	test("ignores models that are not on the ChatGPT subscription", () => {
		expect(decide({ model: { provider: "anthropic-subscription", id: "claude-opus-5-5" }, accounts: [reading("a", "exhausted")] }).kind).toBe("stay");
	});

	test("switches back once a ChatGPT login is usable again, and only from its own fallback", () => {
		const fallback: ApiFallback = { from: codex, to: api, since: NOW - 60_000 };
		expect(decide({ model: api, fallback, accounts: [reading("a", "exhausted")] }).kind).toBe("stay");
		const restore = decide({ model: api, fallback, accounts: [reading("a", "paid")] });
		expect(restore.kind).toBe("restore");
		expect(restore.kind === "restore" && restore.to).toEqual(codex);
		expect(decide({ model: api, fallback: undefined, accounts: [reading("a", "included")] }).kind).toBe("stay");
	});
});

describe("OpenAI API fallback router", () => {
	function harness(options: { apiKey?: boolean; setModelResult?: boolean } = {}) {
		let accounts: AccountUsage[] = [reading("a", "exhausted")];
		const events: UsageEvent[] = [];
		const notices: Array<[string, string]> = [];
		const selected: ModelRef[] = [];
		const catalog: ModelRef[] = [codex, api];
		const registry = {
			find: (provider: string, id: string) => catalog.find((m) => m.provider === provider && m.id === id),
			hasConfiguredAuth: (m: ModelRef) => m.provider !== "openai" || options.apiKey !== false,
		};
		const store = {
			snapshot: () => ({ accounts, steering: [], updatedAt: NOW }),
			config: () => ({ pollSeconds: 60 }),
			appendEvent: (event: UsageEvent) => void events.push(event),
		} as unknown as Parameters<ApiFallbackRouter<ModelRef>["follow"]>[0]["store"];
		const router: ApiFallbackRouter<ModelRef> = new ApiFallbackRouter(async (model) => {
			selected.push(model);
			// The host fires model_select inside setModel; the router's own switch must not end its claim.
			router.noteModelSelected("s1");
			return options.setModelResult ?? true;
		});
		const follow = (model: ModelRef) => router.follow({ sessionId: "s1", model, registry, store, notify: (m, l) => void notices.push([m, l]), now: NOW });
		return { router, follow, events, notices, selected, setAccounts: (next: AccountUsage[]) => { accounts = next; } };
	}

	test("switches to the API, records it, and switches back when ChatGPT recovers", async () => {
		const h = harness();
		expect(await h.follow(codex)).toBe(true);
		expect(h.selected).toEqual([api]);
		expect(h.router.tracking("s1")).toBe(true);
		expect(h.events.at(-1)).toMatchObject({ kind: "switch", from: "chatgpt-subscription/gpt-6-luna", to: "openai/gpt-6-luna" });
		expect(h.notices.at(-1)?.[1]).toBe("warning");

		expect(await h.follow(api)).toBe(false);
		h.setAccounts([reading("a", "included")]);
		expect(await h.follow(api)).toBe(true);
		expect(h.selected).toEqual([api, codex]);
		expect(h.router.tracking("s1")).toBe(false);
		expect(h.notices.at(-1)?.[1]).toBe("info");
	});

	test("a model the user picks ends the claim, so it is never switched back", async () => {
		const h = harness();
		await h.follow(codex);
		h.router.noteModelSelected("s1");
		h.setAccounts([reading("a", "included")]);
		expect(await h.follow(api)).toBe(false);
		expect(h.selected).toEqual([api]);
	});

	test("without an API key it warns once and stays", async () => {
		const h = harness({ apiKey: false });
		expect(await h.follow(codex)).toBe(false);
		expect(await h.follow(codex)).toBe(false);
		expect(h.selected).toEqual([]);
		expect(h.notices).toHaveLength(1);
	});

	test("a refused switch is logged and not tracked", async () => {
		const h = harness({ setModelResult: false });
		expect(await h.follow(codex)).toBe(false);
		expect(h.router.tracking("s1")).toBe(false);
		expect(h.events.at(-1)).toMatchObject({ kind: "error", to: "openai/gpt-6-luna" });
	});
});
