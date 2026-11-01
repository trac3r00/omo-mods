import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { streamWithCredentialRotation } = await qa.load("dist/core/credential-pool/rotation-stream.js");
const { classifyCredentialFailure } = await qa.load("dist/core/credential-pool/classify.js");

const quota = (used, credits = false) => ({
  rate_limit: { allowed: used < 100, limit_reached: used >= 100, primary_window: { used_percent: used } },
  credits: { has_credits: credits, balance: credits ? "100" : "0" },
});

test("current install selects included quota before pinned paid credit", async () => {
  const attempts = [];
  const sources = {
    providerId: "openai-codex",
    credential: { type: "oauth", pinned: "paid", accounts: ["paid", "included"].map(name => ({
      name, access: `fixture-${name}`, refresh: `fixture-refresh-${name}`, expires: 9e12,
    })) },
    env: () => undefined,
    now: () => 1_000_000,
    repository: {
      listSlots: async () => ({}),
      storedCredentialRevision: async (_provider, name) => name,
      mutateSlotState: async () => {},
    },
    getCodexUsage: async slot => quota(slot.name === "paid" ? 100 : 20, slot.name === "paid"),
  };
  for await (const event of streamWithCredentialRotation({
    sources, affinityKey: "restoration",
    runAttempt: async function* (slot) {
      attempts.push(slot.name);
      yield { type: "done" };
    },
  })) void event;
  assert.deepEqual(attempts, ["included"]);
});

test("another caller's live lease never authorizes paid usage", async () => {
  const lookedUp = [];
  let attempts = 0;
  const states = {
    included: {
      credentialRevision: "included", blockedUntil: 999_999, blockReason: "rate_limit",
      lease: { id: "other-caller", expiresAt: 2_000_000 },
    },
  };
  const sources = {
    providerId: "openai-codex",
    credential: { type: "oauth", pinned: "paid", accounts: ["paid", "included"].map(name => ({
      name, access: `fixture-${name}`, refresh: `fixture-refresh-${name}`, expires: 9e12,
    })) },
    env: () => undefined,
    now: () => 1_000_000,
    repository: {
      listSlots: async () => states,
      storedCredentialRevision: async (_provider, name) => name,
      mutateSlotState: async (_provider, _lane, name, fn) => { states[name] = fn(states[name]); },
    },
    getCodexUsage: async slot => {
      lookedUp.push(slot.name);
      return quota(slot.name === "paid" ? 100 : 20, slot.name === "paid");
    },
  };
  await assert.rejects(async () => {
    for await (const event of streamWithCredentialRotation({
      sources, runAttempt: async function* () { attempts++; yield { type: "done" }; },
    })) void event;
  }, /No credential slots available/);
  assert.equal(attempts, 0);
  assert.deepEqual(lookedUp.sort(), ["included", "paid"]);
});

test("new upstream pre-commit frames rotate with one start and no replay after a delta", async () => {
  for (const committed of [false, true]) {
    const attempts = [];
    const events = [];
    const states = {};
    const sources = {
      providerId: "fixture",
      credential: { type: "api_key", pinned: "first", accounts: [
        { name: "first", key: "fixture-first" }, { name: "second", key: "fixture-second" },
      ] },
      env: () => undefined,
      now: () => 1_000_000,
      repository: {
        listSlots: async () => states,
        storedCredentialRevision: async (_provider, name) => name,
        mutateSlotState: async (_provider, _lane, name, fn) => { states[name] = fn(states[name]); },
      },
    };
    for await (const event of streamWithCredentialRotation({
      sources,
      runAttempt: async function* (slot) {
        attempts.push(slot.name);
        yield { type: "start" };
        yield { type: "text_start" };
        if (slot.name === "first") {
          if (committed) yield { type: "text_delta", delta: "visible" };
          yield { type: "error", error: { errorMessage: "429 too many requests" } };
        } else yield { type: "done" };
      },
    })) events.push(event.type);
    assert.deepEqual(attempts, committed ? ["first"] : ["first", "second"]);
    assert.equal(events.filter(type => type === "start").length, 1);
    assert.equal(events.at(-1), committed ? "error" : "done");
  }
});

test("account-scoped 403 rotates while request and WebSocket faults keep upstream classification", () => {
  assert.equal(classifyCredentialFailure(Object.assign(new Error("model unavailable for account"), { status: 403 })).kind, "failover");
  assert.equal(classifyCredentialFailure(Object.assign(new Error("invalid model"), { status: 400 })).kind, "fail_request");
  assert.equal(classifyCredentialFailure(new Error("websocket closed 1008")).kind, "fail_request");
  assert.equal(classifyCredentialFailure(new Error("websocket closed 1006")).kind, "retry_same");
});
