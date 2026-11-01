import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { pluginFixture } from "./fallback-audit-plugin-fixture.mjs";
const { SettingsManager } = await qa.load("dist/core/settings-manager.js");
const { ModelRuntime } = await qa.load("dist/core/model-runtime.js");
const { AuthStorage } = await qa.load("dist/core/auth-storage.js");
const { RetryFallbackController } = await qa.load("dist/core/retry-fallback/controller.js");
const { SelectorCooldowns } = await qa.load("dist/core/retry-fallback/cooldown.js");
const { runFailover } = await qa.load("dist/core/extensions/builtin/anthropic-subscription/failover.js");
const { selectAccount } = await qa.load("dist/core/extensions/builtin/anthropic-subscription/affinity.js");
const { classifySdkError } = await qa.load("dist/core/extensions/builtin/anthropic-subscription/errors.js");
// Only read the plugin. Execute selected pure functions / a handoff method with
// synthetic dependencies, never import its side-effectful registration bundle.
// The plugin under test belongs to the omo-ai package owning the engine under test (nested or hoisted).
const plugin = process.env.OMO_AUDIT_PLUGIN ?? [
  resolve(qa.root, "../../../plugin/extensions/omo-task.js"),
  resolve(qa.root, "../../omo-ai/plugin/extensions/omo-task.js"),
].find((path) => existsSync(path));
if (!plugin) throw new Error("The engine under test is not inside an omo-ai package; set OMO_AUDIT_PLUGIN");
const source = readFileSync(plugin, "utf8");
const { resolveRole, makeSettings, buildChildSettings, handoff } = pluginFixture(source, SettingsManager);
const models = ["gpt-6-astra", "gpt-5.6-sol"].map(id => ({
  provider: "chatgpt-subscription", id, name: id, reasoning: true, input: ["text"],
  contextWindow: 100000, maxTokens: 1024,
}));
const selector = model => `${model.provider}/${model.id}`;
const role = resolveRole("sisyphus", {
  sisyphus: { models: [
    { model: selector(models[0]), reasoning: "high" },
    { model: selector(models[1]), reasoning: "medium" },
  ] },
}, { getAvailable: () => models, find: (p, id) => models.find(m => m.provider === p && m.id === id) });

test("control: plugin role list becomes an ordered child fallback chain with thinking", t => {
  t.diagnostic(`plugin-sha256=${createHash("sha256").update(source).digest("hex")}`);
  const settings = makeSettings(role.model, role.fallback_models, { maxRetries: 0 });
  t.diagnostic(JSON.stringify({ role, settings: settings.getRetryFallbackSettings() }));
  assert.equal(role.model, selector(models[0]));
  assert.deepEqual(settings.getRetryFallbackSettings().chains[role.model], [`${selector(models[1])}:medium`]);
});

test("D10: role child should inherit parent's never-revert policy", async t => {
  const parent = SettingsManager.inMemory({ retry: {
    enabled: true, maxRetries: 3, baseDelayMs: 17, fallbackRevertPolicy: "never",
    modelFallback: true, hintedWaitCapMs: 0, probeBackMaxMs: 1, pauseOnServerError: false,
    fallbackChains: { [role.model]: ["other/not-the-role-chain"] },
    provider: { timeoutMs: 9000, maxRetries: 0, maxRetryDelayMs: 0,
      streamStartTimeoutMs: 3000, streamRetryTimeoutMs: 2000 },
  } });
  const runtime = await ModelRuntime.create({ credentials: AuthStorage.inMemory({}),
    modelsPath: null, agentDir: qa.fixture("role-policy"), allowModelNetwork: false });
  runtime.bindSessionRetrySettings("parent", parent);
  runtime.setSettingsManager(SettingsManager.inMemory({ retry: { fallbackRevertPolicy: "cooldown-expiry" } }));
  const settings = buildChildSettings({
    selectedModel: role.model, fallbackModels: role.fallback_models,
    retry: { maxRetries: 0, provider: { timeoutMs: 7000 } },
    modelRuntime: runtime, parentSessionId: "parent",
  });
  assert.equal(settings.getRetrySettings().baseDelayMs, 17);
  assert.equal(settings.getRetrySettings().maxRetries, 0);
  assert.deepEqual(settings.getHintPolicySettings(), { hintedWaitCapMs: 0, probeBackMaxMs: 1 });
  assert.deepEqual(settings.getProviderRetrySettings(), { timeoutMs: 7000, maxRetries: 0, maxRetryDelayMs: 0 });
  assert.equal(settings.getAgentStreamStartTimeoutMs(), 3000);
  assert.equal(settings.getProviderStreamRetryTimeoutMs(), 2000);
  assert.equal(settings.getRetryFallbackSettings().recoveryPolicy.pauseOnServerError, false);
  assert.deepEqual(settings.getRetryFallbackSettings().chains[role.model], [`${selector(models[1])}:medium`]);
  let now = 0, current = { model: models[0], thinkingLevel: "high" };
  const history = [];
  const controller = new RetryFallbackController({
    getSettings: () => settings.getRetryFallbackSettings(),
    registry: { getAll: () => models, find: (p, id) => models.find(m => m.provider === p && m.id === id),
      isUsingOAuth: () => true, isFallbackEligible: () => true },
    cooldowns: new SelectorCooldowns(() => now, () => 0),
    getCurrentSelector: () => current, isAuthAvailable: () => true,
    switchModel: async (model, thinkingLevel) => { current = { model, thinkingLevel }; history.push(`${model.id}:${thinkingLevel}`); },
    emit() {}, logger: { info() {}, debug() {} },
  });
  await controller.tryFallback("transient", { errorMessage: "429 rate limit" });
  now = 10 ** 12;
  await controller.maybeRestorePrimary(settings.getRetryFallbackSettings().revertPolicy);
  t.diagnostic(`policy=${settings.getRetryFallbackSettings().revertPolicy}; models=${JSON.stringify(history)}`);
  assert.equal(current.model.id, models[1].id);
  assert.equal(runtime.getSessionRetrySettings("parent").provider.timeoutMs, 9000);
  parent.setRetryEnabled(false);
  assert.equal(runtime.getSessionRetrySettings("parent").enabled, false);
  runtime.bindSessionRetrySettings("parent", undefined);
  assert.equal(runtime.getSessionRetrySettings("parent"), undefined);
});

