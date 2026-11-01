import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
const { AuthStorage } = await qa.load("dist/core/auth-storage.js");
const { ModelRuntime } = await qa.load("dist/core/model-runtime.js");
const rotation = await qa.load("dist/core/credential-pool/rotation-stream.js");
const quotaModule = await qa.load("dist/core/credential-pool/codex-quota.js");
const { lazyStream } = await qa.load("node_modules/@earendil-works/pi-ai/dist/index.js");

const now = 1_000_000;
const token = name => `fixture.${Buffer.from(JSON.stringify({
  "https://api.openai.com/auth": { chatgpt_account_id: name },
})).toString("base64url")}.fixture`;
const quota = (used = 20, credits = false) => ({
  rate_limit: { allowed: used < 100, limit_reached: used >= 100, primary_window: { used_percent: used } },
  credits: { has_credits: credits, balance: credits ? "100" : "0" },
});
const materialRevision = (_provider, name, material) =>
  createHash("sha256").update(JSON.stringify([name, material.key, material.access, material.refresh])).digest("hex");
function repository() {
  const lanes = { stored: {}, env: {} };
  return {
    lanes,
    listSlots: async (_provider, lane) => structuredClone(lanes[lane]),
    storedCredentialRevision: async (...args) => materialRevision(...args),
    envCredentialRevision: async (name, key) => materialRevision("", name, { key }),
    mutateSlotState: async (_provider, lane, name, fn) => {
      const next = fn(structuredClone(lanes[lane][name]));
      if (next === undefined) delete lanes[lane][name];
      else lanes[lane][name] = { ...next, stateVersion: (lanes[lane][name]?.stateVersion ?? 0) + 1 };
      return lanes[lane][name];
    },
  };
}
function leaseFixture(lane = "stored") {
  const repo = repository();
  const accounts = ["a", "b"].map(name => ({ name, access: token(name), refresh: `refresh-${name}`, expires: 9e12 }));
  const sources = {
    providerId: "chatgpt-subscription", now: () => now, repository: repo,
    env: () => undefined, getCodexUsage: async () => quota(),
    policy: { affinity: false },
    credential: { type: "oauth", ...accounts[0], accounts, pinned: "a" },
  };
  if (lane === "env") {
    sources.credential = undefined;
    sources.policy.slots = { a: { env: "PRO_POOL_A" }, b: { env: "PRO_POOL_B" } };
    sources.env = name => ({ PRO_POOL_A: token("a"), PRO_POOL_B: token("b") })[name];
  }
  for (const account of accounts) {
    repo.lanes[lane][account.name] = {
      blockedUntil: now - 1, blockReason: "rate_limit",
      credentialRevision: lane === "stored"
        ? materialRevision(sources.providerId, account.name, account)
        : materialRevision("", `PRO_POOL_${account.name.toUpperCase()}`, { key: token(account.name) }),
    };
  }
  return { sources, repo };
}
async function collect(options) {
  const events = [];
  for await (const event of rotation.streamWithCredentialRotation(options)) events.push(event);
  return events;
}
for (const lane of ["stored", "env"]) {
  test(`${lane}: an operation retains its sibling half-open lease across failover`, async () => {
    const { sources, repo } = leaseFixture(lane);
    const attempts = [];
    const events = await collect({ sources, runAttempt: async function* (slot) {
      attempts.push(slot.name);
      if (slot.name === "a") yield { type: "error", error: { errorMessage: "401 unauthorized" } };
      else yield { type: "done" };
    } });
    assert.deepEqual(attempts, ["a", "b"]);
    assert.equal(events.at(-1).type, "done");
    assert.ok(Object.values(repo.lanes[lane]).every(state => !state.lease));
  });
  test(`${lane}: half-open retry_same retains its operation lease`, async () => {
    const { sources, repo } = leaseFixture(lane);
    const attempts = [];
    await collect({ sources, runAttempt: async function* (slot) {
      attempts.push(slot.name);
      if (attempts.length === 1) throw new Error("websocket closed 1006");
      yield { type: "done" };
    } });
    assert.deepEqual(attempts, ["a", "a"]);
    assert.ok(Object.values(repo.lanes[lane]).every(state => !state.lease));
  });
}
for (const exit of ["success", "failure", "abort", "return", "quota-failure"]) {
  test(`unused half-open leases are released on ${exit}`, async () => {
    const { sources, repo } = leaseFixture();
    const controller = new AbortController();
    sources.signal = controller.signal;
    if (exit === "quota-failure") sources.getCodexUsage = async () => {
      controller.abort();
      throw controller.signal.reason;
    };
    const iterator = rotation.streamWithCredentialRotation({ sources, runAttempt: async function* () {
      if (exit === "abort") {
        controller.abort();
        throw controller.signal.reason;
      }
      if (exit === "failure") throw new Error("invalid model");
      yield { type: "text_delta", delta: "visible" };
      yield { type: "done" };
    } });
    if (exit === "return") {
      await iterator.next();
      await iterator.return();
    } else if (["abort", "failure", "quota-failure"].includes(exit)) {
      await assert.rejects(async () => { for await (const event of iterator) void event; });
    } else for await (const event of iterator) void event;
    assert.ok(Object.values(repo.lanes.stored).every(state => !state.lease), "operation leaked an owned lease");
  });
}
test("cleanup preserves a replacement lease owned by another operation", async () => {
  const { sources, repo } = leaseFixture();
  await collect({ sources, runAttempt: async function* () {
    repo.lanes.stored.b.lease = { id: "replacement", expiresAt: now + 100_000 };
    yield { type: "done" };
  } });
  assert.equal(repo.lanes.stored.b.lease.id, "replacement");
});
test("successful probe does not clear a replacement lease on its selected slot", async () => {
  const { sources, repo } = leaseFixture();
  await collect({ sources, runAttempt: async function* (slot) {
    repo.lanes.stored[slot.name].lease = { id: "replacement", expiresAt: now + 100_000 };
    yield { type: "done" };
  } });
  assert.equal(repo.lanes.stored.a.lease?.id, "replacement");
});
for (const lane of ["stored", "env"]) {
  test(`${lane}: failed probe does not clear a replacement lease on its selected slot`, async () => {
    const { sources, repo } = leaseFixture(lane);
    await collect({ sources, runAttempt: async function* (slot) {
      if (slot.name === "a") {
        repo.lanes[lane][slot.name].lease = { id: "replacement", expiresAt: now + 100_000 };
        yield { type: "error", error: { errorMessage: "401 unauthorized" } };
        return;
      }
      yield { type: "done" };
    } });
    assert.equal(repo.lanes[lane].a.lease?.id, "replacement");
  });
}
test("two concurrent operations cannot share owned half-open leases", { timeout: 5000 }, async () => {
  const { sources, repo } = leaseFixture();
  const entered = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const first = collect({ sources, runAttempt: async function* () {
    entered.resolve();
    await finish.promise;
    yield { type: "done" };
  } });
  await entered.promise;
  try {
    await assert.rejects(collect({ sources, runAttempt: async function* () {
      assert.fail("a second caller entered a leased slot");
    } }), /No credential slots available/);
    assert.ok(repo.lanes.stored.a.lease);
    assert.ok(repo.lanes.stored.b.lease);
  } finally {
    finish.resolve();
    await first;
  }
  assert.ok(Object.values(repo.lanes.stored).every(state => !state.lease));
});

