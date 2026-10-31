import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { fork } from "node:child_process";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const lanePath = "dist/core/extensions/builtin/anthropic-subscription/";
const accounts = await qa.load(lanePath + "accounts.js");
const affinity = await qa.load(lanePath + "affinity.js");
const lane = await qa.load(lanePath + "auth-lane.js");
const { runFailover } = await qa.load(lanePath + "failover.js");
const { AUTH_BLOCK_REPROBE_MS } = await qa.load("dist/core/credential-pool/auth-reprobe.js");
const { classifySdkError } = await qa.load(lanePath + "errors.js");
const { appendLoginSlot } = await qa.load("node_modules/@earendil-works/pi-ai/dist/auth/pool/slots.js");
const { resolvePromptCacheTtlSeconds } = await qa.load("node_modules/@earendil-works/pi-ai/dist/utils/prompt-cache-ttl.js");
const { AuthStorage } = await qa.load("dist/core/auth-storage.js");
const registry = await qa.load(lanePath + "session-registry.js");
const binding = await qa.load(lanePath + "session-reattach.js");
const { residentSessionMessages } = await qa.load(lanePath + "session-stream.js");
const { overrideSdkBoundary, resetSdkBoundary } = await qa.load(lanePath + "sdk-boundary.js");
const { PoolAdapter } = await import("../../src/modules/usage/pool.ts");
const { planRouting } = await import("../../src/modules/usage/policy.ts");
const provider = "anthropic-subscription";
const epoch = 2_000_000_000_000;
const slot = (name, extra = {}) => ({
  name, source: "login", access: `${name}-access`, refresh: `${name}-refresh`,
  expires: epoch + 3_600_000, ...extra,
});
const pool = (slots, pinned = "a") => ({ ...accounts.emptyCredential(), accounts: slots, pinned });
function storage(name, credential) {
  const path = join(qa.fixture(name), "auth.json");
  writeFileSync(path, JSON.stringify({ [provider]: credential }));
  return { store: AuthStorage.create(path), path };
}
async function collect(stream) {
  const values = [];
  for await (const value of stream) values.push(value);
  return values;
}
function setup(store, now = () => epoch, refresher) {
  lane.overrideAuthLaneBoundary({
    createStore: () => store, env: () => ({}), now,
    getAgentDir: () => qa.fixture("lane-agent"),
    refresher: refresher ?? (async () => { throw new Error("Unexpected refresh"); }),
  });
}
function request(extra = {}) {
  return {
    providerSettings: { tokenInjection: "oauth-slots" }, sessionId: "audit-session",
    prompt: "", buildOptions: () => ({}),
    query: () => { throw new Error("Unexpected SDK query"); }, ...extra,
  };
}
function attemptNames(names, failName) {
  return async (auth) => ({
    discard() {},
    messages: (async function* () {
      names.push(auth.accountName);
      if (auth.accountName === failName) throw new Error("rate_limit");
      yield { type: "result", subtype: "success" };
    })(),
  });
}
test.afterEach(() => {
  lane.resetAuthLaneBoundary();
  registry.resetSessionRegistryBoundary();
  resetSdkBoundary();
  for (const id of [...registry.sessionRegistry.entries.keys()]) {
    registry.closeSession(id, "audit_cleanup");
    binding.forgetBinding(id);
  }
});

