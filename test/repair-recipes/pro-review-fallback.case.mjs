import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { lazyStream } = await qa.load("node_modules/@earendil-works/pi-ai/dist/index.js");
const { streamInternalModel } = await qa.load("dist/core/internal-model-request.js");
const { SelectorCooldowns } = await qa.load("dist/core/retry-fallback/cooldown.js");
const { emitAccountSwitch, subscribeAccountSwitch } = await qa.load("dist/core/credential-pool/account-notices.js");

const primary = {
  provider: "chatgpt-subscription", id: "primary", name: "Primary", api: "openai-codex-responses",
  input: ["text"], reasoning: false, contextWindow: 100000, maxTokens: 1024,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const secondary = { ...primary, provider: "other", id: "secondary", name: "Secondary" };
const context = { messages: [{ role: "user", content: "Test", timestamp: 1 }] };
const settings = { getRetryFallbackSettings: () => ({
  modelFallback: true, chains: { "chatgpt-subscription/primary": ["other/secondary"] },
  revertPolicy: "never",
}) };
function fixture({ failPrimary = false, committed = false, cooldowns } = {}) {
  const attempts = [];
  const runtime = {
    isUsingOAuth: () => true,
    hasConfiguredAuth: () => true,
    isFallbackEligible: () => true,
    getModels: () => [primary, secondary],
    getModel: (provider, id) => [primary, secondary].find(m => m.provider === provider && m.id === id),
    streamSimple(model) {
      attempts.push(model.provider);
      const failure = failPrimary && model === primary;
      const message = {
        role: "assistant", provider: model.provider, model: model.id, api: model.api,
        timestamp: 1, content: [{ type: "text", text: failure ? "" : "OK" }],
        stopReason: failure ? "error" : "stop",
        ...(failure ? { errorMessage: "provider overloaded" } : {}),
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      };
      return lazyStream(model, async () => (async function* () {
        yield { type: "start", partial: message };
        yield { type: "text_start", contentIndex: 0, partial: message };
        if (!failure || committed) {
          yield { type: "text_delta", contentIndex: 0, delta: "visible", partial: message };
        }
        yield failure
          ? { type: "error", reason: "error", error: message }
          : { type: "done", reason: "stop", message };
      })());
    },
  };
  return {
    attempts,
    run: () => streamInternalModel(runtime, primary, context, {}, {
      settings, cooldowns, agentDir: qa.fixture("pro-review-fallback-20260922-state"),
    }),
  };
}

test("announcement-only failure falls back with one outward stream start", async () => {
  const f = fixture({ failPrimary: true });
  const events = [];
  for await (const event of f.run()) events.push(event);
  assert.deepEqual(f.attempts, ["chatgpt-subscription", "other"]);
  assert.equal(events.filter(event => event.type === "start").length, 1);
  assert.equal(events.at(-1).message.provider, "other");
});

test("a visible delta prevents auxiliary fallback and replay", async () => {
  const f = fixture({ failPrimary: true, committed: true });
  const events = [];
  for await (const event of f.run()) events.push(event);
  assert.deepEqual(f.attempts, ["chatgpt-subscription"]);
  assert.equal(events.at(-1).type, "error");
});

for (const duration of [60_000, 3_600_000]) {
  test(`observing a ${duration} ms cooldown preserves its original deadline`, async () => {
    let now = 0;
    const cooldowns = new SelectorCooldowns(() => now, () => 0);
    cooldowns.note("chatgpt-subscription/primary", { retryAfterMs: duration });
    const f = fixture({ cooldowns });
    for (now of [10_000, 20_000]) {
      assert.equal((await f.run().result()).provider, "other");
    }
    now = duration - 1;
    assert.equal(cooldowns.isSuppressed("chatgpt-subscription/primary"), true);
    now = duration;
    assert.equal(cooldowns.isSuppressed("chatgpt-subscription/primary"), false);
    assert.equal((await f.run().result()).provider, "chatgpt-subscription");
    assert.deepEqual(f.attempts, ["other", "other", "chatgpt-subscription"]);
  });
}

test("global notice mutation cannot retarget a later session observer", (t) => {
  t.mock.method(console, "error", () => {});
  const seen = [];
  const removeMutation = subscribeAccountSwitch(event => { event.sessionId = "unrelated"; });
  const removeTarget = subscribeAccountSwitch(event => {
    if (event.sessionId === "target") seen.push(event.to);
  });
  const removeUnrelated = subscribeAccountSwitch(event => {
    if (event.sessionId === "unrelated") seen.push("wrong-session");
  });
  t.after(() => { removeMutation(); removeTarget(); removeUnrelated(); });
  emitAccountSwitch({
    type: "account_failover", provider: "chatgpt-subscription", from: "a", to: "b",
    reason: "quota", sessionId: "target",
  });
  assert.deepEqual(seen, ["b"]);
});

test("session observer mutation cannot contaminate later transport data", (t) => {
  t.mock.method(console, "error", () => {});
  const notice = {
    type: "account_failover", provider: "chatgpt-subscription", from: "a", to: "b",
    reason: "quota", sessionId: "target", source: "title",
  };
  const seen = [];
  emitAccountSwitch({ ...notice, apiKey: "synthetic-unallowed-input" }, [
    event => { event.to = "wrong"; },
    event => { event.apiKey = "synthetic-secret"; },
    event => seen.push(event),
  ]);
  assert.deepEqual(seen, [notice]);
});

test("notice formatting excludes terminal controls and email-shaped aliases", () => {
  const seen = [];
  emitAccountSwitch({
    type: "account_failover",
    provider: "openai-codex\u001b[31m",
    from: "person@example.test",
    to: "ready\nforged",
    reason: "quota\r\nforged",
    sessionId: "target",
  }, [event => seen.push(event)]);
  assert.equal(JSON.stringify(seen).includes("\u001b"), false);
  assert.equal(JSON.stringify(seen).includes("\n"), false);
  assert.equal(JSON.stringify(seen).includes("\r"), false);
  assert.equal(JSON.stringify(seen).includes("@"), false);
});
