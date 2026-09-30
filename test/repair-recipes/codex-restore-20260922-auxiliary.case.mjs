import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { generateSummaryMessage } = await qa.load("dist/core/extensions/builtin/compaction/speculative-summary.js");
const { lazyStream } = await qa.load("node_modules/@earendil-works/pi-ai/dist/index.js");

const root = qa.root + "/dist/core";
const agentDir = qa.fixture("codex-restore-20260922-auxiliary-state");
const primary = {
  id: "primary", name: "Primary", provider: "chatgpt-subscription", api: "openai-codex-responses",
  input: ["text", "image"], contextWindow: 100000, maxTokens: 4096,
  reasoning: false, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const secondary = { ...primary, id: "secondary", provider: "other", api: "openai-completions" };
const messages = [{ role: "user", content: "Summarize this request.", timestamp: 1 }];
const context = { systemPrompt: "Summarize.", messages };
const retrySettings = {
  modelFallback: true, chains: { "chatgpt-subscription/primary": ["other/secondary"] }, revertPolicy: "never",
};
const settings = { getRetryFallbackSettings: () => retrySettings };
function response(model, errorMessage) {
  return {
    role: "assistant", provider: model.provider, api: model.api, model: model.id,
    content: errorMessage ? [] : [{ type: "text", text: "<title>Restored Account Routing</title>" }],
    stopReason: errorMessage ? "error" : "stop", ...(errorMessage ? { errorMessage } : {}),
    timestamp: 1,
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}
function fixture({ failPrimary = false, imageFallback = true } = {}) {
  const attempts = [];
  const fallback = { ...secondary, input: imageFallback ? ["text", "image"] : ["text"] };
  const produce = (model, _context, options = {}) => {
    attempts.push({ model, options });
    const message = response(model, failPrimary && model.provider === primary.provider
      ? "No credential slots available: usage limit has been reached" : undefined);
    return lazyStream(model, async () => (async function* () {
      if (message.stopReason === "error") yield { type: "error", reason: "error", error: message };
      else yield { type: "done", reason: "stop", message };
    })());
  };
  const runtime = {
    stream: produce, streamSimple: produce,
    isUsingOAuth: (provider) => provider === primary.provider,
    getModel: (provider, id) => [primary, fallback].find((m) => m.provider === provider && m.id === id),
    getModels: () => [primary, fallback],
    isFallbackEligible: () => true, hasConfiguredAuth: () => true,
  };
  return { runtime, attempts };
}

test("speculative native seam removes pre-resolved OAuth so the pool can select an account", async () => {
  const f = fixture();
  const result = await generateSummaryMessage({
    context: { modelRegistry: { modelRuntime: f.runtime }, agentDir },
    snapshot: { model: primary, contextWindow: primary.contextWindow, systemPrompt: "Summarize." },
    auth: { apiKey: "stale-pre-resolved-token" }, messages,
    prompt: { system: "Summarize.", user: "Summarize the request." },
  });
  assert.equal(result.stopReason, "stop");
  assert.equal(f.attempts[0].options.apiKey, undefined);
  assert.equal(f.attempts[0].options.purpose, "speculative compaction");
});

test("internal fallback clears provider credentials and shares cooldowns across calls", async () => {
  const { streamInternalModel } = await import(`${root}/internal-model-request.js`);
  const { SelectorCooldowns } = await import(`${root}/retry-fallback/cooldown.js`);
  const f = fixture({ failPrimary: true });
  const events = [];
  const cooldowns = new SelectorCooldowns(() => 1000, () => 0);
  const config = { settings, cooldowns, agentDir, notify: (event) => events.push(event) };
  const options = { apiKey: "old", headers: { authorization: "old" }, env: { SECRET: "old" },
    extraBody: { providerOnly: true }, purpose: "title", affinitySessionId: "internal-test" };
  assert.equal((await streamInternalModel(f.runtime, primary, context, options, config).result()).stopReason, "stop");
  assert.equal((await streamInternalModel(f.runtime, primary, context, options, config).result()).stopReason, "stop");
  assert.deepEqual(f.attempts.map((a) => a.model.provider), ["chatgpt-subscription", "other", "other"]);
  for (const { options: sent } of f.attempts.slice(1)) {
    for (const key of ["apiKey", "headers", "env", "extraBody"]) assert.equal(sent[key], undefined);
    assert.equal(sent.affinitySessionId, "internal-test");
  }
  assert.ok(cooldowns.isSuppressed("chatgpt-subscription/primary"));
  assert.ok(events.every((e) => e.type === "internal_model_fallback" && e.source === "title"));
});

test("without a fallback chain native throws, rejected promises, and explicit non-OAuth keys retain identity", async () => {
  const { streamInternalModel } = await import(`${root}/internal-model-request.js`);
  const f = fixture();
  const failure = new Error("native failure");
  assert.throws(() => streamInternalModel(f.runtime, primary, context, {}, {
    agentDir, streamFn: () => { throw failure; },
  }), (error) => error === failure);
  const rejected = Promise.reject(failure);
  const returned = streamInternalModel(f.runtime, primary, context, {}, {
    agentDir, settings: { getRetryFallbackSettings: () => ({ ...retrySettings, chains: {} }) },
    streamFn: () => rejected,
  });
  assert.equal(returned, rejected);
  await assert.rejects(returned, (error) => error === failure);
  await streamInternalModel(f.runtime, secondary, context, { apiKey: "explicit" }, { agentDir }).result();
  assert.equal(f.attempts[0].options.apiKey, "explicit");
});

test("speculative fallback preserves typed primary stream and rejects text-only vision fallback", async () => {
  const f = fixture({ failPrimary: true });
  const result = await generateSummaryMessage({
    context: { modelRegistry: { modelRuntime: f.runtime }, agentDir,
      sessionSettings: settings },
    snapshot: { model: primary, contextWindow: primary.contextWindow, systemPrompt: "Summarize." },
    auth: { apiKey: "old" }, messages, prompt: { system: "Summarize.", user: "Summarize." },
  });
  assert.equal(result.provider, "other");
  assert.deepEqual(f.attempts.map((a) => a.model.provider), ["chatgpt-subscription", "other"]);
  const { streamInternalModel } = await import(`${root}/internal-model-request.js`);
  const noVision = fixture({ failPrimary: true, imageFallback: false });
  const failure = await streamInternalModel(noVision.runtime, primary, {
    messages: [{ role: "user", content: [{ type: "image", data: "AA==", mimeType: "image/png" }], timestamp: 1 }],
  }, {}, { settings, agentDir }).result();
  assert.equal(failure.stopReason, "error");
  assert.equal(noVision.attempts.length, 1);
});

test("native btw and look_at enter configured fallback without replacing the context model", async () => {
  const { default: btw } = await import(`${root}/extensions/builtin/btw/index.js`);
  const { runLookAt } = await import(`${root}/extensions/builtin/look-at/runner.js`);
  for (const source of ["btw", "look_at"]) {
    const f = fixture({ failPrimary: true });
    const notices = [];
    const ctx = {
      model: primary, cwd: agentDir, agentDir, mode: "print", hasUI: false,
      sessionSettings: settings,
      getSystemPrompt: () => "Reply briefly.",
      getImageSettings: () => ({ blockImages: false, autoResize: false }),
      getLookAtSettings: () => ({ models: ["chatgpt-subscription/primary"] }),
      sessionManager: { getEntries: () => [], getLeafId: () => null, getSessionId: () => source },
      modelRegistry: { modelRuntime: f.runtime, getAvailable: () => [primary],
        getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "old" }) },
      ui: { notify: (message, kind) => notices.push({ message, kind }) },
    };
    if (source === "btw") {
      let command;
      btw({ on() {}, getThinkingLevel: () => "off",
        registerCommand: (_name, definition) => { command = definition; } });
      await command.handler("Which account serves this?", ctx);
      assert.equal(notices.some((n) => n.kind === "error"), false);
      assert.ok(notices.some((n) => n.kind === "info"));
    } else {
      const result = await runLookAt({
        image_data: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
        goal: "Describe the image",
      }, undefined, ctx, { getOverride: () => ({}) });
      assert.ok(result.text);
    }
    assert.equal(ctx.model, primary);
    assert.deepEqual(f.attempts.map((a) => a.model.provider), ["chatgpt-subscription", "other"]);
    assert.equal(f.attempts[1].options.affinitySessionId, source);
  }
});

