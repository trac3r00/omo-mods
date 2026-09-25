import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";

const root = process.env.SENPI_TEST_PACKAGE_ROOT;
assert.ok(root, "SENPI_TEST_PACKAGE_ROOT must point to the package under test");
const moduleUrl = (path) => new URL(path, pathToFileURL(`${root}/`));
const { admitCodexQuota } = await import(moduleUrl("dist/core/credential-pool/codex-quota.js"));
const { emitAccountSwitch, subscribeAccountSwitch } = await import(moduleUrl("dist/core/credential-pool/account-notices.js"));
const { ModelRuntime } = await import(moduleUrl("dist/core/model-runtime.js"));
const { AgentSession } = await import(moduleUrl("dist/core/agent-session.js"));

const now = 1_000_000;
const quota = (used, credits = false, allowed = used < 100) => ({
  rate_limit: { allowed, limit_reached: used >= 100, primary_window: { used_percent: used } },
  credits: { has_credits: credits, balance: credits ? "100" : "0" },
});
const available = (slots) => slots.filter((slot) =>
  slot.blockReason !== "auth_error" && slot.blockReason !== "account_disabled" &&
  !(slot.blockedUntil > now));

test("cooldown with remaining normal quota cannot authorize paid usage", async () => {
  const lookedUp = [];
  const slots = await admitCodexQuota({
    providerId: "openai-codex", now: () => now,
    getCodexUsage: async (slot) => {
      lookedUp.push(slot.name);
      return quota(slot.name === "cooling" ? 20 : 100, slot.name === "paid");
    },
  }, [
    { name: "cooling", lane: "stored", blockReason: "rate_limit", blockedUntil: now + 60_000 },
    { name: "paid", lane: "stored" },
  ]);
  assert.deepEqual(available(slots), []);
  assert.ok(lookedUp.includes("cooling"));
});

test("confirmed exhaustion of a cooled account still permits other available credits", async () => {
  const slots = await admitCodexQuota({
    providerId: "openai-codex", now: () => now,
    getCodexUsage: async (slot) => quota(100, slot.name === "paid"),
  }, [
    { name: "cooling", lane: "stored", blockReason: "rate_limit", blockedUntil: now + 60_000 },
    { name: "paid", lane: "stored" },
  ]);
  assert.deepEqual(available(slots).map((slot) => slot.name), ["paid"]);
  assert.ok(slots.find((slot) => slot.name === "cooling").blockedUntil > now);
});

test("an authentication-blocked account has unknown quota and cannot authorize paid usage", async () => {
  const slots = await admitCodexQuota({
    providerId: "openai-codex", now: () => now,
    getCodexUsage: async () => quota(100, true),
  }, [
    { name: "unknown", lane: "stored", blockReason: "auth_error" },
    { name: "paid", lane: "stored" },
  ]);
  assert.deepEqual(available(slots), []);
});

test("a denied account with nonexhausted quota cannot be treated as paid-only", async () => {
  const slots = await admitCodexQuota({
    providerId: "openai-codex", now: () => now,
    getCodexUsage: async () => quota(20, true, false),
  }, [{ name: "denied", lane: "stored" }]);
  assert.deepEqual(available(slots), []);
});

test("a throwing notice observer cannot interrupt routing or later observers", (t) => {
  const diagnostic = t.mock.method(console, "error", () => {});
  const events = [];
  const removeBad = subscribeAccountSwitch(() => { throw new Error("private observer failure"); });
  const removeGood = subscribeAccountSwitch((event) => events.push(event));
  t.after(() => { removeBad(); removeGood(); });
  const event = { type: "account_failover", provider: "openai-codex", from: "a", to: "b", reason: "quota_exhausted" };
  assert.doesNotThrow(() => emitAccountSwitch(event));
  assert.deepEqual(events, [event]);
  assert.equal(diagnostic.mock.callCount(), 1);
  assert.equal(JSON.stringify(diagnostic.mock.calls).includes("private observer failure"), false);
});

test("an explicit key equal to stored OAuth material still bypasses rotation", () => {
  const runtime = {
    credentials: { hasRuntimeApiKey: () => false },
    config: { getProvider: () => undefined },
    snapshot: { storedProviders: new Set(["openai-codex"]) },
  };
  assert.equal(ModelRuntime.prototype.couldRotateCredentials.call(runtime,
    { provider: "openai-codex", id: "test" }, { apiKey: "test-stored-key" }), false);
});

test("async observer rejection is isolated without delaying later observers", { timeout: 1000 }, async (t) => {
  const reported = Promise.withResolvers();
  const diagnostic = t.mock.method(console, "error", () => reported.resolve());
  const seen = [];
  const removeBad = subscribeAccountSwitch(async () => { throw new Error("private async failure"); });
  const removeGood = subscribeAccountSwitch((event) => seen.push(event.to));
  t.after(() => { removeBad(); removeGood(); });
  emitAccountSwitch({ type: "account_failover", provider: "openai-codex", from: "a", to: "b", reason: "quota_exhausted" });
  assert.deepEqual(seen, ["b"]);
  await reported.promise;
  assert.equal(diagnostic.mock.callCount(), 1);
  assert.equal(JSON.stringify(diagnostic.mock.calls).includes("private async failure"), false);
});

for (const mode of ["sync", "async", "self-unsubscribe"]) {
  test(`${mode} session observers cannot interrupt their peers`, { timeout: 1000 }, async (t) => {
    const reported = Promise.withResolvers();
    const diagnostic = t.mock.method(console, "error", () => reported.resolve());
    const seen = [];
    const session = {
      _logSessionEvent() {},
      _eventListeners: [
        () => {
          if (mode === "self-unsubscribe") session._eventListeners.shift();
          if (mode !== "async") throw new Error("private session failure");
          return Promise.reject(new Error("private session failure"));
        },
        (event) => seen.push(event.to),
      ],
    };
    AgentSession.prototype._emit.call(session, {
      type: "account_failover", provider: "openai-codex", from: "a", to: "b", reason: "quota_exhausted",
    });
    assert.deepEqual(seen, ["b"]);
    await reported.promise;
    assert.equal(diagnostic.mock.callCount(), 1);
    assert.equal(JSON.stringify(diagnostic.mock.calls).includes("private session failure"), false);
  });
}