test("PASS: quota failover persists only the failing slot and expiry recovers it", async () => {
  const { store } = storage("quota", pool([slot("a"), slot("b"), slot("c")]));
  let now = epoch;
  setup(store, () => now);
  const names = [];
  const events = await collect(lane.queryWithAuthLane(request({
    createAttempt: async (auth) => ({
      discard() {},
      messages: (async function* () {
        names.push(auth.accountName);
        if (auth.accountName === "a") {
          yield { type: "result", subtype: "error_during_execution", errors: ["You've hit your weekly limit"], terminal_reason: "blocking_limit" };
        } else {
          yield { type: "stream_event", event: { type: "content_block_delta" } };
          yield { type: "result", subtype: "success" };
        }
      })(),
    }),
  })));
  const saved = await store.read(provider);
  assert.equal(names.length, 2);
  assert.equal(events.length, 2);
  assert.equal(saved.accounts[0].blockReason, "rate_limit");
  assert.equal(saved.accounts[0].blockedUntil, epoch + 60_000);
  assert.equal(saved.accounts[1].blockReason, undefined);
  now += 60_000;
  const recovered = [];
  await collect(lane.queryWithAuthLane(request({ createAttempt: attemptNames(recovered) })));
  assert.deepEqual(recovered, ["a"]);
  // 5.1.51 persists the successful probe by clearing the stale account block.
  const served = (await store.read(provider)).accounts[0];
  assert.equal(served.blockedUntil, undefined);
  assert.equal(served.blockReason, undefined);
  console.log("PASS_QUOTA", JSON.stringify({ attempts: names, recovered, persistedExpiry: served.blockedUntil }));
});

test("a Claude session-limit reset in New York time blocks until the provider reset", async () => {
  const { store } = storage("session-reset", pool([slot("a"), slot("b")]));
  const now = Date.parse("2026-09-25T16:00:00.000Z");
  const names = [];
  await collect(runFailover({
    accounts: (await store.read(provider)).accounts, store, providerId: provider,
    now: () => now, classify: classifySdkError,
    selectFn: (slots) => affinity.selectAccount(slots, { pinnedAccount: "a", now }),
    runAttempt: async (account) => (async function* () {
      names.push(account.name);
      if (account.name === "a") throw new Error("You've hit your session limit · resets 1:50pm (America/New_York) (rate_limit)");
      yield { type: "result", subtype: "success" };
    })(),
  }));
  assert.deepEqual(names, ["a", "b"]);
  const saved = (await store.read(provider)).accounts[0];
  assert.equal(saved.blockReason, "rate_limit");
  assert.equal(saved.blockedUntil, Date.parse("2026-09-25T17:50:00.000Z"));
});

test("a Claude session-limit reset accepts a digit-bearing IANA timezone", async () => {
  const { store } = storage("session-reset-digit-zone", pool([slot("a"), slot("b")]));
  const now = Date.parse("2026-09-25T16:00:00.000Z");
  await collect(runFailover({
    accounts: (await store.read(provider)).accounts, store, providerId: provider,
    now: () => now, classify: classifySdkError,
    selectFn: (slots) => affinity.selectAccount(slots, { pinnedAccount: "a", now }),
    runAttempt: async (account) => (async function* () {
      if (account.name === "a") throw new Error("You've hit your session limit · resets 1:50pm (Etc/GMT+5) (rate_limit)");
      yield { type: "result", subtype: "success" };
    })(),
  }));
  assert.equal((await store.read(provider)).accounts[0].blockedUntil, Date.parse("2026-09-25T18:50:00.000Z"));
});

test("a session-limit reset tomorrow across a DST change outlasts a shorter retry-after", async () => {
  const { store } = storage("session-reset-dst", pool([slot("a"), slot("b")]));
  const now = Date.parse("2026-10-31T18:00:00.000Z");
  await collect(runFailover({
    accounts: (await store.read(provider)).accounts, store, providerId: provider,
    now: () => now, classify: classifySdkError,
    selectFn: (slots) => affinity.selectAccount(slots, { pinnedAccount: "a", now }),
    runAttempt: async (account) => (async function* () {
      if (account.name === "a") throw new Error("You've hit your session limit · resets 1:50pm (America/New_York) (rate_limit); retry-after: 60");
      yield { type: "result", subtype: "success" };
    })(),
  }));
  assert.equal((await store.read(provider)).accounts[0].blockedUntil, Date.parse("2026-11-01T18:50:00.000Z"));
});