async function runtimeFixture(t, { stored = true, expired = false } = {}) {
  const accounts = ["a", "b"].map(name => ({
    name, access: token(name), refresh: `refresh-${name}`, expires: expired && name === "a" ? 1 : 9e12,
  }));
  const credentials = AuthStorage.inMemory(stored ? {
    "chatgpt-subscription": { type: "oauth", ...accounts[0], accounts, pinned: "a" },
  } : {});
  const runtime = await ModelRuntime.create({
    credentials, modelsPath: null, allowModelNetwork: false,
    agentDir: qa.fixture("pro-review-pool-20260922-state"),
  });
  const repo = repository();
  runtime.credentialPoolModules = Promise.resolve({ rotation, quota: quotaModule, repository: repo });
  const attempts = [];
  const produce = (model, _context, options) => {
    attempts.push(options.apiKey);
    return lazyStream(model, async () => (async function* () {
      yield { type: "done", reason: "stop", message: {
        role: "assistant", content: [{ type: "text", text: "ok" }], stopReason: "stop",
        provider: model.provider, api: model.api, model: model.id, timestamp: 1,
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      } };
    })());
  };
  await runtime.registerNativeProvider({
    ...runtime.getProvider("chatgpt-subscription"), stream: produce, streamSimple: produce,
  }, { refresh: false });
  return { runtime, credentials, repo, attempts, model: runtime.getModel("chatgpt-subscription", "gpt-6-astra") };
}
for (const unknown of [false, true]) {
  test(`quota auth uses request-local env slot tokens (unknown sibling: ${unknown})`, async t => {
    const f = await runtimeFixture(t, { stored: false });
    const original = f.runtime.config.getProvider.bind(f.runtime.config);
    t.mock.method(f.runtime.config, "getProvider", id => id === "chatgpt-subscription" ? {
      ...original(id), apiKey: "${PRO_POOL_A}",
      credentials: { slots: { a: { env: "PRO_POOL_A" }, b: { env: "PRO_POOL_B" } } },
    } : original(id));
    await f.runtime.registerNativeProvider(f.runtime.getProvider("chatgpt-subscription"), { refresh: false });
    const seen = [];
    t.mock.method(globalThis, "fetch", async (_url, options) => {
      const auth = new Headers(options.headers).get("authorization");
      seen.push(auth);
      if (auth === `Bearer ${token("b")}` && unknown) throw new Error("usage unavailable");
      return Response.json(quota(auth === `Bearer ${token("a")}` ? 20 : 100, true));
    });
    const result = await f.runtime.completeSimple(f.model, { messages: [] }, {
      env: { PRO_POOL_A: token("a"), PRO_POOL_B: token("b") },
    });
    assert.equal(result.stopReason, "stop", result.errorMessage);
    assert.deepEqual(seen.sort(), [`Bearer ${token("a")}`, `Bearer ${token("b")}`].sort());
    assert.deepEqual(f.attempts, [token("a")]);
  });
}
test("stored quota auth receives the same request environment as generation", async t => {
  const f = await runtimeFixture(t);
  const provider = f.runtime.getProvider("chatgpt-subscription");
  await f.runtime.registerNativeProvider({
    ...provider, auth: { ...provider.auth, oauth: { ...provider.auth.oauth,
      check: async ({ credential }) => credential.env?.PRO_POOL_REQUIRED === "yes",
    } },
  }, { refresh: false });
  const seen = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    seen.push(new Headers(options.headers).get("authorization"));
    return Response.json(quota());
  });
  const result = await f.runtime.completeSimple(f.model, { messages: [] }, { env: { PRO_POOL_REQUIRED: "yes" } });
  assert.equal(result.stopReason, "stop", result.errorMessage);
  assert.equal(seen.length, 2);
  assert.deepEqual(f.attempts, [token("a")]);
});
test("independent native OAuth refresh AbortError is wrapped and does not reject healthy quota", async t => {
  const f = await runtimeFixture(t, { expired: true });
  const provider = f.runtime.getProvider("chatgpt-subscription");
  await f.runtime.registerNativeProvider({
    ...provider, auth: { ...provider.auth, oauth: { ...provider.auth.oauth,
      refresh: async () => { throw new DOMException("Exchange independently stopped", "AbortError"); },
    } },
  }, { refresh: false });
  t.mock.method(globalThis, "fetch", async () => Response.json(quota()));
  const controller = new AbortController();
  const sources = await f.runtime.credentialRotationSources(f.model, { signal: controller.signal });
  let observed;
  const getUsage = sources.getCodexUsage;
  sources.getCodexUsage = async slot => {
    try { return await getUsage(slot); }
    catch (error) { observed = error.name; throw error; }
  };
  const selected = await rotation.requestWithCredentialRotation({ sources, runAttempt: async slot => slot.name });
  assert.equal(selected, "b");
  assert.equal(observed, "ModelsError");
  assert.equal(controller.signal.aborted, false);
});
for (const surface of ["request", "stream", "streamSimple"]) {
test(`native quota-time OAuth refresh binds the subsequent 429 to refreshed material (${surface})`, async t => {
  const f = await runtimeFixture(t, { expired: true });
  const before = await f.credentials.read("chatgpt-subscription");
  let refreshed = 0;
  const provider = f.runtime.getProvider("chatgpt-subscription");
  await f.runtime.registerNativeProvider({
    ...provider,
    auth: { ...provider.auth, oauth: { ...provider.auth.oauth,
      refresh: async () => { refreshed++; return { type: "oauth", access: token("a-new"), refresh: "refresh-a-new", expires: 9e12 }; },
    } },
  }, { refresh: false });
  t.mock.method(globalThis, "fetch", async () => Response.json(quota()));
  const attempts = [];
  const invoke = async () => {
    if (surface === "request") return f.runtime.requestWithCredentialRotation(f.model, {}, async prepared => {
      attempts.push(prepared.options.apiKey);
      if (prepared.options.apiKey === token("a-new")) throw Object.assign(new Error("429 too many requests"), { status: 429 });
      return "ok";
    });
    const result = await f.runtime[surface](f.model, { messages: [] }, {}).result();
    assert.equal(result.stopReason, "stop", result.errorMessage);
  };
  if (surface !== "request") {
    const currentProvider = f.runtime.getProvider("chatgpt-subscription");
    const produce = currentProvider[surface];
    await f.runtime.registerNativeProvider({
      ...currentProvider,
      [surface]: (model, context, options) => {
        attempts.push(options.apiKey);
        if (options.apiKey !== token("a-new")) return produce(model, context, options);
        return lazyStream(model, async () => { throw Object.assign(new Error("429 too many requests"), { status: 429 }); });
      },
    }, { refresh: false });
  }
  await invoke();
  const after = await f.credentials.read("chatgpt-subscription");
  assert.equal(refreshed, 1);
  assert.equal(before.accounts[0].access, token("a"), "native refresh must replace, not mutate, the captured snapshot");
  assert.equal(after.accounts[0].access, token("a-new"));
  const state = f.repo.lanes.stored.a;
  assert.equal(state.credentialRevision, materialRevision("chatgpt-subscription", "a", after.accounts[0]));
  await invoke();
  assert.deepEqual(attempts, [token("a-new"), token("b"), token("b")]);
});
}

