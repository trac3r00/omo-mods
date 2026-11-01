import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { listRotationSlots, requestWithCredentialRotation } = await qa.load("dist/core/credential-pool/rotation-stream.js");

function fixture(lane) {
  let now = 1_000_000;
  const states = { stored: {}, env: {} };
  for (const name of ["a", "b"]) states[lane][name] = {
    credentialRevision: name, blockedUntil: now - 1, blockReason: "rate_limit",
  };
  const sources = {
    providerId: "chatgpt-subscription", now: () => now,
    policy: { affinity: false },
    env: () => undefined,
    credential: { type: "oauth", pinned: "a", accounts: ["a", "b"].map(name => ({
      name, access: name, refresh: name, expires: 9e12,
    })) },
    getCodexUsage: async () => ({
      rate_limit: { allowed: true, limit_reached: false, primary_window: { used_percent: 10 } },
    }),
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
  if (lane === "env") {
    sources.credential = undefined;
    sources.policy.slots = { a: { env: "LEASE_A" }, b: { env: "LEASE_B" } };
    sources.env = name => ({ LEASE_A: "a", LEASE_B: "b" })[name];
  }
  return { sources, states: states[lane], advance: ms => { now += ms; } };
}

for (const lane of ["stored", "env"]) {
  test(`${lane}: non-streaming request keeps probe IDs through retry and failover`, async () => {
    const { sources, states, advance } = fixture(lane);
    const attempts = [];
    let leases;
    const result = await requestWithCredentialRotation({ sources, runAttempt: async slot => {
      attempts.push(slot.name);
      if (attempts.length === 1) {
        leases = structuredClone({ a: states.a.lease, b: states.b.lease });
        advance(10);
        throw new Error("websocket closed 1006");
      }
      if (slot.name === "a") {
        assert.deepEqual(states.a.lease, leases.a, "same-slot retry must not renew the lease");
        throw new Error("401 unauthorized");
      }
      assert.deepEqual(states.b.lease, leases.b, "failover must reuse its sibling lease");
      return { ok: true };
    } });
    assert.deepEqual(attempts, ["a", "a", "b"]);
    assert.deepEqual(result, { ok: true });
    assert.ok(Object.values(states).every(state => !state.lease));
  });

  test(`${lane}: non-streaming request cleans all leases after request failure`, async () => {
    const { sources, states } = fixture(lane);
    await assert.rejects(requestWithCredentialRotation({ sources, runAttempt: async () => {
      throw new Error("invalid model");
    } }), /invalid model/);
    assert.ok(Object.values(states).every(state => !state.lease));
  });

  test(`${lane}: inventory is read-only and expired leases are reacquired, not renewed`, async () => {
    const { sources, states, advance } = fixture(lane);
    const ownedLeases = new Map();
    assert.equal((await listRotationSlots(sources, { acquireLeases: false, ownedLeases })).length, 2);
    assert.equal(ownedLeases.size, 0);
    assert.ok(Object.values(states).every(state => !state.lease));
    await listRotationSlots(sources, { ownedLeases });
    const first = structuredClone(states.a.lease);
    advance(10);
    await listRotationSlots(sources, { ownedLeases });
    assert.deepEqual(states.a.lease, first);
    advance(30_000);
    await listRotationSlots(sources, { ownedLeases });
    assert.notEqual(states.a.lease.id, first.id);
    assert.equal(states.a.lease.expiresAt, sources.now() + 30_000);
    assert.equal(ownedLeases.get(`${lane}\0a`), states.a.lease.id);
  });

  test(`${lane}: atomic reuse cannot adopt a replacement installed after inventory read`, async () => {
    const { sources, states } = fixture(lane);
    const ownedLeases = new Map();
    await listRotationSlots(sources, { ownedLeases });
    const mutate = sources.repository.mutateSlotState;
    let replaced = false;
    sources.repository.mutateSlotState = async (...args) => {
      if (!replaced && args[2] === "a") {
        replaced = true;
        states.a.lease = { id: "replacement", expiresAt: sources.now() + 100_000 };
      }
      return mutate(...args);
    };
    const slots = await listRotationSlots(sources, { ownedLeases });
    assert.deepEqual(slots.map(slot => slot.name), ["b"]);
    assert.equal(states.a.lease.id, "replacement");
    assert.notEqual(ownedLeases.get(`${lane}\0a`), "replacement");
  });
}