test("PASS: visible output prevents replay, auth error locks only one slot, newer login recovers", async () => {
  const { store } = storage("auth", pool([slot("a"), slot("b")]));
  setup(store);
  let attempts = 0;
  await assert.rejects(collect(lane.queryWithAuthLane(request({
    createAttempt: async () => ({
      discard() {},
      messages: (async function* () {
        attempts++;
        yield { type: "stream_event", event: { type: "content_block_delta" } };
        throw new Error("authentication_failed");
      })(),
    }),
  }))), /senpi:no-turn-retry:/);
  assert.equal(attempts, 1);
  const saved = await store.read(provider);
  assert.equal(saved.accounts[0].blockReason, "auth_error");
  assert.equal(saved.accounts[0].blockedUntil, epoch + AUTH_BLOCK_REPROBE_MS);
  assert.equal(affinity.selectAccount(saved.accounts, { pinnedAccount: "a", now: epoch + AUTH_BLOCK_REPROBE_MS - 1 }).name, "b");
  assert.equal(affinity.selectAccount(saved.accounts, { pinnedAccount: "a", now: epoch + AUTH_BLOCK_REPROBE_MS }).name, "a");
  const fresh = slot("a", { access: "fresh", expires: epoch + 7_200_000 });
  const merged = appendLoginSlot(saved, accounts.upsertAccount(saved, fresh));
  assert.equal(merged.accounts[0].access, "fresh");
  assert.equal(merged.accounts[0].blockReason, undefined);
  console.log("PASS_AUTH", JSON.stringify({ attempts, remaining: "b", login: "fresh" }));
});

test("D1: same-expiry relogin must replace credentials and lift auth_error", () => {
  const old = pool([slot("a", { blockReason: "auth_error" }), slot("b")]);
  const fresh = slot("a", { access: "fresh-access", refresh: "fresh-refresh" });
  const result = appendLoginSlot(old, accounts.upsertAccount(old, fresh));
  console.log("D1", JSON.stringify(result.accounts[0]));
  assert.equal(result.accounts[0].access, "fresh-access");
  assert.equal(result.accounts[0].blockReason, undefined);
});

test("D2: elapsed blocks during a request must not retry an already attempted account", async () => {
  const { store } = storage("retry-once", pool([slot("a"), slot("b"), slot("c")]));
  const names = [];
  let now = epoch;
  try {
    await collect(runFailover({
      accounts: (await store.read(provider)).accounts, store, providerId: provider,
      now: () => now, classify: classifySdkError,
      selectFn: (slots) => affinity.selectAccount(slots, { pinnedAccount: "a", now }),
      runAttempt: async (account) => (async function* () {
        names.push(account.name);
        if (names.length === 2) now += 60_001;
        throw new Error("rate_limit");
      })(),
    }));
  } catch {}
  console.log("D2", JSON.stringify(names));
  assert.equal(new Set(names).size, names.length);
});

test("D3: an old in-flight failure must not auth-block a freshly relogged slot", async () => {
  const { store } = storage("late-failure", pool([slot("a"), slot("b")]));
  setup(store);
  const names = [];
  await collect(lane.queryWithAuthLane(request({
    createAttempt: async (auth) => ({
      discard() {},
      messages: (async function* () {
        names.push(auth.accountName);
        // Only the in-flight attempt on the old token fails; since senpi 2026.9.28-4 the engine
        // retries the relogged account once on its stored material, and that token is valid.
        if (auth.accountName === "a" && names.length === 1) {
          await store.modify(provider, async (current) => accounts.upsertAccount(current,
            slot("a", { access: "new-login-access", refresh: "new-login-refresh", expires: epoch + 7_200_000 })));
          throw new Error("authentication_failed: old token revoked");
        }
        yield { type: "result", subtype: "success" };
      })(),
    }),
  })));
  const saved = (await store.read(provider)).accounts[0];
  console.log("D3", JSON.stringify(names), JSON.stringify(saved));
  assert.equal(saved.blockReason, undefined);
});