test("native fetch body timeout preserves a live caller and an included sibling", { timeout: 5000 }, async t => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.flushHeaders();
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  t.after(() => { server.closeAllConnections(); server.close(); });
  const timeout = new AbortController();
  const caller = new AbortController();
  const bodyStarted = Promise.withResolvers();
  const nativeFetch = qa.loopbackFetch;
  t.mock.method(AbortSignal, "timeout", () => timeout.signal);
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const response = await nativeFetch(`http://127.0.0.1:${server.address().port}/`, options);
    const json = response.json.bind(response);
    response.json = () => {
      const reading = json();
      bodyStarted.resolve();
      return reading;
    };
    return response;
  });
  let observed;
  const assessment = quotaModule.admitCodexQuota({
    providerId: "chatgpt-subscription", signal: caller.signal,
    getCodexUsage: async slot => {
      if (slot.name === "healthy") return quota();
      if (slot.name === "paid") return quota(100, true);
      try { return await quotaModule.fetchCodexUsage(token("timeout"), caller.signal); }
      catch (error) { observed = error.name; throw error; }
    },
  }, ["timeout", "healthy", "paid"].map(name => ({ name, lane: "stored" })));
  await bodyStarted.promise;
  timeout.abort(new DOMException("Quota body timed out", "TimeoutError"));
  const admitted = await assessment;
  assert.equal(observed, "TimeoutError");
  assert.equal(caller.signal.aborted, false);
  assert.equal(admitted.find(slot => slot.name === "healthy").quotaTier, 0);
  assert.equal(admitted.find(slot => slot.name === "timeout").quotaUnavailable, true);
  assert.equal(admitted.find(slot => slot.name === "paid").blockReason, "account_disabled");
});
test("caller cancellation still rejects the complete quota assessment", async () => {
  const caller = new AbortController();
  const reason = new DOMException("Caller stopped", "AbortError");
  await assert.rejects(quotaModule.admitCodexQuota({
    providerId: "chatgpt-subscription", signal: caller.signal,
    getCodexUsage: async () => { caller.abort(reason); throw reason; },
  }, [{ name: "a", lane: "stored" }]), error => error === reason);
});
