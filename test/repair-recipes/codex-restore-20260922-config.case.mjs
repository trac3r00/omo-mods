import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { ModelRuntime } = await qa.load("dist/core/model-runtime.js");
const { RetryFallbackController } = await qa.load("dist/core/retry-fallback/controller.js");
const { SelectorCooldowns } = await qa.load("dist/core/retry-fallback/cooldown.js");
const { classifyRateLimitedWait } = await qa.load("dist/core/retry-fallback/hint-policy.js");
const { runCredentialFailover } = await qa.load("dist/core/credential-pool/failover.js");
const { classifyCredentialFailure } = await qa.load("dist/core/credential-pool/classify.js");
const { streamWithCredentialRotation } = await qa.load("dist/core/credential-pool/rotation-stream.js");

const runtime = await ModelRuntime.create({ refreshOnCreate: false, allowModelNetwork: false });
const astra = runtime.getModel("chatgpt-subscription", "gpt-6-astra");
const sol = runtime.getModel("chatgpt-subscription", "gpt-5.6-sol");
const pro = runtime.getModel("openrouter", "deepseek/deepseek-v4-pro-0813");
const selector = (model) => `${model.provider}/${model.id}`;

function fallbackFixture() {
  let now = 1_000_000;
  let current = { model: astra, thinkingLevel: "xhigh" };
  const cooldowns = new SelectorCooldowns(() => now, () => 0);
  const switches = [];
  const registry = [astra, sol, pro];
  const controller = new RetryFallbackController({
    getSettings: () => ({
      modelFallback: true,
      chains: {
        [selector(astra)]: [
          `${selector(sol)}:medium`,
          `${selector(pro)}:max`,
        ],
      },
    }),
    registry: {
      find: (provider, id) => registry.find((m) => m.provider === provider && m.id === id),
      getAll: () => registry,
    },
    cooldowns,
    logger: { info() {}, debug() {} },
    switchModel: async (model, thinkingLevel) => {
      current = { model, thinkingLevel };
      switches.push(selector(model));
    },
    emit() {},
    getCurrentSelector: () => current,
    isAuthAvailable: () => true,
  });
  return { controller, cooldowns, switches, advance: (ms) => { now += ms; } };
}

test("model fallback skips a cooled-down candidate", async () => {
  const f = fallbackFixture();
  f.cooldowns.note(selector(sol), { retryAfterMs: 60_000 });
  assert.equal(await f.controller.tryFallback("transient", { retryAfterMs: 60_000 }), true);
  assert.deepEqual(f.switches, [selector(pro)]);
  assert.equal(await f.controller.maybeRestorePrimary("cooldown-expiry"), false);
});

test("billing fallback cannot return to exhausted primary after cooldown or compaction", async () => {
  const f = fallbackFixture();
  assert.equal(await f.controller.tryFallback("billing", { errorMessage: "insufficient_quota" }), true);
  f.advance(24 * 60 * 60_000);
  assert.equal(f.controller.notifyCompactionApplied(), false);
  assert.equal(await f.controller.maybeRestorePrimary("cooldown-expiry"), false);
  // One switch and never back to the primary. Since senpi 2026.9.29 (omo#8296) an account-wide limit
  // takes another provider's rung first: the target is pro there, sol before.
  assert.equal(f.switches.length, 1);
  assert.ok([selector(sol), selector(pro)].includes(f.switches[0]), f.switches[0]);
});

test("never-revert policy does not retry a recovered primary automatically", async () => {
  const f = fallbackFixture();
  await f.controller.tryFallback("transient", { retryAfterMs: 1_000 });
  f.advance(2_000);

  assert.equal(await f.controller.maybeRestorePrimary("never"), false);
});

test("positive quota reset hints never schedule an early probe", () => {
  for (const hint of [1, 1_000, 30_000, 3_600_000, 86_400_000]) {
    assert.equal(classifyRateLimitedWait(hint, {
      hintedWaitCapMs: 0,
      probeBackMaxMs: 1,
    }), "tier3-fallback-only");
  }
});

test("credential failover skips cooldown and exhausted accounts even when pinned", async () => {
  const attempts = [];
  const now = 1_000_000;
  const slots = [
    { name: "cooling", pinned: true, blockedUntil: now + 60_000 },
    { name: "exhausted", blockReason: "account_disabled" },
    { name: "ready" },
  ];
  const stream = runCredentialFailover({
    now: () => now,
    listSlots: async () => slots,
    select: (candidates) => candidates.find((s) => s.pinned) ?? candidates[0],
    runAttempt: async function* (slot) {
      attempts.push(slot.name);
      yield "ok";
    },
    isCommittedOutput: () => true,
    persistBlock: async () => assert.fail("No healthy account should be blocked"),
  });
  for await (const event of stream) assert.equal(event, "ok");
  assert.deepEqual(attempts, ["ready"]);
});