test("D4: changing the global pin must not move an established nonresident conversation", async () => {
  const { store } = storage("pin", { ...pool([slot("a"), slot("b")]), autoPin: "a" });
  setup(store);
  const names = [];
  const input = request({ createAttempt: attemptNames(names) });
  await collect(lane.queryWithAuthLane(input));
  await store.modify(provider, async (current) => ({ ...current, pinned: "b", autoPin: "b" }));
  await collect(lane.queryWithAuthLane(input));
  console.log("D4", JSON.stringify(names));
  assert.deepEqual(names, ["a", "a"]);
});

test("D4: a manual global pin switches an established session immediately", async () => {
  const { store } = storage("manual-pin", { ...pool([slot("a"), slot("b")]), autoPin: "a" });
  setup(store);
  const names = [];
  const input = request({ sessionId: "manual-pin-session", createAttempt: attemptNames(names) });
  await collect(lane.queryWithAuthLane(input));
  // A manual pin changes pinned but deliberately does not move autoPin with it.
  await store.modify(provider, async (current) => ({ ...current, pinned: "b" }));
  await collect(lane.queryWithAuthLane(input));
  console.log("PASS_MANUAL_PIN", JSON.stringify(names));
  assert.deepEqual(names, ["a", "b"]);
});

test("D4: a blocked sticky account falls through to the usable global pin", async () => {
  const credential = {
    ...pool([slot("a", { blockReason: "rate_limit", blockedUntil: epoch + 60_000 }), slot("b")], "b"),
    autoPin: "b",
    sessionAccounts: { "blocked-sticky": { name: "a", at: epoch } },
  };
  const { store } = storage("blocked-sticky", credential);
  setup(store);
  const names = [];
  await collect(lane.queryWithAuthLane(request({ sessionId: "blocked-sticky", createAttempt: attemptNames(names) })));
  console.log("PASS_BLOCKED_STICKY", JSON.stringify(names));
  assert.deepEqual(names, ["b"]);
});

const claudeCacheSeconds = resolvePromptCacheTtlSeconds({ api: "claude-sdk-oauth" });
for (const [idleSeconds, expected] of [[claudeCacheSeconds - 60, "a"], [claudeCacheSeconds + 60, "b"]]) {
  test(`a session idle ${idleSeconds} seconds ${expected === "a" ? "keeps its warm account" : "follows the automatic pin after the SDK cache expires"}`, async () => {
    const credential = {
      ...pool([slot("a"), slot("b")], "b"),
      autoPin: "b",
      sessionAccounts: { "idle-session": { name: "a", at: epoch - idleSeconds * 1_000 } },
    };
    const { store } = storage(`idle-${idleSeconds}`, credential);
    setup(store);
    const names = [];
    await collect(lane.queryWithAuthLane(request({ sessionId: "idle-session", createAttempt: attemptNames(names) })));
    assert.deepEqual(names, [expected]);
  });
}

test("D4: persisted session affinity is pruned to seven days and 200 entries", async () => {
  const recent = Object.fromEntries(Array.from({ length: 210 }, (_, index) =>
    [`recent-${index}`, { name: "a", at: epoch - index }]));
  const old = Object.fromEntries(Array.from({ length: 5 }, (_, index) =>
    [`old-${index}`, { name: "a", at: epoch - 8 * 24 * 60 * 60_000 - index }]));
  const { store } = storage("affinity-prune", {
    ...pool([slot("a"), slot("b")]),
    autoPin: "a",
    sessionAccounts: { ...recent, ...old },
  });
  setup(store);
  await collect(lane.queryWithAuthLane(request({
    sessionId: "current-session",
    createAttempt: attemptNames([]),
  })));
  const saved = (await store.read(provider)).sessionAccounts;
  console.log("PASS_AFFINITY_PRUNE", JSON.stringify({ count: Object.keys(saved).length, current: saved["current-session"] }));
  assert.equal(Object.keys(saved).length, 200);
  assert.deepEqual(saved["current-session"], { name: "a", at: epoch });
  assert.ok(Object.keys(saved).every((name) => !name.startsWith("old-")));
});

