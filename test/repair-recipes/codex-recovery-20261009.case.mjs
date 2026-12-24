import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { RECIPES } from "../../src/modules/repair/catalog.ts";

const HELPER = "dist/core/retry-fallback/provider-recovery.js";
const engineVersion = JSON.parse(readFileSync(qa.enginePath("package.json"), "utf8")).version;
const carried = RECIPES.some((recipe) => recipe.engineVersion === engineVersion && recipe.files.some((file) => file.path === HELPER));
const skip = carried ? false : `the ${engineVersion} recipe does not carry the revoked-token and session-recovery repairs`;
const { ModelRuntime } = await qa.load("dist/core/model-runtime.js");
const { RetryFallbackController } = await qa.load("dist/core/retry-fallback/controller.js");
const { SelectorCooldowns } = await qa.load("dist/core/retry-fallback/cooldown.js");
const { classifyCredentialFailure } = await qa.load("dist/core/credential-pool/classify.js");
const { requestWithCredentialRotation } = await qa.load("dist/core/credential-pool/rotation-stream.js");
const { providerRecoveryRevision } = carried ? await qa.load(HELPER) : {};

const INVALIDATED = "Encountered invalidated oauth token for user, failing request";

test("a statusless invalidated OAuth token is an auth fault that fails over", { skip }, () => {
  assert.deepEqual(classifyCredentialFailure(new Error(INVALIDATED)), { kind: "failover", block: { reason: "auth_error" } });
  assert.deepEqual(classifyCredentialFailure(new Error("Your access token was revoked")), { kind: "failover", block: { reason: "auth_error" } });
  assert.deepEqual(classifyCredentialFailure(new Error("maximum context length is 400000 tokens")), { kind: "fail_request" });
});

test("a pinned account with an invalidated token hands the request to a sibling account", { skip }, async () => {
  const states = { stored: {}, env: {} };
  const attempted = [];
  const result = await requestWithCredentialRotation({
    sources: {
      providerId: "chatgpt-subscription", now: () => 1_000_000, env: () => undefined, sessionId: "live",
      credential: { type: "oauth", pinned: "minseo", accounts: ["minseo", "spare"].map(name => ({ name, access: name, refresh: name, expires: 9e12 })) },
      getCodexUsage: async () => ({ rate_limit: { allowed: true, limit_reached: false, primary_window: { used_percent: 1 } } }),
      repository: {
        listSlots: async (_provider, id) => structuredClone(states[id]),
        storedCredentialRevision: async (_provider, name) => name,
        envCredentialRevision: async (_env, key) => key,
        mutateSlotState: async (_provider, id, name, fn) => {
          const next = fn(structuredClone(states[id][name]));
          if (next === undefined) delete states[id][name];
          else states[id][name] = next;
          return next;
        },
      },
    },
    affinityKey: "live",
    runAttempt: async slot => {
      attempted.push(slot.name);
      if (slot.name === "minseo") throw new Error(INVALIDATED);
      return { ok: slot.name };
    },
  });
  assert.deepEqual(attempted, ["minseo", "spare"]);
  assert.deepEqual(result, { ok: "spare" });
  assert.equal(states.stored.minseo?.blockReason, "auth_error");
});

const runtime = await ModelRuntime.create({ refreshOnCreate: false, allowModelNetwork: false });
const astra = runtime.getModel("chatgpt-subscription", "gpt-6-astra");
const pro = runtime.getModel("openrouter", "deepseek/deepseek-v4-pro-0813");
const selector = (model) => `${model.provider}/${model.id}`;

function fallbackFixture() {
  let now = 1_000_000;
  let revision = "before";
  let current = { model: astra, thinkingLevel: "high" };
  const cooldowns = new SelectorCooldowns(() => now, () => 0);
  const switches = [];
  const registry = [astra, pro];
  const controller = new RetryFallbackController({
    getSettings: () => ({ modelFallback: true, chains: { [selector(astra)]: [`${selector(pro)}:high`] } }),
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
    recoveryRevision: async (provider) => (provider === astra.provider ? revision : "other"),
  });
  return { controller, switches, advance: (ms) => { now += ms; }, change: (next) => { revision = next; } };
}

