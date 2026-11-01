import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
const { AuthStorage } = await qa.load("dist/core/auth-storage.js");
const { ModelRuntime } = await qa.load("dist/core/model-runtime.js");
const { createAgentSession } = await qa.load("dist/core/sdk.js");
const { DefaultResourceLoader } = await qa.load("dist/core/resource-loader.js");
const { SettingsManager } = await qa.load("dist/core/settings-manager.js");
const { SessionManager } = await qa.load("dist/core/session-manager.js");
const { emitAccountSwitch, subscribeAccountSwitch } = await qa.load("dist/core/credential-pool/account-notices.js");
const { streamInternalModel } = await qa.load("dist/core/internal-model-request.js");
const { runOpenAiRemoteCompaction } = await qa.load("dist/core/extensions/builtin/compaction/openai-remote.js");
const { lazyStream } = await qa.load("node_modules/@earendil-works/pi-ai/dist/index.js");

const settingsValue = {
  enabledBuiltinExtensions: [],
  retry: { enabled: true, maxRetries: 0, modelFallback: true, fallbackRevertPolicy: "never",
    fallbackChains: { "chatgpt-subscription/gpt-6-astra": ["openrouter/deepseek/deepseek-v4-pro-0813:max"] } },
  compaction: { enabled: true, reserveTokens: 512, keepRecentTokens: 1 },
};
const token = (name) => `test.${Buffer.from(JSON.stringify({
  "https://api.openai.com/auth": { chatgpt_account_id: name },
})).toString("base64url")}.test`;
const usage = (used) => ({
  rate_limit: { allowed: used < 100, limit_reached: used >= 100, primary_window: { used_percent: used } },
  credits: { has_credits: false, balance: "0" },
});
const userMessage = { role: "user", content: "Repair the credential account selector.", timestamp: 1 };
const context = { systemPrompt: "Reply briefly.", messages: [userMessage] };
function assistant(model, text = "<title>Restored Account Routing</title>") {
  return {
    role: "assistant", provider: model.provider, api: model.api, model: model.id,
    content: [{ type: "text", text }], stopReason: "stop", timestamp: 1,
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}
async function fixture(t, allExhausted = false) {
  const dir = mkdtempSync(qa.fixture("codex-restore-20260922-auxiliary-fixture-"));
  const accounts = ["exhausted", "ready"].map((name) => ({
    name, access: token(name), refresh: `test-refresh-${name}`, expires: 9e12,
  }));
  const credentials = AuthStorage.inMemory({
    "chatgpt-subscription": { type: "oauth", ...accounts[0], pinned: "exhausted", accounts },
    openrouter: { type: "api_key", key: "test-openrouter" },
  });
  const runtime = await ModelRuntime.create({ credentials, agentDir: dir, modelsPath: null, allowModelNetwork: false });
  const attempts = [];
  const produce = (model, _context, options) => {
    attempts.push({ model: `${model.provider}/${model.id}`, apiKey: options.apiKey, options });
    const message = assistant(model);
    return lazyStream(model, async () => {
      await options.onPayload?.({}, model);
      return (async function* () { yield { type: "done", reason: "stop", message }; })();
    });
  };
  for (const provider of ["chatgpt-subscription", "openrouter"]) {
    await runtime.registerNativeProvider({
      ...runtime.getProvider(provider), stream: produce, streamSimple: produce,
    }, { refresh: false });
  }
  const resolveSources = runtime.credentialRotationSources.bind(runtime);
  runtime.credentialRotationSources = async (model, options) => {
    const sources = await resolveSources(model, options);
    if (sources) sources.getCodexUsage = async (slot) => usage(allExhausted || slot.name === "exhausted" ? 100 : 0);
    return sources;
  };
  const model = runtime.getModel("chatgpt-subscription", "gpt-6-astra");
  assert.ok(model);
  assert.ok(runtime.getModel("openrouter", "deepseek/deepseek-v4-pro-0813"));
  return { dir, credentials, runtime, attempts, model };
}
async function sessionFor(t, f) {
  const settingsManager = SettingsManager.inMemory(settingsValue);
  const resourceLoader = new DefaultResourceLoader({
    cwd: f.dir, agentDir: f.dir, settingsManager, noExtensions: true, noSkills: true,
    noPromptTemplates: true, noThemes: true, noContextFiles: true, systemPrompt: "Reply briefly.",
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd: f.dir, agentDir: f.dir, modelRuntime: f.runtime, authStorage: f.credentials,
    settingsManager, resourceLoader, model: f.model,
    sessionManager: SessionManager.inMemory(f.dir), noTools: "all",
  });
  t.after(() => session.dispose());
  return session;
}

test("real title, manual compaction, and branch entry points use pooled configured fallback", async (t) => {
  for (const purpose of ["title", "compaction", "branch summary"]) {
    const f = await fixture(t, true);
    const session = await sessionFor(t, f);
    const events = [];
    session.subscribe((event) => events.push(event));
    if (purpose === "title") {
      await session._generateSessionTitle("Repair the account selector", f.model, new AbortController());
      assert.ok(session.sessionManager.getSessionName());
    } else {
      const first = session.sessionManager.appendMessage(userMessage);
      session.sessionManager.appendMessage(assistant(f.model, "Initial investigation."));
      session.sessionManager.appendMessage({ ...userMessage, content: "Continue the repair." });
      session.sessionManager.appendMessage(assistant(f.model, "The routing work is complete."));
      session.agent.state.messages = session.sessionManager.buildSessionContext().messages;
      if (purpose === "compaction") {
        const result = await session.compact();
        assert.ok(result.summary);
      } else {
        const result = await session.navigateTree(first, { summarize: true });
        assert.equal(result.cancelled, false);
        assert.ok(session.sessionManager.getEntries().some((entry) => entry.type === "branch_summary"));
      }
    }
    assert.ok(f.attempts.length > 0, purpose);
    assert.ok(f.attempts.every((attempt) => attempt.model === "openrouter/deepseek/deepseek-v4-pro-0813"), purpose);
    assert.ok(events.some((event) => event.type === "internal_model_fallback" && event.source === purpose), purpose);
    assert.equal(session.model.provider, "chatgpt-subscription");
    assert.ok(session._selectorCooldowns.isSuppressed("chatgpt-subscription/gpt-6-astra"));
  }
});

test("real pooled internal auth rotates, preserves explicit public overrides, and records selected metadata", async (t) => {
  const f = await fixture(t);
  let metadata;
  const events = [];
  const unsubscribe = subscribeAccountSwitch((event) => events.push(event));
  t.after(unsubscribe);
  for (let i = 0; i < 2; i++) {
    const result = await streamInternalModel(f.runtime, f.model, context, {
      apiKey: token("exhausted"), sessionId: "account-test", purpose: "title",
      onPayload: (_payload, _model, request) => { metadata = request; },
    }, { agentDir: f.dir }).result();
    assert.equal(result.stopReason, "stop");
  }
  assert.deepEqual(f.attempts.map((a) => a.apiKey), [token("ready"), token("ready")]);
  assert.equal(events.length, 1);
  assert.equal(events[0].source, "title");
  assert.equal(events[0].sessionId, "account-test");
  assert.equal(JSON.stringify(events).includes(token("ready")), false);
  for (const name of ["external", "exhausted"]) {
    await f.runtime.completeSimple(f.model, context, { apiKey: token(name) });
    assert.equal(f.attempts.at(-1).apiKey, token(name));
  }
  assert.equal(new Headers(metadata.headers).get("chatgpt-account-id"), "ready",
    "parent-owned ModelRuntime payload metadata must reflect the selected account");
});

test("session notices filter other sessions, isolate sync and async observers, and unsubscribe on disposal", { timeout: 10000 }, async (t) => {
  const f = await fixture(t);
  const session = await sessionFor(t, f);
  const events = [];
  const errors = [];
  const originalError = console.error;
  let resolveReports;
  const reported = new Promise((resolve) => { resolveReports = resolve; });
  console.error = (...args) => {
    errors.push(args);
    if (errors.length === 2) resolveReports();
  };
  t.after(() => { console.error = originalError; });
  session.subscribe((event) => { if (event.type === "account_failover") throw new Error("observer secret"); });
  session.subscribe(async (event) => { if (event.type === "account_failover") throw new Error("async observer secret"); });
  session.subscribe((event) => events.push(event));
  const notice = { provider: "chatgpt-subscription", from: "exhausted", to: "ready", reason: "quota", source: "title" };
  emitAccountSwitch({ ...notice, sessionId: "different-session" });
  assert.equal(events.length, 0);
  emitAccountSwitch({ ...notice, sessionId: session.sessionId, apiKey: "must-not-forward" });
  await reported;
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], { type: "account_failover", ...notice, sessionId: session.sessionId });
  assert.equal(JSON.stringify(errors).includes("observer secret"), false);
  session.dispose();
  emitAccountSwitch({ ...notice, sessionId: session.sessionId });
  assert.equal(events.length, 1);
});