function residentFactory(spawns, sends) {
  return ({ prompt, options }) => {
    spawns.push(options.env.CLAUDE_CODE_OAUTH_TOKEN);
    return {
      close() {}, interrupt: async () => ({ still_queued: [] }),
      async *[Symbol.asyncIterator]() {
        for await (const message of prompt) {
          sends.push(options.env.CLAUDE_CODE_OAUTH_TOKEN);
          yield { ...message, isReplay: true };
          yield { type: "result", subtype: "success", user_message_uuid: message.uuid };
        }
      },
    };
  };
}
function residentInput(id, messages) {
  return {
    model: { id: "audit-model" }, context: { messages, systemPrompt: "" },
    streamOptions: { sessionId: id, streamKind: "main" },
    providerSettings: { tokenInjection: "oauth-slots" },
    buildOptions: () => ({ cwd: qa.fixture("cwd"), tools: [] }),
    customToolNameToSdk: new Map(), onContinuityDecision() {}, onResumeFallback(error) { throw error; },
  };
}
test("D5: resident query must receive a refreshed access token before its next turn", async () => {
  let now = epoch;
  const { store } = storage("resident-refresh", pool([slot("a", { expires: epoch + 600_000 })]));
  setup(store, () => now, async () => ({ access: "rotated-access", refresh: "rotated-refresh", expires: now + 3_600_000 }));
  const spawns = [], sends = [];
  registry.overrideSessionRegistryBoundary({ now: () => now, queryFactory: residentFactory(spawns, sends) });
  overrideSdkBoundary({ getSessionMessages: async () => [] });
  const messages = [{ role: "user", content: "one", timestamp: epoch }];
  await collect(residentSessionMessages(residentInput("resident-refresh", messages)));
  now += 400_000;
  messages.push({ role: "user", content: "two", timestamp: now });
  await collect(residentSessionMessages(residentInput("resident-refresh", messages)));
  console.log("D5", JSON.stringify({ stored: (await store.read(provider)).accounts[0].access, spawns, sends }));
  assert.equal(sends.at(-1), "rotated-access");
});

test("D4-resident: binding metadata must preserve the account after a global pin change", async () => {
  const { store } = storage("resident-pin", { ...pool([slot("a"), slot("b")]), autoPin: "a" });
  setup(store);
  const spawns = [], sends = [];
  registry.overrideSessionRegistryBoundary({ now: () => epoch, queryFactory: residentFactory(spawns, sends) });
  overrideSdkBoundary({ getSessionMessages: async () => [] });
  const messages = [{ role: "user", content: "one", timestamp: epoch }];
  await collect(residentSessionMessages(residentInput("resident-pin", messages)));
  await store.modify(provider, async (current) => ({ ...current, pinned: "b", autoPin: "b" }));
  messages.push({ role: "user", content: "two", timestamp: epoch + 1 });
  await collect(residentSessionMessages(residentInput("resident-pin", messages)));
  console.log("D4_RESIDENT", JSON.stringify({ spawns, sends, bound: binding.getBinding("resident-pin")?.accountName }));
  assert.equal(sends.at(-1), "a-access");
});