test("quota failure rotates all remaining accounts at most once without waiting", async () => {
  const attempts = [];
  const slots = [{ name: "first", pinned: true }, { name: "second" }, { name: "third" }];
  const stream = runCredentialFailover({
    now: () => 1_000_000,
    listSlots: async () => slots,
    select: (candidates) => candidates.find((s) => s.pinned) ?? candidates[0],
    runAttempt: async function* (slot) {
      attempts.push(slot.name);
      if (slot.name !== "third") throw new Error("429 insufficient_quota");
      yield "ok";
    },
    isCommittedOutput: () => true,
    persistBlock: async (slot, block) => { slot.blockReason = block.reason; },
  });
  for await (const event of stream) assert.equal(event, "ok");
  assert.deepEqual(attempts, ["first", "second", "third"]);
  assert.equal(slots[0].blockReason, "account_disabled");
});

test("an entirely blocked account pool makes zero provider requests", async () => {
  let calls = 0;
  const stream = runCredentialFailover({
    now: () => 1_000_000,
    listSlots: async () => [
      { name: "cooling", blockedUntil: 1_060_000 },
      { name: "exhausted", blockReason: "account_disabled" },
    ],
    select: (candidates) => candidates[0],
    runAttempt: async function* () { calls++; yield "unexpected"; },
    isCommittedOutput: () => true,
    persistBlock: async () => {},
  });
  await assert.rejects(async () => { for await (const event of stream) void event; },
    /No credential slots available/);

  assert.equal(calls, 0);
});

test("typed 429 triggers account failover with a cooldown", () => {
  const error = Object.assign(new Error("rate limit"), { status: 429 });
  const action = classifyCredentialFailure(error);
  assert.equal(action.kind, "failover");
  assert.equal(action.block.reason, "rate_limit");
  assert.ok(action.block.cooldownMs > 0);
});

test("Codex friendly usage-limit errors rotate accounts until the advertised reset", () => {
  const action = classifyCredentialFailure(new Error(
    "You have hit your ChatGPT usage limit (pro plan). Try again in ~180 min.",
  ));
  assert.equal(action.kind, "failover");
  assert.equal(action.block.reason, "rate_limit");
  assert.ok(action.block.cooldownMs >= 180 * 60_000);
});

async function runQuotaScenario(usage, rotation = streamWithCredentialRotation) {
  const attempts = [];
  const states = {};
  const sources = {
    providerId: "openai-codex",
    credential: {
      type: "oauth",
      pinned: "credited",
      accounts: ["exhausted", "credited", "included"].map((name) => ({
        name, access: `test-${name}`, refresh: `test-refresh-${name}`, expires: 9e12,
      })),
    },
    env: () => undefined,
    now: () => 1_000_000,
    repository: {
      listSlots: async () => states,
      storedCredentialRevision: async (_provider, name) => name,
      mutateSlotState: async (_provider, _lane, name, fn) => { states[name] = fn(states[name]); },
    },
    getCodexUsage: async (slot) => usage[slot.name],
  };
  for await (const event of rotation({
    sources,
    affinityKey: "deterministic-test",
    runAttempt: async function* (slot) {
      attempts.push(slot.name);
      yield { type: "start" };
      yield { type: "done" };
    },
  })) void event;
  return attempts;
}

const quota = (used, credits = false) => ({
  rate_limit: {
    allowed: used < 100,
    limit_reached: used >= 100,
    primary_window: { used_percent: used, reset_at: 2000 },
  },
  credits: { has_credits: credits, unlimited: false, balance: credits ? "1000" : "0" },
});

test("Codex ignores an exhausted account and a paid pin while included quota exists", async () => {
  assert.deepEqual(await runQuotaScenario({
    exhausted: quota(100),
    credited: quota(100, true),
    included: quota(2),
  }), ["included"]);
});


test("Codex uses existing extra credits after every included quota is exhausted", async () => {
  assert.deepEqual(await runQuotaScenario({
    exhausted: quota(100),
    credited: quota(100, true),
    included: quota(100),
  }), ["credited"]);
});

test("Codex makes no generation request when all quotas and credits are exhausted", async () => {
  await assert.rejects(runQuotaScenario({
    exhausted: quota(100),
    credited: quota(100),
    included: quota(100),
  }), /No credential slots available/);
});

test("the installed CLI bundle also selects included quota before a paid pin", async () => {
  const bundled = await import(qa.chunk("rotation-stream-"));
  assert.deepEqual(await runQuotaScenario({
    exhausted: quota(100),
    credited: quota(100, true),
    included: quota(2),
  }, bundled.streamWithCredentialRotation), ["included"]);
});

test("unverifiable quota cannot authorize a paid request", async () => {
  await assert.rejects(runQuotaScenario({
    exhausted: quota(100),
    credited: quota(100, true),
    included: { rate_limit: { allowed: true } },
  }), /No credential slots available/);
});

test("a pinned credited account keeps priority while it still has included quota", async () => {
  assert.deepEqual(await runQuotaScenario({
    exhausted: quota(100),
    credited: quota(12, true),
    included: quota(2),
  }), ["credited"]);
});

test("one invalid quota response does not block another account's included quota", async () => {
  assert.deepEqual(await runQuotaScenario({
    exhausted: null,
    credited: quota(100, true),
    included: quota(2),
  }), ["included"]);
});