for (const status of [401, 402, 403, 429]) {
  test(`remote HTTP ${status} keeps legacy local fallback and rotates a live pooled attempt`, async (t) => {
    const f = await fixture(t);
    const resolveSources = f.runtime.credentialRotationSources.bind(f.runtime);
    f.runtime.credentialRotationSources = async (model, options) => {
      const sources = await resolveSources(model, options);
      if (sources) sources.getCodexUsage = async () => usage(20);
      return sources;
    };
    for (const pooled of [false, true]) {
      const attempts = [];
      const result = await runOpenAiRemoteCompaction({
        model: f.model,
        modelRegistry: {
          modelRuntime: pooled ? f.runtime : {},
          getApiKeyAndHeaders: async () => ({ ok: true, apiKey: token("exhausted") }),
        },
        getSystemPrompt: () => "Summarize.",
        sessionManager: { getSessionId: () => `remote-${status}` },
      }, {
        reason: "manual", requestId: `remote-${status}`, signal: new AbortController().signal,
        branchEntries: [{ type: "message", id: "u", message: userMessage }],
        preparation: { tokensBefore: 100, firstKeptEntryId: "u" },
      }, undefined, {
        fetch: async (_url, options) => {
          const account = new Headers(options.headers).get("chatgpt-account-id");
          attempts.push(account);
          return account === "exhausted" ? new Response("synthetic account rejection", { status })
            : Response.json({ output: [{ type: "compaction", encrypted_content: "checkpoint" }] });
        },
        // senpi 2026.9.29-5+ compacts the subscription lane through responses v2 on the stream runner (#2378).
        streamRunner: (model, _context, options) => lazyStream(model, async () => {
          const account = qa.accountOf(options.apiKey);
          attempts.push(account);
          if (account !== "exhausted") return qa.responsesV2Events(model);
          await options.onResponse?.({ status, headers: {} }, model);
          return qa.responsesV2Events(model, "synthetic account rejection");
        }),
      });
      if (pooled) {
        assert.ok(result);
        assert.deepEqual(attempts, ["exhausted", "ready"]);
      } else {
        assert.equal(result, undefined);
        assert.deepEqual(attempts, ["exhausted"]);
      }
    }
  });
}