test("D6: config-dir lane must keep refresh-token ownership in auth.json", async () => {
  const { store } = storage("sdk-rotation", pool([slot("a")]));
  setup(store);
  let credentialPath, injectedAccess;
  const configRequest = request({
    providerSettings: { tokenInjection: "config-dir" },
    createAttempt: async (auth) => {
      credentialPath = join(auth.options.env.CLAUDE_CONFIG_DIR, ".credentials.json");
      injectedAccess = auth.options.env.CLAUDE_CODE_OAUTH_TOKEN;
      return { discard() {}, messages: (async function* () { yield { type: "result", subtype: "success" }; })() };
    },
  });
  await collect(lane.queryWithAuthLane(configRequest));
  const sdkCopy = JSON.parse(readFileSync(credentialPath, "utf8"));
  assert.equal(sdkCopy.claudeAiOauth.refreshToken, undefined);
  assert.equal(injectedAccess, "a-access");
  // A subprocess must not be allowed to become a second refresh-token owner.
  sdkCopy.claudeAiOauth.accessToken = "sdk-rotated-access";
  sdkCopy.claudeAiOauth.refreshToken = "sdk-rotated-refresh";
  sdkCopy.claudeAiOauth.expiresAt += 3_600_000;
  writeFileSync(credentialPath, JSON.stringify(sdkCopy));
  await collect(lane.queryWithAuthLane(configRequest));
  const after = JSON.parse(readFileSync(credentialPath, "utf8"));
  console.log("D6", JSON.stringify({ stored: (await store.read(provider)).accounts[0].refresh, sdkFile: after.claudeAiOauth.refreshToken, injectedAccess }));
  assert.equal(after.claudeAiOauth.refreshToken, undefined);
});

test("PASS: locked OmO refresh races consume a single-use refresh token once across two processes", async (t) => {
  const { store, path } = storage("refresh-race", pool([slot("a", { expires: 0 })]));
  const worker = `
    const {AuthStorage}=await import(${JSON.stringify(pathToFileURL(join(qa.root, "dist/core/auth-storage.js")).href)});
    const {refreshSlot}=await import(${JSON.stringify(pathToFileURL(join(qa.root, lanePath + "accounts.js")).href)});
    globalThis.fetch=async()=>{throw new Error("network forbidden")};
    const store=AuthStorage.create(process.env.AUDIT_AUTH);
    process.send("ready");
    process.once("message",async()=>{
      process.send("started");
      await refreshSlot(store,${JSON.stringify(provider)},"a",async(refresh)=>{
        process.send({refresh});
        return {access:"race-access",refresh:"race-refresh",expires:4102444800000};
      },new AbortController().signal);
      process.send("done");process.disconnect();
    });`;
  const children = [0, 1].map(() => fork("--input-type=module", ["-e", worker], {
    env: { ...process.env, AUDIT_AUTH: path }, stdio: ["ignore", "pipe", "pipe", "ipc"],
  }));
  t.after(() => children.forEach((child) => child.kill()));
  const refreshes = [];
  const exits = children.map((child) => once(child, "exit", { signal: AbortSignal.timeout(15_000) }));
  await Promise.all(children.map((child) => new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("message", (message) => {
      if (message === "ready") resolve();
      if (message?.refresh) refreshes.push(message.refresh);
    });
  })));
  children.forEach((child) => child.send("go"));
  assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
  console.log("PASS_REFRESH_LOCK", JSON.stringify(refreshes));
  assert.deepEqual(refreshes, ["a-refresh"]);
  assert.equal((await store.read(provider)).accounts[0].refresh, "race-refresh");
});

test("PASS: OmO refresh injects new access while retaining the refresh token", async () => {
  const { store } = storage("config-refresh", pool([slot("a", { expires: 0 })]));
  setup(store, () => epoch, async () => ({ access: "new-access", refresh: "new-refresh", expires: epoch + 3_600_000 }));
  let actual, injectedAccess;
  await collect(lane.queryWithAuthLane(request({
    providerSettings: { tokenInjection: "config-dir" },
    createAttempt: async (auth) => {
      actual = JSON.parse(readFileSync(join(auth.options.env.CLAUDE_CONFIG_DIR, ".credentials.json"), "utf8")).claudeAiOauth;
      injectedAccess = auth.options.env.CLAUDE_CODE_OAUTH_TOKEN;
      return { discard() {}, messages: (async function* () { yield { type: "result", subtype: "success" }; })() };
    },
  })));
  assert.equal(actual.accessToken, "new-access");
  assert.equal(actual.refreshToken, undefined);
  assert.equal(injectedAccess, "new-access");
  console.log("PASS_CONFIG_REFRESH", JSON.stringify({ ...actual, injectedAccess }));
});