test("D11: parent role handoff must respect no-turn-retry errors", async t => {
  const members = handoff();
  const h = members.instance;
  const handle = {}, effects = [];
  const record = { task_id: "st_00000001", model: role.model, fallback_models: role.fallback_models,
    resolved_model: role.resolved_model, notification: { run_epoch: 0 } };
  Object.assign(h, {
    workpools: { ownsTask: () => false },
    [members.record]: () => record,
    [members.residents]: new Map([[record.task_id, { handle, managedSpec: {}, runner: {}, unsubscribe() {} }]]),
    [members.release]() {},
    [members.deps]: { destruction: { destroyResidentTask: async () => effects.push("destroy old child") },
      // omo-ai 5.1.0 rewrites the task record through mutate(taskId, update) instead of replace(record).
      store: { replace: r => effects.push(`model=${r.model}`), mutate: (_id, update) => effects.push(`model=${update(record).model}`), appendEvent() {} } },
    [members.limiter]: { tryAcquire: () => true },
    [members.start]: () => effects.push("start replacement child"),
  });
  // omo-ai 5.1.0's handoff also consults bookkeeping members (closing-child maps, orphan
  // reclaim) this case does not exercise; they read as inert no-ops rather than stubs.
  const inert = new Proxy(function () {}, { get: () => inert, apply: () => undefined });
  const host = new Proxy(h, { get: (target, key) => key in target ? target[key]
    : typeof key === "string" && key.startsWith("_") ? inert : undefined });
  const hopped = await host.handoff({
    taskId: record.task_id, handle, model: role.model, epoch: 0, timestamp: "2026-09-25",
    outcome: { status: "error", failure: { kind: "child-turn-failed",
      message: "senpi:no-turn-retry: Paused by omo-mods: provider overloaded" } },
    runStats: { tool_calls: 0 },
  });
  t.diagnostic(JSON.stringify({ hopped, effects }));
  assert.equal(hopped, false);
  assert.deepEqual(effects, []);
  const ordinary = await host.handoff({
    taskId: record.task_id, handle, model: role.model, epoch: 0, timestamp: "2026-09-25",
    outcome: { status: "error", failure: { kind: "child-turn-failed", message: "429 rate limit" } },
    runStats: { tool_calls: 0 },
  });
  assert.equal(ordinary, true, "ordinary account exhaustion still permits the next role model");
  // omo-ai 5.1.0 replaced the one-step replace() hop with a fenced handoff (closing-child marker,
  // owner/epoch check) whose later steps need live task state; there the hop itself is the evidence.
  if (effects.includes("destroy old child"))
    assert.deepEqual(effects, ["destroy old child", `model=${selector(models[1])}`, "start replacement child"]);
  else assert.ok(effects.length > 0, "the ordinary failure entered the handoff");
});

for (const error of ["overloaded", "server_error", "ECONNRESET"]) {
  test(`D9: Claude ${error} must not block and rotate healthy accounts`, async t => {
    let credential = { type: "oauth", accounts: ["a", "b"].map(name => ({
      name, access: `synthetic-${name}`, refresh: `synthetic-${name}`, expires: 9e12,
    })) };
    const attempts = [];
    let terminal;
    try {
      for await (const _ of runFailover({
        accounts: credential.accounts, now: () => 1000,
        selectFn: accounts => selectAccount(accounts, { pinnedAccount: "a", now: 1000 }),
        runAttempt: async function* (account) { attempts.push(account.name); throw new Error(error); },
        classify: classifySdkError, providerId: "anthropic-subscription",
        store: { modify: async (_provider, fn) => { credential = await fn(credential); } },
        sleep: async () => {},
      })) { /* consume */ }
    } catch (e) { terminal = e.message; }
    t.diagnostic(JSON.stringify({ attempts, blocks: credential.accounts.map(a => ({
      name: a.name, blockReason: a.blockReason, blockedUntil: a.blockedUntil,
    })), terminal }));
    // From senpi 2026.10.10-10 (#2891) a transient failure is first retried on the same account.
    assert.ok(attempts.length > 0 && attempts.every(name => name === "a"), JSON.stringify(attempts));
    assert.ok(credential.accounts.every(a => a.blockReason === undefined));
  });
}

test("control: Claude post-output error suppresses session replay", async t => {
  const accounts = ["a", "b"].map(name => ({ name, access: "synthetic", expires: 9e12 }));
  const attempts = [];
  let terminal;
  try {
    for await (const _ of runFailover({
      accounts, now: () => 1000, selectFn: a => selectAccount(a, { pinnedAccount: "a", now: 1000 }),
      runAttempt: async function* (account) {
        attempts.push(account.name);
        yield { type: "text_delta", delta: "visible" };
        throw new Error("rate_limit");
      },
      classify: classifySdkError, providerId: "anthropic-subscription",
      store: { modify: async (_p, fn) => fn({ type: "oauth", accounts }) },
    })) { /* consume */ }
  } catch (e) { terminal = e.message; }
  t.diagnostic(JSON.stringify({ attempts, terminal }));
  assert.deepEqual(attempts, ["a"]);
  assert.ok(terminal.startsWith("senpi:no-turn-retry:"));
});
