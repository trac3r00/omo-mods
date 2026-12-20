import { expect, test } from "bun:test";
import * as model from "../formal/subscription.tla.ts";
import { decideFallback } from "../src/modules/usage/subscription-fallback.ts";
import type { AccountUsage } from "../src/modules/usage/types.ts";

const now = 1_800_000_000_000;
const maxAgeMs = 180_000;
const readings = [
	{ tier: "included", fetchedAt: now, first: model.firstIncluded, second: model.secondIncluded },
	{ tier: "exhausted", fetchedAt: now, first: model.firstSpent, second: model.secondSpent },
	// Stale exhaustion is not proof, even though the stored tier still says exhausted.
	{ tier: "exhausted", fetchedAt: now - maxAgeMs - 1, first: model.firstUnproven, second: model.secondUnproven },
] as const;

function account(provider: string, name: string, reading: (typeof readings)[number]): AccountUsage {
	return {
		provider, account: name, label: name, source: "subscription",
		windows: [], subLimits: [], models: [], tier: reading.tier, fetchedAt: reading.fetchedAt,
	};
}

// Reach either starting lane through real decisions, regardless of the preceding case.
function selectLane(onApi: boolean): void {
	model.enableApi();
	if (onApi) {
		model.firstSpent();
		model.secondSpent();
	} else {
		model.firstIncluded();
		model.secondIncluded();
	}
	model.decide();
	expect(model.onApi).toBe(onApi);
}

test("one spent login cannot authorize API entry with unproven quota on the other", () => {
	selectLane(false);
	model.firstSpent();
	model.secondUnproven();
	model.decide();
	expect(model.onApi).toBe(false);
});

test.each([
	{ subscription: "chatgpt-subscription", api: "openai", id: "gpt-6-luna" },
	{ subscription: "anthropic-subscription", api: "anthropic-api", id: "claude-opus-5-5" },
])("$subscription agrees with the model for every two-login snapshot and starting lane", ({ subscription, api, id }) => {
	const from = { provider: subscription, id };
	const to = { provider: api, id };
	for (const onApi of [false, true]) {
		for (const ready of [false, true]) {
			for (const a of readings) {
				for (const b of readings) {
					selectLane(onApi);
					a.first();
					b.second();
					if (ready) model.enableApi();
					else model.disableApi();
					model.decide();

					const actual = decideFallback({
						model: onApi ? to : from,
						fallback: onApi ? { from, to, since: now } : undefined,
						accounts: [account(subscription, "a", a), account(subscription, "b", b)],
						modelReady: (provider, modelId) => ready && provider === api && modelId === id,
						preferSubscription: true, now, maxAgeMs,
					});
					const selected = model.onApi ? to : from;
					const context = JSON.stringify({ onApi, ready, a, b });
					expect(model.decision, context).toBe(actual.kind);
					expect(actual.kind === "stay" ? (onApi ? to : from) : actual.to, context).toEqual(selected);
					expect(model.fallbackRequiresProof(), context).toBe(true);
					expect(model.usableQuotaWinsAfterDecision(), context).toBe(true);
				}
			}
		}
	}
});