test("D8: failover must follow extension priority rather than session HRW", async () => {
  const { store } = storage("priority", {
    ...pool([slot("a"), slot("b"), slot("c")]),
    autoPin: "a",
    accountPriority: ["a", "b", "c"],
  });
  setup(store);
  const sessionId = Array.from({ length: 100 }, (_, n) => `priority-${n}`).find((id) =>
    affinity.selectAccount([slot("b"), slot("c")], { sessionId: id }).name === "c");
  assert.ok(sessionId);
  const names = [];
  await collect(lane.queryWithAuthLane(request({ sessionId, createAttempt: attemptNames(names, "a") })));
  console.log("D8", JSON.stringify({ priority: ["a", "b", "c"], sessionId, attempts: names }));
  assert.deepEqual(names, ["a", "b"]);
});

test("D8: selection order is CLI, sticky, global, priority, then HRW", () => {
  const available = ["a", "b", "c", "d", "e"].map((name) => slot(name));
  const options = {
    sessionId: "selection-order",
    cliPinnedAccount: "a",
    stickyAccount: "b",
    pinnedAccount: "c",
    accountPriority: ["d"],
    now: epoch,
  };
  const pick = (blocked) => affinity.selectAccount(available.map((account) =>
    blocked.includes(account.name)
      ? { ...account, blockReason: "rate_limit", blockedUntil: epoch + 60_000 }
      : account), options).name;
  assert.equal(pick([]), "a");
  assert.equal(pick(["a"]), "b");
  assert.equal(pick(["a", "b"]), "c");
  assert.equal(pick(["a", "b", "c"]), "d");
  assert.equal(pick(["a", "b", "c", "d"]), "e");
  console.log("PASS_SELECTION_ORDER", JSON.stringify(["a", "b", "c", "d", "e"]));
});

test("D9: a queued extension steering action must preserve a new native auth_error", async () => {
  const { store } = storage("steering-race", pool([slot("a"), slot("b")]));
  const adapter = new PoolAdapter({}, store, {});
  const action = { kind: "block", provider, lane: "stored", name: "a", blockedUntil: epoch + 120_000, reason: "prefer included quota" };
  // The native request fails after planning, before apply acquires the lock.
  await store.modify(provider, async (current) => ({
    ...current, accounts: current.accounts.map((s) => s.name === "a" ? { ...s, blockReason: "auth_error" } : s),
  }));
  await adapter.apply(action);
  const saved = (await store.read(provider)).accounts[0];
  console.log("D9", JSON.stringify(saved));
  assert.equal(saved.blockReason, "auth_error");
});

test("D10: paidPolicy never must not unblock every paid account when included quota is exhausted", () => {
  const slots = ["a", "b"].map((name) => ({ provider, lane: "stored", name }));
  const usages = new Map(slots.map(({ name }) => [name, {
    provider, account: name, tier: "paid", fetchedAt: epoch,
    windows: [{ id: "five_hour", usedPercent: 100, resetsAt: epoch + 3_600_000 }],
  }]));
  const result = planRouting({
    provider, slots, accounts: usages, priority: ["a", "b"], owned: [], paidPolicy: "never",
    needPercent: 1, cooledUntil: new Map(), now: epoch, softBlockMs: 120_000, staleAfterMs: 180_000,
  });
  console.log("D10", JSON.stringify(result));
  assert.equal(result.actions.filter((a) => a.kind === "block").length, 2);
});