const token = (name) => `test.${Buffer.from(JSON.stringify({
  "https://api.openai.com/auth": { chatgpt_account_id: name },
})).toString("base64url")}.test`;

test("remote endpoint selects pooled account and derives replay provenance from it", async () => {
  const { runOpenAiRemoteCompaction } = await import(`${root}/extensions/builtin/compaction/openai-remote.js`);
  const calls = [];
  const result = await runOpenAiRemoteCompaction({
    model: { ...primary, baseUrl: "https://chatgpt.com/backend-api" },
    modelRegistry: {
      getApiKeyAndHeaders: async () => ({ ok: true, apiKey: token("stale") }),
      modelRuntime: {
        requestWithCredentialRotation: async (_model, options, attempt) => {
          assert.equal(options.apiKey, undefined);
          assert.equal(options.purpose, "remote compaction");
          calls.push("pool");
          return attempt({ options: { apiKey: token("selected"), headers: { "x-extension": "kept" } } });
        },
      },
    },
    getSystemPrompt: () => "Summarize.",
    sessionManager: { getSessionId: () => "remote-test" },
  }, {
    reason: "manual", requestId: "remote", signal: new AbortController().signal,
    branchEntries: [{ type: "message", id: "u", parentId: null, message: messages[0] }],
    preparation: { tokensBefore: 100, firstKeptEntryId: "u" },
  }, undefined, {
    fetch: async (_url, options) => {
      const headers = new Headers(options.headers);
      calls.push(headers.get("chatgpt-account-id"));
      assert.equal(headers.get("x-extension"), "kept");
      return Response.json({ output: [{ type: "compaction", encrypted_content: "checkpoint" }] });
    },
    // senpi 2026.9.29-5+ compacts the subscription lane through responses v2 on the stream runner (#2378).
    streamRunner: (model, _context, options) => lazyStream(model, async () => {
      calls.push(qa.accountOf(options.apiKey));
      assert.equal(options.headers["x-extension"], "kept");
      return qa.responsesV2Events(model);
    }),
  });
  assert.ok(result);
  assert.deepEqual(calls, ["pool", "selected"]);
  const { createOpenAiRemoteCompactionHeaders, openAiRemoteCompactionOrigin } =
    await import(`${root}/extensions/builtin/compaction/openai-remote-model.js`);
  const model = { ...primary, baseUrl: "https://chatgpt.com/backend-api" };
  const originFor = (account) => openAiRemoteCompactionOrigin(model,
    createOpenAiRemoteCompactionHeaders(model,
      { apiKey: token(account), headers: { "x-extension": "kept" } }, "remote-test"));
  assert.deepEqual(result.details.origin, originFor("selected"));
  assert.notDeepEqual(result.details.origin, originFor("stale"));
});
