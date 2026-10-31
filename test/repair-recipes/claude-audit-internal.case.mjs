import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const lanePath = "dist/core/extensions/builtin/anthropic-subscription/";
const lane = await qa.load(lanePath + "auth-lane.js");
const { emptyCredential } = await qa.load(lanePath + "accounts.js");
const { AuthStorage } = await qa.load("dist/core/auth-storage.js");
const { streamAnthropicSubscription } = await qa.load(lanePath + "stream.js");
const { overrideSdkBoundary, resetSdkBoundary } = await qa.load(lanePath + "sdk-boundary.js");
const { overrideExecutableDeps, resetExecutableDeps } = await qa.load(lanePath + "executable.js");
const { registerClaudeAccountCommand } = await qa.load(lanePath + "account-command.js");
const { configFingerprint } = await qa.load(lanePath + "session-sync.js");
const { generateSessionTitle } = await qa.load("dist/core/session-title-generator.js");
const { streamInternalModel } = await qa.load("dist/core/internal-model-request.js");
const provider = "anthropic-subscription";
const now = 2_000_000_000_000;
const model = {
  id: "claude-sonnet-4-6", name: "Synthetic Claude", provider, api: "anthropic-subscription",
  contextWindow: 200_000, maxTokens: 8192, reasoning: false, input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
function prepare(name) {
  const path = join(qa.fixture(name), "auth.json");
  writeFileSync(path, JSON.stringify({ [provider]: {
    ...emptyCredential(), pinned: "b",
    accounts: ["a", "b"].map((name) => ({
      name, source: "login", access: `${name}-access`, refresh: `${name}-refresh`, expires: now + 3_600_000,
    })),
  } }));
  const store = AuthStorage.create(path);
  lane.overrideAuthLaneBoundary({ createStore: () => store, env: () => ({}), now: () => now });
  overrideExecutableDeps({ env: (name) => name === "CLAUDE_CODE_EXECUTABLE" ? "/synthetic/claude" : undefined, isFile: () => true });
  return store;
}
const context = { messages: [{ role: "user", content: "Audit account selection", timestamp: now }], tools: [] };
test.afterEach(() => {
  lane.resetAuthLaneBoundary();
  resetSdkBoundary();
  resetExecutableDeps();
});
test("PASS: title uses parent CLI pin; internal streams fail over before output", async () => {
  prepare("title");
  const callbacks = new Map();
  registerClaudeAccountCommand({
    registerFlag() {}, registerCommand() {}, getFlag: () => "a",
    on: (name, callback) => callbacks.set(name, callback),
  });
  const ctx = { sessionManager: { getSessionId: () => "title-parent" } };
  callbacks.get("session_start")({}, ctx);
  const attempts = [];
  overrideSdkBoundary({ query: ({ options }) => ({
    close() {}, async *[Symbol.asyncIterator]() {
      attempts.push(options.env.CLAUDE_CODE_OAUTH_TOKEN);
      if (options.env.CLAUDE_CODE_OAUTH_TOKEN === "a-access") {
        yield { type: "result", subtype: "error_during_execution", errors: ["rate_limit"] };
      } else {
        yield { type: "result", subtype: "success", result: "<title>Audit Claude Account Selection</title>" };
      }
    },
  }) });
  try {
    const title = await generateSessionTitle({
      model, firstPrompt: "Audit Claude subscription account selection",
      auth: {}, sessionId: "title-parent", baseOptions: { cwd: qa.fixture("title-cwd") },
      retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
      streamFn: (m, c, o) => streamInternalModel(
        { streamSimple: streamAnthropicSubscription }, m, c,
        { ...o, purpose: "title", affinitySessionId: "title-parent" }),
    });
    console.log("PASS_INTERNAL", JSON.stringify({ attempts, title }));
    assert.deepEqual(attempts, ["a-access", "b-access"]);
    assert.equal(title, "Audit Claude Account Selection");
  } finally {
    callbacks.get("session_shutdown")({}, ctx);
  }
});
test("D7: compaction's fresh sessionId must inherit the affinity parent's explicit CLI account pin", async () => {
  prepare("compaction");
  const callbacks = new Map();
  registerClaudeAccountCommand({
    registerFlag() {}, registerCommand() {}, getFlag: () => "a",
    on: (name, callback) => callbacks.set(name, callback),
  });
  const ctx = { sessionManager: { getSessionId: () => "compaction-parent" } };
  callbacks.get("session_start")({}, ctx);
  const attempts = [];
  overrideSdkBoundary({ query: ({ options }) => ({
    close() {}, async *[Symbol.asyncIterator]() {
      attempts.push(options.env.CLAUDE_CODE_OAUTH_TOKEN);
      yield { type: "result", subtype: "success", result: "summary" };
    },
  }) });
  try {
    const stream = streamInternalModel({ streamSimple: streamAnthropicSubscription }, model, context, {
      sessionId: "compaction-request-uuid", affinitySessionId: "compaction-parent", purpose: "compaction",
      cwd: qa.fixture("compaction-cwd"),
    });
    const result = await stream.result();
    assert.equal(result.stopReason, "stop", result.errorMessage);
    console.log("D7", JSON.stringify(attempts));
    assert.deepEqual(attempts, ["a-access"]);
  } finally {
    callbacks.get("session_shutdown")({}, ctx);
  }
});
test("D11: generated midnight date rollover must preserve the session fingerprint", () => {
  const options = { systemPrompt: "System\nCurrent date: 2026-09-25\nCurrent working directory: /audit" };
  const before = configFingerprint(options, context, "oauth-slots", "a");
  const after = configFingerprint({ ...options, systemPrompt: options.systemPrompt.replace("2026-09-25", "2026-09-26") },
    context, "oauth-slots", "a");
  console.log("D11", JSON.stringify({ before: before.systemPromptHash, after: after.systemPromptHash }));
  assert.equal(after.systemPromptHash, before.systemPromptHash);
});
test("D12: cancelling token refresh must not permanently auth-block that account", async () => {
  const store = prepare("abort");
  await store.modify(provider, async (current) => ({ ...current, pinned: "a",
    accounts: current.accounts.map((a) => a.name === "a" ? { ...a, expires: 0 } : a) }));
  const controller = new AbortController();
  lane.overrideAuthLaneBoundary({
    refresher: async (_refresh, signal) => {
      controller.abort(new Error("Operation aborted"));
      signal.throwIfAborted();
    },
  });
  try {
    for await (const _ of lane.queryWithAuthLane({
      signal: controller.signal, sessionId: "abort-refresh", prompt: "", providerSettings: {},
      buildOptions: () => ({}), query: () => { throw new Error("aborted request must not spawn"); },
    })) {}
  } catch {}
  const saved = (await store.read(provider)).accounts[0];
  console.log("D12", JSON.stringify(saved));
  assert.equal(saved.blockReason, undefined);
});
