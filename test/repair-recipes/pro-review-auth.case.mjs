import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { lazyStream } = await qa.load("node_modules/@earendil-works/pi-ai/dist/index.js");
const { streamSimple } = await qa.load("node_modules/@earendil-works/pi-ai/dist/compat.js");
const { default: btw } = await qa.load("dist/core/extensions/builtin/btw/index.js");
const { runLookAt } = await qa.load("dist/core/extensions/builtin/look-at/runner.js");
const { runOpenAiRemoteCompaction } = await qa.load("dist/core/extensions/builtin/compaction/openai-remote.js");
const { AuthStorage } = await qa.load("dist/core/auth-storage.js");
const { ModelRuntime } = await qa.load("dist/core/model-runtime.js");
const { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager } = await qa.load("dist/index.js");

const agentDir = qa.fixture("pro-review-auth-20260922-state");
const primary = {
  id: "primary", provider: "chatgpt-subscription", api: "openai-codex-responses",
  name: "Primary", input: ["text", "image"], contextWindow: 100000, maxTokens: 4096,
  baseUrl: "https://chatgpt.com/backend-api", reasoning: false,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const secondary = { ...primary, provider: "other", id: "secondary", api: "openai-completions" };
const imageArgs = {
  image_data: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  goal: "Describe the image",
};
const settings = { getRetryFallbackSettings: () => ({
  modelFallback: true, chains: { "chatgpt-subscription/primary": ["other/secondary"] }, revertPolicy: "never",
}) };
const token = (name) => `test.${Buffer.from(JSON.stringify({
  "https://api.openai.com/auth": { chatgpt_account_id: name },
})).toString("base64url")}.test`;
function produce(model, errorMessage) {
  const message = {
    role: "assistant", provider: model.provider, model: model.id, api: model.api,
    content: errorMessage ? [] : [{ type: "text", text: "<title>Healthy route</title>" }],
    timestamp: 1, stopReason: errorMessage ? "error" : "stop", errorMessage,
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
  return lazyStream(model, async () => (async function* () {
    if (errorMessage) yield { type: "error", reason: "error", error: message };
    else {
      yield { type: "text_delta", contentIndex: 0, delta: message.content[0].text, partial: message };
      yield { type: "done", reason: "stop", message };
    }
  })());
}
function context(authMode, fallback = true) {
  const attempts = [], notices = [];
  let authCalls = 0;
  const runtime = {
    isUsingOAuth: () => true,
    getModel: (provider, id) => [primary, secondary].find(m => m.provider === provider && m.id === id),
    getModels: () => [primary, secondary], isFallbackEligible: () => true, hasConfiguredAuth: () => true,
    streamSimple: (model, _context, options) => {
      attempts.push({ model, options });
      return produce(model, fallback && model === primary ? "401: auth refresh failed" : undefined);
    },
  };
  const ctx = {
    agentDir, cwd: agentDir, model: primary, sessionSettings: settings, mode: "print", hasUI: false,
    getSystemPrompt: () => "Reply briefly.",
    getImageSettings: () => ({ blockImages: false, autoResize: false }),
    getLookAtSettings: () => ({ models: ["chatgpt-subscription/primary"] }),
    sessionManager: { getEntries: () => [], getLeafId: () => null, getSessionId: () => "aux-test" },
    modelRegistry: { modelRuntime: runtime, getAvailable: () => [primary],
      getApiKeyAndHeaders: async () => {
        authCalls++;
        if (authMode === "reject") throw new Error("refresh failed");
        return authMode === "fail" ? { ok: false, error: "refresh failed" } : { ok: true, apiKey: "old" };
      } },
    ui: { notify: (message, kind) => notices.push({ message, kind }) },
  };
  return { ctx, attempts, notices, authCalls: () => authCalls };
}
for (const authMode of ["fail", "reject"]) {
  for (const source of ["btw", "look_at"]) {
    for (const fallback of [false, true]) {
      test(`${source}: ${authMode} preflight cannot block ${fallback ? "model fallback" : "healthy runtime account"}`, async () => {
        const f = context(authMode, fallback);
        if (source === "btw") {
          let command;
          btw({ on() {}, getThinkingLevel: () => "off", registerCommand: (_name, def) => { command = def; } });
          await command.handler("Which route?", f.ctx);
          assert.equal(f.notices.some(n => n.kind === "error"), false);
          assert.ok(f.notices.some(n => n.kind === "info" && n.message.includes("Healthy")));
        } else {
          const result = await runLookAt(imageArgs, undefined, f.ctx, { getOverride: () => ({}) });
          assert.equal(result.model, fallback ? "other/secondary" : "chatgpt-subscription/primary");
        }
        assert.equal(f.ctx.model, primary);
        assert.equal(f.authCalls(), 0);
        assert.deepEqual(f.attempts.map(a => a.model), fallback ? [primary, secondary] : [primary]);
      });
    }
  }
}
test("look_at attributes a successful fallback response, not the selected model", async () => {
  const f = context("ok");
  const result = await runLookAt(imageArgs, undefined, f.ctx, { getOverride: () => ({}) });
  assert.equal(result.model, "other/secondary");
  assert.equal(f.ctx.model, primary);
});
for (const source of ["btw", "look_at"]) {
  test(`${source}: no-runtime authentication error remains local`, async () => {
    const f = context("fail");
    delete f.ctx.modelRegistry.modelRuntime;
    if (source === "look_at") {
      await assert.rejects(runLookAt(imageArgs, undefined, f.ctx, { getOverride: () => ({}) }), /refresh failed/);
    } else {
      let command;
      btw({ on() {}, getThinkingLevel: () => "off", registerCommand: (_name, def) => { command = def; } });
      await command.handler("Question", f.ctx);
      assert.ok(f.notices.some(n => n.kind === "error"));
    }
    assert.equal(f.authCalls(), 1);
    assert.equal(f.attempts.length, 0);
  });
}
const remoteEvent = () => ({
  reason: "manual", requestId: "remote", signal: new AbortController().signal,
  branchEntries: [{ type: "message", id: "u", parentId: null,
    message: { role: "user", content: "Summarize this.", timestamp: 1 } }],
  preparation: { tokensBefore: 100, firstKeptEntryId: "u" },
});
for (const authMode of ["fail", "reject"]) {
  test(`remote: ${authMode} snapshot cannot block selected auth and configuration`, async () => {
    const seen = [];
    const f = context(authMode);
    f.ctx.prepareProviderRequest = async messages => ({
      messages,
      transformHeaders: async headers => ({ ...headers, "x-extension": "kept" }),
      transformPayload: async body => ({ ...body, instructions: `${body.instructions} transformed` }),
    });
    f.ctx.modelRegistry.modelRuntime.requestWithCredentialRotation = async (model, options, attempt) => {
      assert.equal(model, primary);
      assert.equal(options.apiKey, undefined);
      seen.push("pool");
      return attempt({
        model: { ...model, id: "upstream-primary", baseUrl: "https://example.test/backend-api" },
        options: { apiKey: token("selected"),
          headers: await options.transformHeaders({ "x-config": "retained" }),
          extraBody: { custom_body: "kept" } },
      });
    };
    const result = await runOpenAiRemoteCompaction(f.ctx, remoteEvent(), undefined, {
      fetch: async (url, options) => {
        const headers = new Headers(options.headers);
        const body = JSON.parse(options.body);
        seen.push(headers.get("chatgpt-account-id"));
        assert.match(String(url), /^https:\/\/example.test\/backend-api\//);
        assert.equal(headers.get("x-config"), "retained");
        assert.equal(headers.get("x-extension"), "kept");
        assert.equal(body.model, "upstream-primary");
        assert.equal(body.custom_body, "kept");
        assert.match(body.instructions, /transformed$/);
        return Response.json({ output: [{ type: "compaction", encrypted_content: "checkpoint" }] });
      },
      // senpi 2026.9.29-5+ compacts the subscription lane through responses v2 on the stream runner (#2378).
      streamRunner: (model, _context, options) => lazyStream(model, async () => {
        seen.push(qa.accountOf(options.apiKey));
        assert.equal(model.baseUrl, "https://example.test/backend-api");
        assert.equal(model.id, "upstream-primary");
        assert.equal(options.headers["x-config"], "retained");
        assert.equal(options.headers["x-extension"], "kept");
        assert.equal(options.extraBody.custom_body, "kept");
        const payload = await options.onPayload({ model: model.id, instructions: "Reply briefly.", input: [] }, model);
        assert.match(payload.instructions, /transformed$/);
        return qa.responsesV2Events(model);
      }),
    });
    assert.ok(result);
    assert.deepEqual(seen, ["pool", "selected"]);
    assert.equal(f.authCalls(), 0);
  });
}
test("remote: legacy no-runtime endpoint still uses resolved auth", async () => {
  const f = context("ok");
  delete f.ctx.modelRegistry.modelRuntime;
  f.ctx.modelRegistry.getApiKeyAndHeaders = async () => ({ ok: true, apiKey: token("legacy") });
  const result = await runOpenAiRemoteCompaction(f.ctx, remoteEvent(), undefined, {
    fetch: async (_url, options) => {
      assert.equal(new Headers(options.headers).get("chatgpt-account-id"), "legacy");
      return Response.json({ output: [{ type: "compaction", encrypted_content: "checkpoint" }] });
    },
    streamRunner: (model, _context, options) => lazyStream(model, async () => {
      assert.equal(qa.accountOf(options.apiKey), "legacy");
      return qa.responsesV2Events(model);
    }),
  });
  assert.ok(result);
});
test("remote: HTTP credential failure remains numeric and retries a healthy prepared account", async () => {
  const f = context("reject");
  const accounts = [];
  f.ctx.modelRegistry.modelRuntime.requestWithCredentialRotation = async (model, _options, attempt) => {
    await assert.rejects(attempt({ model, options: { apiKey: token("failed") } }),
      error => error.status === 401 && error.message.startsWith("401:"));
    return attempt({ model, options: { apiKey: token("healthy") } });
  };
  const result = await runOpenAiRemoteCompaction(f.ctx, remoteEvent(), undefined, {
    fetch: async (_url, options) => {
      const account = new Headers(options.headers).get("chatgpt-account-id");
      accounts.push(account);
      return account === "failed"
        ? new Response("invalid account", { status: 401 })
        : Response.json({ output: [{ type: "compaction", encrypted_content: "checkpoint" }] });
    },
    streamRunner: (model, _context, options) => lazyStream(model, async () => {
      const account = qa.accountOf(options.apiKey);
      accounts.push(account);
      if (account !== "failed") return qa.responsesV2Events(model);
      await options.onResponse?.({ status: 401, headers: {} }, model);
      return qa.responsesV2Events(model, "invalid account");
    }),
  });
  assert.ok(result);
  assert.deepEqual(accounts, ["failed", "healthy"]);
});
test("remote: caller cancellation aborts the selected endpoint without failover", { timeout: 2000 }, async () => {
  const f = context("reject");
  const entered = Promise.withResolvers();
  const controller = new AbortController();
  let attempts = 0;
  let requestSignal;
  f.ctx.modelRegistry.modelRuntime.requestWithCredentialRotation = async (model, options, attempt) => {
    attempts++;
    return attempt({ model, options: { apiKey: token("selected"), signal: options.signal } });
  };
  const pending = runOpenAiRemoteCompaction(f.ctx, { ...remoteEvent(), signal: controller.signal }, undefined, {
    fetch: (_url, options) => new Promise((_resolve, reject) => {
      requestSignal = options.signal;
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
      entered.resolve();
    }),
    streamRunner: (model, _context, options) => lazyStream(model, async () => {
      requestSignal = options.signal;
      const aborted = new Promise((resolve) => options.signal.addEventListener("abort", resolve, { once: true }));
      entered.resolve();
      await aborted;
      return qa.responsesV2Events(model, "Request was aborted", "aborted");
    }),
  });
  await entered.promise;
  controller.abort(new Error("cancelled by caller"));
  // Through 5.1.0 runWithRemoteTimeout forwards the cancellation as a fresh AbortError; responses v2
  // (5.1.4+, #2378) settles it as an aborted stream. Either way the selected request is aborted, once.
  const outcome = await pending.then((value) => ({ value }), (error) => ({ error }));
  assert.ok(outcome.error ? outcome.error.name === "AbortError" : outcome.value === undefined, String(outcome.error));
  assert.equal(requestSignal.aborted, true);
  assert.equal(attempts, 1);
});

async function sessionFixture(t, override = false, compat = false, coreOnly = false) {
  const credentials = AuthStorage.inMemory({
    "chatgpt-subscription": { type: "api_key", key: "fake-primary" },
    openai: { type: "api_key", key: "fake-secondary" },
  });
  const runtime = await ModelRuntime.create({ credentials, agentDir, modelsPath: null, allowModelNetwork: false });
  const model = runtime.getModel("chatgpt-subscription", "gpt-6-astra");
  const fallback = runtime.getModel("openai", "gpt-4.1");
  assert.ok(model); assert.ok(fallback);
  const calls = [];
  const provider = runtime.getProvider("openai");
  const stream = (m, _c, opts) => { calls.push({ model: m, options: opts }); return produce(m); };
  await runtime.registerNativeProvider({ ...provider, stream, streamSimple: stream }, { refresh: false });
  const settingsManager = SettingsManager.inMemory({
    ...(coreOnly ? { disabledBuiltinExtensions: ["compaction"] } : {}),
    retry: { enabled: true, maxRetries: 0, modelFallback: true, fallbackRevertPolicy: "never",
      fallbackChains: { "chatgpt-subscription/gpt-6-astra": ["openai/gpt-4.1"] } },
    compaction: { enabled: true, keepRecentTokens: 0, reserveTokens: 1024,
      ...(override ? { model: "openai/gpt-4.1" } : {}) },
  });
  const resourceLoader = new DefaultResourceLoader({
    cwd: agentDir, agentDir, settingsManager, noExtensions: true, noSkills: true,
    noPromptTemplates: true, noThemes: true, noContextFiles: true, systemPrompt: "Summarize.",
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd: agentDir, agentDir, modelRuntime: runtime, authStorage: credentials,
    settingsManager, resourceLoader, model, sessionManager: SessionManager.inMemory(), noTools: "all",
  });
  t.after(() => session.dispose());
  if (compat) session.agent.streamFunction = streamSimple;
  const getAuth = runtime.getAuth.bind(runtime);
  runtime.getAuth = async (m, options) => {
    if (m.provider === model.provider) throw new Error("primary refresh failed");
    return getAuth(m, options);
  };
  for (let i = 0; i < 3; i++) {
    const message = { role: "user", content: `Request ${i}: ${"summarize ".repeat(100)}`, timestamp: i + 1 };
    session.sessionManager.appendMessage(message);
  }
  session.agent.state.messages = session.sessionManager.buildSessionContext().messages;
  return { session, calls, model };
}
test("automatic compaction resolves healthy override despite primary auth rejection", async t => {
  const { session, calls, model } = await sessionFixture(t, true);
  const events = [];
  session.subscribe(e => events.push(e));
  await session._runAutoCompaction("threshold", false);
  assert.ok(calls.length > 0);
  assert.ok(calls.every(c => c.model.provider === "openai"));
  assert.equal(session.model, model);
  assert.ok(session.sessionManager.getBranch().some(e => e.type === "compaction"));
  assert.equal(events.filter(e => e.type === "compaction_start").length, 1);
  assert.equal(events.filter(e => e.type === "compaction_end").length, 1);
  assert.equal(session.isCompacting, false);
});
test("manual compaction with compat stream reaches configured model fallback", async t => {
  const { session, calls } = await sessionFixture(t, false, true);
  const result = await session.compact();
  assert.ok(result.summary);
  assert.ok(calls.length > 0);
  assert.equal(session.isCompacting, false);
});
test("title with compat stream reaches configured model fallback after auth rejection", async t => {
  const { session, calls, model } = await sessionFixture(t, false, true);
  const errors = [];
  session._extensionRunner.onError(error => errors.push(error));
  await session._generateSessionTitle("Describe the work", model, new AbortController());
  assert.ok(session.sessionManager.getSessionName(), JSON.stringify(errors));
  assert.equal(calls.length, 1);
  assert.equal(session.model, model);
});
test("default automatic compaction resolves override after primary auth rejection", async t => {
  const { session, calls, model } = await sessionFixture(t, true, false, true);
  const events = [];
  session.subscribe(e => events.push(e));
  await session._runAutoCompaction("threshold", false);
  assert.ok(calls.length > 0, JSON.stringify(events));
  assert.ok(calls.every(c => c.model.provider === "openai"));
  assert.equal(session.model, model);
  assert.ok(session.sessionManager.getBranch().some(e => e.type === "compaction"));
  assert.equal(events.filter(e => e.type === "compaction_start").length, 1);
  assert.equal(events.filter(e => e.type === "compaction_end").length, 1);
  assert.equal(session.isCompacting, false);
});
test("default automatic compaction cancellation owns one terminal lifecycle transition", async t => {
  const { session, calls } = await sessionFixture(t, true, false, true);
  const events = [];
  session.subscribe(e => {
    events.push(e);
    if (e.type === "compaction_start") session.abortCompaction();
  });
  await session._runAutoCompaction("threshold", false);
  assert.equal(calls.length, 0);
  assert.equal(session.sessionManager.getBranch().some(e => e.type === "compaction"), false);
  assert.equal(events.filter(e => e.type === "compaction_end").length, 1);
  assert.equal(events.find(e => e.type === "compaction_end").aborted, true);
  assert.equal(session.isCompacting, false);
});
test("look_at cancellation reaches the running request without fallback", { timeout: 2000 }, async () => {
  const f = context("reject");
  const entered = Promise.withResolvers();
  const controller = new AbortController();
  let aborted;
  f.ctx.modelRegistry.modelRuntime.streamSimple = (model, _context, options) => {
    const done = new Promise(resolve => {
      options.signal.addEventListener("abort", () => {
        aborted = options.signal.aborted;
        resolve({ provider: model.provider, model: model.id, stopReason: "aborted", content: [] });
      }, { once: true });
    });
    entered.resolve();
    return { result: () => done };
  };
  f.ctx.sessionSettings = { getRetryFallbackSettings: () => ({ modelFallback: false, chains: {} }) };
  const pending = runLookAt(imageArgs, controller.signal, f.ctx, { getOverride: () => ({}) });
  await entered.promise;
  controller.abort();
  await assert.rejects(pending, /aborted/);
  assert.equal(aborted, true);
});
test("no-runtime look_at passes resolved request configuration to its legacy runner", async () => {
  const f = context("ok");
  delete f.ctx.modelRegistry.modelRuntime;
  const auth = { ok: true, apiKey: "legacy", headers: { "x-test": "kept" }, extraBody: { value: 1 } };
  f.ctx.modelRegistry.getApiKeyAndHeaders = async () => auth;
  const result = await runLookAt(imageArgs, undefined, f.ctx, { getOverride: () => ({}) }, {
    streamRunner: (model, _context, options) => {
      assert.equal(options.apiKey, auth.apiKey);
      assert.deepEqual(options.headers, auth.headers);
      assert.deepEqual(options.extraBody, auth.extraBody);
      return produce(model);
    },
  });
  assert.equal(result.model, "chatgpt-subscription/primary");
});
