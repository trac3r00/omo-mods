import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { AuthStorage } = await qa.load("dist/core/auth-storage.js");
const { ModelRuntime } = await qa.load("dist/core/model-runtime.js");
const { createAgentSession } = await qa.load("dist/core/sdk.js");
const { DefaultResourceLoader } = await qa.load("dist/core/resource-loader.js");
const { SettingsManager } = await qa.load("dist/core/settings-manager.js");
const { SessionManager } = await qa.load("dist/core/session-manager.js");
const { streamInternalModel } = await qa.load("dist/core/internal-model-request.js");
const { streamWithCredentialRotation } = await qa.load("dist/core/credential-pool/rotation-stream.js");
const { SelectorCooldowns } = await qa.load("dist/core/retry-fallback/cooldown.js");
const { lazyStream } = await qa.load("node_modules/@earendil-works/pi-ai/dist/index.js");
const { classifyCredentialFailure } = await qa.load("dist/core/credential-pool/classify.js");
const { classifyFailure } = await import("../../src/modules/usage/classify.ts");
const { registerServerErrorPause } = await import("../../src/modules/usage/server-pause.ts");

// No Herdr notification or status-page lookup is used by the pause fixture.
delete process.env.HERDR_SOCKET;
delete process.env.HERDR_PANE_ID;
const primary = "gpt-6-astra";
const fallback = "gpt-5.6-sol";
const alternate = "deepseek/deepseek-v4-pro-0813";
const token = name => `test.${Buffer.from(JSON.stringify({
  "https://api.openai.com/auth": { chatgpt_account_id: name },
})).toString("base64url")}.test`;
const quota = (used = 0, paid = false) => ({
  rate_limit: { allowed: used < 100, limit_reached: used >= 100, primary_window: { used_percent: used } },
  credits: { has_credits: paid, balance: paid ? "10" : "0" },
});
const settingsValue = {
  enabledBuiltinExtensions: [], sessionTitle: { enabled: false },
  compaction: { enabled: false },
  retry: { enabled: true, maxRetries: 0, baseDelayMs: 0, modelFallback: true,
    fallbackRevertPolicy: "never", hintedWaitCapMs: 0, probeBackMaxMs: 1,
    provider: { maxRetries: 0 },
    fallbackChains: { [`chatgpt-subscription/${primary}`]: [`chatgpt-subscription/${fallback}:medium`] } },
};
const context = { messages: [{ role: "user", content: "Audit.", timestamp: 1 }] };
let serial = 0;
function message(model, errorMessage, visible = false) {
  return {
    role: "assistant", provider: model.provider, model: model.id, api: model.api,
    content: visible || !errorMessage ? [{ type: "text", text: "OK" }] : [],
    stopReason: errorMessage ? "error" : "stop", timestamp: 1,
    ...(errorMessage ? { errorMessage } : {}),
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}
async function setup(t, { fail = () => undefined, usage = () => quota(), pinned = "a", settings = settingsValue } = {}) {
  const dir = qa.fixture(`fallback-audit-${++serial}`);
  const accounts = ["a", "b"].map(name => ({ name, access: token(name), refresh: `synthetic-${name}`, expires: 9e12 }));
  const credentials = AuthStorage.inMemory({
    "chatgpt-subscription": { type: "oauth", ...accounts[0], ...(pinned ? { pinned } : {}), accounts },
    openrouter: { type: "api_key", key: "synthetic-openrouter" },
  });
  const runtime = await ModelRuntime.create({ credentials, agentDir: dir, modelsPath: null, allowModelNetwork: false });
  const attempts = [];
  const produce = (model, _context, options) => {
    const account = accounts.find(a => a.access === options.apiKey)?.name ?? "explicit";
    const call = { model: model.id, account, reasoning: options.reasoning, sessionId: options.sessionId,
      affinitySessionId: options.affinitySessionId };
    attempts.push(call);
    const failure = fail(call, attempts.length);
    const result = message(model, failure?.error, failure?.visible);
    if (failure?.aborted) {
      result.stopReason = "aborted";
      result.abortSource = "provider";
    }
    return lazyStream(model, async () => (async function* () {
      yield { type: "start", partial: result };
      if (failure?.visible) yield { type: "text_delta", contentIndex: 0, delta: "OK", partial: result };
      yield failure?.error ? { type: "error", reason: "error", error: result } : { type: "done", reason: "stop", message: result };
    })());
  };
  await runtime.registerNativeProvider({
    ...runtime.getProvider("chatgpt-subscription"), stream: produce, streamSimple: produce,
  }, { refresh: false });
  await runtime.registerNativeProvider({
    ...runtime.getProvider("openrouter"), stream: produce, streamSimple: produce,
  }, { refresh: false });
  const resolve = runtime.credentialRotationSources.bind(runtime);
  runtime.credentialRotationSources = async (model, options) => {
    const sources = await resolve(model, options);
    if (sources) sources.getCodexUsage = slot => usage(slot.name, model.id);
    return sources;
  };
  const model = runtime.getModel("chatgpt-subscription", primary);
  const settingsManager = SettingsManager.inMemory(settings);
  runtime.setSettingsManager(settingsManager);
  async function session(pause = false) {
    const resourceLoader = new DefaultResourceLoader({
      cwd: dir, agentDir: dir, settingsManager, noExtensions: true, noSkills: true,
      noPromptTemplates: true, noThemes: true, noContextFiles: true, systemPrompt: "Reply briefly.",
    });
    await resourceLoader.reload();
    const { session } = await createAgentSession({
      cwd: dir, agentDir: dir, modelRuntime: runtime, authStorage: credentials,
      settingsManager, resourceLoader, model, thinkingLevel: "high",
      sessionManager: SessionManager.inMemory(dir), noTools: "all",
    });
    session.setSessionName("Fallback audit");
    t.after(() => session.dispose());
    if (pause) {
      const handlers = new Map();
      registerServerErrorPause({ on: (name, fn) => handlers.set(name, fn) }, {
        init: () => ({ parts: { store: { config: () => ({ pauseOnServerError: true }), appendEvent() {} } } }),
      });
      const original = session._emitExtensionEvent.bind(session);
      session._emitExtensionEvent = async event => {
        if (event.type === "message_end") {
          // An unrecognized provider prevents advisory status-page network I/O.
          const replacement = await handlers.get("message_end")({
            ...event, message: { ...event.message, provider: "audit-provider" },
          }, { hasUI: false });
          if (replacement) session._replaceMessageInPlace(event.message, replacement.message);
        }
        return original(event);
      };
    }
    return session;
  }
  return { runtime, credentials, attempts, model, dir, settingsManager, session };
}
const trace = f => f.attempts.map(a => `${a.model}/${a.account}`);
function record(t, f) { t.diagnostic(JSON.stringify(trace(f))); }

test("control: parent retry policy remains session scoped across shared runtime children", async t => {
  const f = await setup(t);
  const s = await f.session();
  assert.equal(f.runtime.getSessionRetrySettings(s.sessionId).fallbackRevertPolicy, "never");
  f.runtime.setSettingsManager(SettingsManager.inMemory({ retry: { pauseOnServerError: false } }));
  const sources = await f.runtime.credentialRotationSources(f.model, { affinitySessionId: s.sessionId });
  assert.equal(sources.recoveryPolicy.pauseOnServerError, true);
  s.dispose();
  assert.equal(f.runtime.getSessionRetrySettings(s.sessionId), undefined);
});

for (const error of ["429 rate limit", "401 unauthorized", "402 insufficient quota"]) {
  test(`control: ${error} exhausts accounts before model`, async t => {
    // 5.1.51 suppresses an account-wide billing limit across this provider's
    // models. Keep a same-provider rung first to prove it is bypassed.
    const settings = error.startsWith("402") ? {
      ...settingsValue, retry: { ...settingsValue.retry, fallbackChains: {
        [`chatgpt-subscription/${primary}`]: [
          `chatgpt-subscription/${fallback}:medium`, `openrouter/${alternate}:high`,
        ],
      } },
    } : settingsValue;
    const f = await setup(t, { settings, fail: call => call.model === primary ? { error } : undefined });
    const s = await f.session();
    await s.prompt("Audit.");
    record(t, f);
    assert.deepEqual(trace(f).slice(0, 2), [`${primary}/a`, `${primary}/b`]);
    assert.equal(s.model.id, error.startsWith("402") ? alternate : fallback);
    if (error.startsWith("402")) {
      assert.equal(s.model.provider, "openrouter");
      assert.equal(f.attempts.some(call => call.model === fallback), false);
      assert.equal(s._retryFallback.isProviderSpent("chatgpt-subscription"), true);
    }
  });
}

test("D1: visible quota failure must recover remaining accounts before model", async t => {
  const f = await setup(t, { fail: call => call.model === primary && call.account === "a"
    ? { error: "429 rate limit", visible: true } : undefined });
  const s = await f.session();
  await s.prompt("Audit.");
  record(t, f);
  assert.deepEqual(trace(f).slice(0, 2), [`${primary}/a`, `${primary}/b`]);
});

test("D2: usage_not_included must exhaust accounts before model", async t => {
  const f = await setup(t, { fail: call => call.model === primary && call.account === "a"
    ? { error: "usage_not_included" } : undefined });
  const s = await f.session();
  await s.prompt("Audit.");
  record(t, f);
  assert.deepEqual(trace(f).slice(0, 2), [`${primary}/a`, `${primary}/b`]);
});

for (const error of ["429 status code (no body)", "401 status code (no body)", "402 Payment Required"]) {
  test(`D2: terminal ${error} must retain status for account rotation`, async t => {
    const f = await setup(t, { fail: call => call.model === primary && call.account === "a"
      ? { error } : undefined });
    const s = await f.session();
    await s.prompt("Audit.");
    record(t, f);
    assert.deepEqual(trace(f).slice(0, 2), [`${primary}/a`, `${primary}/b`]);
  });
}

test("control: D3 conservatively admits paid quota only after included quota is exhausted", async t => {
  let includedAvailable = true;
  const f = await setup(t, { usage: name => quota(name === "a" && includedAvailable ? 0 : 100, name === "b"),
    fail: call => call.account === "a" ? { error: "429 rate limit" } : undefined });
  const result = await f.runtime.completeSimple(f.model, context, { sessionId: "paid" });
  record(t, f);
  t.diagnostic(`stopReason=${result.stopReason}; error=${result.errorMessage}`);
  assert.equal(result.stopReason, "error");
  assert.deepEqual(trace(f), [`${primary}/a`], "a rate limit alone does not authorize paid spending");
  includedAvailable = false;
  const paidResult = await f.runtime.completeSimple(f.model, context, { sessionId: "paid" });
  assert.equal(paidResult.stopReason, "stop");
  assert.deepEqual(trace(f), [`${primary}/a`, `${primary}/b`]);
});

test("D4: temporary quota-reader outage must not move a warm account", async t => {
  let unavailable = false;
  const f = await setup(t, { usage: name => {
    if (unavailable && name === "a") throw new Error("Codex quota admission unavailable (HTTP 503)");
    return quota();
  } });
  await f.runtime.completeSimple(f.model, context, { sessionId: "warm" });
  unavailable = true;
  const result = await f.runtime.completeSimple(f.model, context, { sessionId: "warm" });
  record(t, f);
  assert.deepEqual(trace(f), [`${primary}/a`], "unknown quota pauses rather than authorizing generation");
  assert.equal(result.stopReason, "error");
  assert.ok(result.errorMessage.startsWith("senpi:no-turn-retry:"));
});

test("D13: model-scoped cooldown on a pinned Codex account must preserve its healthy sibling", async t => {
  const f = await setup(t, { pinned: "a" });
  const sources = await f.runtime.credentialRotationSources(f.model, { sessionId: "model-cooldown" });
  assert.ok(sources, "the real model runtime exposes the stored Codex account pool");
  const now = Date.now();
  sources.now = () => now;
  const account = sources.credential.accounts.find(slot => slot.name === "a");
  assert.ok(account);
  const revision = await sources.repository.storedCredentialRevision(sources.providerId, account.name, {
    key: account.key, access: account.access, refresh: account.refresh,
  });
  const blockedUntil = now + 60_000;
  await sources.repository.mutateSlotState(sources.providerId, "stored", account.name, current => ({
    ...current,
    credentialRevision: revision,
    modelBlocks: { ...(current?.modelBlocks ?? {}), [f.model.id]: { blockedUntil } },
  }));
  sources.getCodexUsage = async () => quota();
  const attempts = [];
  const stream = streamWithCredentialRotation({
    sources, modelId: f.model.id, affinityKey: "model-cooldown",
    runAttempt: async slot => ({
      async *[Symbol.asyncIterator]() {
        attempts.push(slot.name);
        yield { type: "done", reason: "stop", message: message(f.model) };
      },
    }),
  });
  for await (const _event of stream) {}
  const state = await sources.repository.listSlots(sources.providerId, "stored");
  t.diagnostic(`selected=${JSON.stringify(attempts)}; modelBlock=${state.a?.modelBlocks?.[f.model.id]?.blockedUntil}`);
  assert.deepEqual(attempts, ["b"], "the model-blocked pin is unavailable, but its unblocked sibling can serve");
  assert.equal(state.a?.modelBlocks?.[f.model.id]?.blockedUntil, blockedUntil, "success on b must preserve a's separate model cooldown");
});

test("control: main session pause blocks 503 model fallback", async t => {
  const f = await setup(t, { fail: () => ({ error: "503 service unavailable" }) });
  const s = await f.session(true);
  await s.prompt("Audit.");
  record(t, f);
  assert.ok(f.attempts.length >= 1);
  assert.ok(f.attempts.every(call => call.model === primary && call.account === "a"));
  assert.equal(s.model.id, primary);
});

for (const error of ["503 service unavailable", "provider overloaded", "Provider stream stalled"]) {
  test(`D5: internal ${error} must pause without model fallback`, async t => {
    const f = await setup(t, { fail: call => call.model === primary ? { error } : undefined });
    const result = await streamInternalModel(f.runtime, f.model, context,
      { affinitySessionId: "warm", purpose: "title" },
      { settings: f.settingsManager, agentDir: f.dir }).result();
    record(t, f);
    assert.equal(result.model, primary);
    assert.equal(result.stopReason, "error");
  });
}

test("D5: internal thrown suppression marker must prevent fallback", async t => {
  const f = await setup(t);
  const result = await streamInternalModel(f.runtime, f.model, context, {}, {
    settings: f.settingsManager, agentDir: f.dir,
    streamFn: () => { throw new Error("senpi:no-turn-retry: provider overloaded"); },
  }).result();
  record(t, f);
  assert.equal(result.model, primary);
  assert.equal(result.stopReason, "error");
});

for (const error of ["503 upstream account service unavailable", "WebSocket closed 1006", "WebSocket connect timeout"]) {
  test(`D6: pause classifier must catch ${error}`, async t => {
    const f = await setup(t, { fail: call => call.model === primary ? { error } : undefined });
    const s = await f.session(true);
    await s.prompt("Audit.");
    record(t, f);
    t.diagnostic(`extension=${classifyFailure(error)} pool=${classifyCredentialFailure(new Error(error)).kind}`);
    assert.equal(s.model.id, primary);
  });
}

test("D6: provider timeout encoded as aborted must still pause", async t => {
  const f = await setup(t, { fail: call => call.model === primary
    ? { error: "Request timed out.", aborted: true } : undefined });
  const s = await f.session(true);
  await s.prompt("Audit.");
  record(t, f);
  assert.equal(s.model.id, primary);
});

test("D7: internal never-revert must retain the fallback beyond cooldown expiry", async t => {
  let now = 0;
  const cooldowns = new SelectorCooldowns(() => now, () => 0);
  const f = await setup(t, { fail: (call, n) => n <= 2 && call.model === primary
    ? { error: "usage_not_included" } : undefined });
  const config = { settings: f.settingsManager, agentDir: f.dir, cooldowns };
  await streamInternalModel(f.runtime, f.model, context, { affinitySessionId: "warm" }, config).result();
  now = 10 ** 12;
  await streamInternalModel(f.runtime, f.model, context, { affinitySessionId: "warm" }, config).result();
  record(t, f);
  assert.equal(f.attempts.at(-1).model, fallback);
});

test("control: main never-revert and per-entry thinking survive the next prompt", async t => {
  const f = await setup(t, { fail: call => call.model === primary ? { error: "usage_not_included" } : undefined });
  const s = await f.session();
  await s.prompt("Audit.");
  await s.prompt("Continue.");
  record(t, f);
  t.diagnostic(`model=${s.model.id}; thinking=${s.thinkingLevel}`);
  assert.equal(s.model.id, fallback);
  assert.equal(s.thinkingLevel, "medium");
  assert.equal(f.attempts.at(-1).reasoning, "medium");
});

test("control: known global pin change moves the existing session", async t => {
  const f = await setup(t);
  await f.runtime.completeSimple(f.model, context, { sessionId: "live" });
  await f.credentials.modify("chatgpt-subscription", async credential => ({ ...credential, pinned: "b" }));
  await f.runtime.completeSimple(f.model, context, { sessionId: "live" });
  record(t, f);
  assert.deepEqual(trace(f), [`${primary}/a`, `${primary}/b`]);
});

test("control: explicit request key bypasses pool; internal Codex snapshot does not", async t => {
  const f = await setup(t, { usage: name => quota(name === "a" ? 100 : 0) });
  await f.runtime.completeSimple(f.model, context, { apiKey: token("a") });
  await streamInternalModel(f.runtime, f.model, context, { apiKey: token("a"), affinitySessionId: "live" }).result();
  record(t, f);
  assert.deepEqual(trace(f), [`${primary}/a`, `${primary}/b`]);
});

test("D8: pre-resolved non-Codex internal key must not bypass the account pool", async t => {
  const dir = qa.fixture(`fallback-audit-api-${++serial}`);
  const credentials = AuthStorage.inMemory({
    openrouter: { type: "api_key", key: "synthetic-a", pinned: "a",
      accounts: [{ name: "a", key: "synthetic-a" }, { name: "b", key: "synthetic-b" }] },
  });
  const runtime = await ModelRuntime.create({ credentials, agentDir: dir, modelsPath: null, allowModelNetwork: false });
  const calls = [];
  const produce = (model, _context, options) => {
    calls.push(options.apiKey);
    const result = message(model, options.apiKey === "synthetic-a" ? "429 rate limit" : undefined);
    return lazyStream(model, async () => (async function* () {
      yield result.stopReason === "error" ? { type: "error", reason: "error", error: result }
        : { type: "done", reason: "stop", message: result };
    })());
  };
  await runtime.registerNativeProvider({ ...runtime.getProvider("openrouter"), stream: produce, streamSimple: produce }, { refresh: false });
  const model = runtime.getModels("openrouter")[0];
  const auth = await runtime.getAuth(model);
  const result = await streamInternalModel(runtime, model, context, { apiKey: auth.auth.apiKey,
    affinitySessionId: "live", purpose: "title" }, { authOrigin: "snapshot" }).result();
  t.diagnostic(`internal=${JSON.stringify(calls)}; stopReason=${result.stopReason}`);
  // Control exercises the same runtime, auth store, and transport without the snapshot.
  await runtime.completeSimple(model, context, { sessionId: "live" });
  t.diagnostic(`including direct control=${JSON.stringify(calls)}`);
  assert.equal(result.stopReason, "stop");
});

if (typeof ModelRuntime.prototype.prepareSimpleRequest === "function") {
  test("D12: beta.90 prewarm must use the first turn's quota-admitted account", { timeout: 5000 }, async t => {
    const { buildPromptCachePrefixRequest } = await qa.load("dist/core/prompt-cache-prefix-request.js");
    const { createSessionPrewarm } = await qa.load("dist/core/extensions/builtin/cache-keepalive/session-prewarm.js");
    const f = await setup(t, { usage: name => quota(name === "a" ? 100 : 0) });
    const sources = {
      ready: Promise.resolve(),
      agent: { state: { model: f.model, thinkingLevel: "high", tools: [] }, sessionId: "warm" },
      runner: { getPreviewUnsafeBeforeAgentStartPaths: () => [], hasHandlers: () => false,
        emitBeforeAgentStart: async () => ({ systemPrompt: "Audit." }) },
      modelRuntime: f.runtime, getServiceTier: () => undefined,
      getBaseSystemPrompt: () => "Audit.", getBaseSystemPromptOptions: () => undefined,
    };
    let settle, warmed, activity;
    const handlers = new Map();
    const complete = new Promise(resolve => { settle = resolve; });
    const prewarm = createSessionPrewarm({
      appendEntry: (_type, data) => settle(data),
      on: (name, handler) => handlers.set(name, handler),
    }, {
      isPrewarmModel: () => true,
      warm: async (_model, _context, options) => {
        warmed = options.apiKey === token("a") ? "a" : "b";
        return { supported: true, usage: { input: 1, output: 0, cacheRead: 0, cacheWrite: 1 } };
      },
    });
    t.after(() => handlers.get("session_shutdown")());
    prewarm.start({ model: f.model, isIdle: () => true, hasPendingMessages: () => false,
      getPromptCacheKeepAliveSettings: () => ({ enabled: true }),
      onUserActivity: callback => { activity = callback; return () => { activity = undefined; }; },
      getPromptCachePrefixRequest: ({ signal }) => buildPromptCachePrefixRequest(sources, signal) });
    // Native prewarm now waits for a draft edit instead of sending at session start.
    assert.equal(warmed, undefined);
    assert.equal(typeof activity, "function");
    activity("draft");
    const entry = await complete;
    assert.equal(entry.phase, "warmed");
    await f.runtime.completeSimple(f.model, context, { sessionId: "warm" });
    t.diagnostic(`prewarm=${warmed}; phase=${entry.phase}; first-turn=${f.attempts[0].account}`);
    assert.equal(warmed, f.attempts[0].account);
  });
}