test("a billing pin holds until the original provider changes, then the session returns to it", { skip }, async () => {
  const f = fallbackFixture();
  assert.equal(await f.controller.tryFallback("billing", { errorMessage: "usage_limit_reached" }), true);
  f.advance(24 * 60 * 60_000);
  assert.equal(await f.controller.maybeRestorePrimary("cooldown-expiry"), false, "no evidence of recovery yet");
  f.change("after re-login");
  assert.equal(await f.controller.maybeRestorePrimary("cooldown-expiry"), true);
  assert.deepEqual(f.switches, [selector(pro), selector(astra)]);
});

test("an account usage limit with a far reset releases as soon as its provider recovers", { skip }, async () => {
  const f = fallbackFixture();
  const failure = { errorMessage: "You've hit your usage limit", retryAfterMs: 3 * 24 * 60 * 60_000 };
  assert.equal(await f.controller.tryFallback("hard-error", failure), true);
  f.advance(60 * 60_000);
  assert.equal(await f.controller.maybeRestorePrimary("cooldown-expiry"), false);
  f.change("limit reset early");
  assert.equal(await f.controller.maybeRestorePrimary("cooldown-expiry"), true);
  assert.deepEqual(f.switches, [selector(pro), selector(astra)]);
});

test("a refusal pin is about the conversation and survives a provider change", { skip }, async () => {
  const f = fallbackFixture();
  assert.equal(await f.controller.tryFallback("refusal", { errorMessage: "refused" }), true);
  f.change("after re-login");
  assert.equal(await f.controller.maybeRestorePrimary("cooldown-expiry"), false);
  assert.deepEqual(f.switches, [selector(pro)]);
});

test("the recovery revision tracks credentials and live blocks, not bookkeeping", { skip }, async () => {
  let credential = { type: "oauth", pinned: "a", accounts: [{ name: "a", access: "1" }] };
  const slots = { a: { blockedUntil: Date.now() + 60_000, blockReason: "rate_limit", lastSuccessAt: 1 } };
  const fake = {
    credentials: { read: async () => credential },
    loadCredentialPool: async () => ({ repository: { listSlots: async () => structuredClone(slots) } }),
  };
  const blocked = await providerRecoveryRevision(fake, "chatgpt-subscription");
  slots.a.lastSuccessAt = 2;
  assert.equal(await providerRecoveryRevision(fake, "chatgpt-subscription"), blocked);
  slots.a.blockedUntil = Date.now() - 1;
  const expired = await providerRecoveryRevision(fake, "chatgpt-subscription");
  assert.notEqual(expired, blocked);
  credential = { ...credential, accounts: [{ name: "a", access: "2" }] };
  assert.notEqual(await providerRecoveryRevision(fake, "chatgpt-subscription"), expired);
  assert.equal(await providerRecoveryRevision({ credentials: { read: async () => { throw new Error("busy"); } } }, "x"), undefined);
});

test("every session copy wires the recovery revision and releases before the pin check", { skip }, () => {
  const core = readFileSync(qa.enginePath("dist/core/agent-session.js"), "utf8");
  assert.match(core, /recoveryRevision: \(provider\) => providerRecoveryRevision\(this\._modelRuntime, provider\)/);
  const chunks = join(qa.root, "dist/bundle/chunks");
  const sessions = readdirSync(chunks).map(name => readFileSync(join(chunks, name), "utf8"))
    .filter(text => /async maybeRestorePrimary\(revertPolicy(?:,boundary="turn")?\)\{/.test(text));
  assert.equal(sessions.length, 2, "the main chunk and the session worker");
  for (const text of sessions) {
    assert.match(text, /recoveryRevision:provider=>providerRecoveryRevision\(this\._modelRuntime,provider\)/);
    assert.match(text, /await releaseOnProviderRecovery\(this,state\d*\),state\d*\.pinned\)\)return!1;/);
    assert.match(text, /import \{ providerRecoveryRevision, releaseOnProviderRecovery \} from "\.\.\/\.\.\/core\/retry-fallback\/provider-recovery\.js";/);
  }
});
