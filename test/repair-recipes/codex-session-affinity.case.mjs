import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { requestWithCredentialRotation } = await qa.load("dist/core/credential-pool/rotation-stream.js");

const INCLUDED = { rate_limit: { allowed: true, limit_reached: false, primary_window: { used_percent: 10 } } };
const PAID = {
  rate_limit: { allowed: true, limit_reached: true, primary_window: { used_percent: 100 } },
  credits: { has_credits: true, balance: "25" },
};

// omo-extension moves `pinned` and records the same name as `autoPin`; a pin set any other way
// (OmO's account command, a manual edit) leaves the two different.
function pool({ pinned, autoPin, accountPriority, model, usage = {} }) {
  let now = 1_000_000;
  const states = { stored: {}, env: {} };
  const selectionState = new Map();
  const sources = {
    providerId: "chatgpt-subscription", now: () => now,
    env: () => undefined,
    selectionState,
    ...(model === undefined ? {} : { model, modelId: model.id }),
    credential: { type: "oauth", pinned, ...(autoPin === undefined ? {} : { autoPin }), ...(accountPriority === undefined ? {} : { accountPriority }), accounts: ["a", "b", "c"].map(name => ({
      name, access: name, refresh: name, expires: 9e12,
    })) },
    getCodexUsage: async slot => usage[slot.name] ?? INCLUDED,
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
  };
  const attempts = async (sessionId, failing) => {
    const names = [];
    // ModelRuntime passes the session id as the affinity key, as here.
    await requestWithCredentialRotation({
      sources: { ...sources, sessionId },
      affinityKey: sessionId,
      runAttempt: async slot => {
        names.push(slot.name);
        if (slot.name === failing) throw new Error("401 unauthorized");
        return { ok: true };
      },
    });
    return names;
  };
  const request = async sessionId => (await attempts(sessionId)).at(-1);
  const repin = (fields) => { sources.credential = { ...sources.credential, ...fields }; };
  return { request, attempts, repin, states, now, usage, advance: (ms) => { now += ms; } };
}

test("an automatic pin move keeps a live session on its account and sends new sessions to the new pin", async () => {
  const { request, repin } = pool({ pinned: "a", autoPin: "a" });
  assert.equal(await request("live"), "a");
  repin({ pinned: "b", autoPin: "b" });
  assert.equal(await request("live"), "a", "the live session must keep its account and its prompt cache");
  assert.equal(await request("new"), "b");
});

test("a manual pin switches a live session immediately", async () => {
  const { request, repin } = pool({ pinned: "a", autoPin: "a" });
  assert.equal(await request("live"), "a");
  repin({ pinned: "c" });
  assert.equal(await request("live"), "c");
});

test("a session whose account became unusable hands over to the current pin", async () => {
  const { request, repin, states, now } = pool({ pinned: "a", autoPin: "a" });
  assert.equal(await request("live"), "a");
  repin({ pinned: "b", autoPin: "b" });
  states.stored.a = { credentialRevision: "a", blockedUntil: now + 60_000, blockReason: "rate_limit" };
  assert.equal(await request("live"), "b");
});

test("included quota still wins over a live session's paid-only account", async () => {
  const { request, repin, usage } = pool({ pinned: "a", autoPin: "a" });
  assert.equal(await request("live"), "a");
  usage.a = PAID;
  repin({ pinned: "b", autoPin: "b" });
  assert.equal(await request("live"), "b");
});

test("after the pinned account fails, failover follows accountPriority rather than session affinity", async () => {
  const run = (sessionId, accountPriority) => pool({ pinned: "a", autoPin: "a", accountPriority }).attempts(sessionId, "a");
  let sessionId;
  for (let n = 0; n < 200 && !sessionId; n++) {
    if ((await run(`priority-${n}`))[1] === "c") sessionId = `priority-${n}`;
  }
  assert.ok(sessionId, "need a session whose affinity order skips b");
  assert.deepEqual(await run(sessionId, ["a", "b", "c"]), ["a", "b"]);
});

const codexModel = (id) => ({ api: "openai-codex-responses", provider: "chatgpt-subscription", id, baseUrl: "https://chatgpt.com/backend-api" });
const MINUTE = 60_000;

test("a live session keeps its account while its prompt cache is warm and follows the automatic pin once it is cold", async () => {
  const { request, repin, advance } = pool({ pinned: "a", autoPin: "a", model: codexModel("gpt-5.6-sol") });
  assert.equal(await request("live"), "a");
  repin({ pinned: "b", autoPin: "b" });
  advance(29 * MINUTE);
  assert.equal(await request("live"), "a", "GPT-5.6 caches live 30 minutes after the last use");
  advance(31 * MINUTE);
  assert.equal(await request("live"), "b", "a cold cache costs nothing to leave");
});

test("an older model's 5-minute cache goes cold sooner", async () => {
  const { request, repin, advance } = pool({ pinned: "a", autoPin: "a", model: codexModel("gpt-5.4") });
  assert.equal(await request("live"), "a");
  repin({ pinned: "b", autoPin: "b" });
  advance(6 * MINUTE);
  assert.equal(await request("live"), "b");
});

test("without a known cache lifetime a live session stays on its account", async () => {
  const { request, repin, advance } = pool({ pinned: "a", autoPin: "a" });
  assert.equal(await request("live"), "a");
  repin({ pinned: "b", autoPin: "b" });
  advance(10 * 60 * MINUTE);
  assert.equal(await request("live"), "a");
});

test("without any pin a session stays on its own affinity account", async () => {
  const { request } = pool({ pinned: undefined });
  const first = await request("live");
  for (let i = 0; i < 3; i++) assert.equal(await request("live"), first);
});
