import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { RetryFallbackController } = await qa.load("dist/core/retry-fallback/controller.js");
const { SelectorCooldowns } = await qa.load("dist/core/retry-fallback/cooldown.js");
const { usageLimitScope } = await qa.load("dist/core/retry-fallback/usage-limit.js");
const { streamInternalModel } = await qa.load("dist/core/internal-model-request.js");
const { lazyStream } = await qa.load("node_modules/@earendil-works/pi-ai/dist/index.js");
const primary = {
  provider: "chatgpt-subscription", id: "primary", name: "Primary", api: "openai-codex-responses",
  reasoning: true, input: ["text"], contextWindow: 100000, maxTokens: 1024,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const sibling = { ...primary, id: "sibling" };
const alternate = { ...primary, provider: "other", id: "alternate" };
const selector = model => `${model.provider}/${model.id}`;
const chain = [selector(sibling), selector(alternate)];

function fixture(entries = chain) {
  let now = 1000;
  let revision = "before";
  let current = { model: primary, thinkingLevel: "high" };
  const cooldowns = new SelectorCooldowns(() => now, () => 0);
  const models = [primary, sibling, alternate];
  const switches = [];
  const controller = new RetryFallbackController({
    getSettings: () => ({ modelFallback: true, chains: { [selector(primary)]: entries } }),
    registry: { getAll: () => models, find: (provider, id) => models.find(m => m.provider === provider && m.id === id) },
    cooldowns, getCurrentSelector: () => current, isAuthAvailable: () => true,
    recoveryRevision: async () => revision, emit() {}, logger: { info() {}, debug() {} },
    switchModel: async (model, thinkingLevel) => { current = { model, thinkingLevel }; switches.push(current); },
  });
  return { controller, cooldowns, models, switches, advance: ms => { now += ms; }, recover: () => { revision = "after"; } };
}

test("entitlement falls through to a sibling model without spending the provider", async () => {
  const f = fixture();
  assert.equal(usageLimitScope("usage_not_included"), "model");
  assert.equal(await f.controller.tryFallback("billing", { errorMessage: "usage_not_included" }), true);
  assert.equal(f.controller.isProviderSpent(primary.provider), false);
  assert.equal(f.switches[0].model, sibling);
  f.recover();
  assert.equal(await f.controller.maybeRestorePrimary("cooldown-expiry"), true);
  assert.equal(f.switches.at(-1).model, primary);
});

test("account exhaustion skips sibling models and recovers the base selector", async () => {
  const f = fixture();
  const failure = { errorMessage: "You've hit your usage limit", retryAfterMs: 86_400_000 };
  assert.equal(await f.controller.tryFallback("hard-error", failure), true);
  assert.equal(f.controller.isProviderSpent(primary.provider), true);
  assert.equal(f.switches[0].model, alternate);
  assert.equal(f.cooldowns.isSuppressed(selector(primary)), true);
  assert.equal(f.cooldowns.isSuppressed(`${selector(primary)}:high`), false);
  f.recover();
  assert.equal(await f.controller.maybeRestorePrimary("cooldown-expiry"), true);
  assert.equal(f.controller.isProviderSpent(primary.provider), false);
});

test("provider recovery does not erase a request-specific thinking-rung cooldown", async () => {
  const f = fixture();
  assert.equal(await f.controller.tryFallback("hard-error", { errorMessage: "unsupported thinking level", retryAfterMs: 60_000 }), true);
  f.recover();
  assert.equal(await f.controller.maybeRestorePrimary("cooldown-expiry"), false);
  assert.equal(f.cooldowns.isSuppressed(`${selector(primary)}:high`), true);
  f.advance(60_000);
  assert.equal(await f.controller.maybeRestorePrimary("cooldown-expiry"), true);
});

test("internal same-model fallback applies and shares the native thinking-rung cooldown", async () => {
  let now = 1000;
  const cooldowns = new SelectorCooldowns(() => now, () => 0);
  const attempts = [];
  const runtime = {
    getModel: (provider, id) => provider === primary.provider && id === primary.id ? primary : undefined,
    getModels: () => [primary], isUsingOAuth: () => false,
    isFallbackEligible: () => true, hasConfiguredAuth: () => true,
    streamSimple(model, _context, options) {
      attempts.push(options.reasoning);
      const failed = options.reasoning === "high";
      const message = {
        role: "assistant", provider: model.provider, model: model.id, api: model.api,
        timestamp: 1, content: [], stopReason: failed ? "error" : "stop",
        ...(failed ? { errorMessage: "unsupported thinking level" } : {}),
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      };
      return lazyStream(model, async () => (async function* () {
        yield failed ? { type: "error", reason: "error", error: message } : { type: "done", reason: "stop", message };
      })());
    },
  };
  const config = {
    cooldowns, agentDir: qa.fixture("native-rung"),
    settings: { getRetryFallbackSettings: () => ({
      modelFallback: true, chains: { [selector(primary)]: [`${selector(primary)}:off`] },
    }) },
  };
  const run = () => streamInternalModel(runtime, primary, { messages: [] }, { reasoning: "high" }, config).result();
  assert.equal((await run()).stopReason, "stop");
  assert.equal(cooldowns.isSuppressed(`${selector(primary)}:high`), true);
  assert.equal(cooldowns.isSuppressed(selector(primary)), false);
  assert.equal((await run()).stopReason, "stop");
  assert.deepEqual(attempts, ["high", "off", "off"]);
  now += 5 * 60_000;
  assert.equal((await run()).stopReason, "stop");
  assert.deepEqual(attempts, ["high", "off", "off", "high", "off"]);
});
