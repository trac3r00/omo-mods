import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { AuthStorage } = await qa.load("dist/core/auth-storage.js");
const { ModelRuntime } = await qa.load("dist/core/model-runtime.js");
const { runOpenAiRemoteCompaction } = await qa.load("dist/core/extensions/builtin/compaction/openai-remote.js");
const { lazyStream } = await qa.load("node_modules/@earendil-works/pi-ai/dist/index.js");

const token = name => `test.${Buffer.from(JSON.stringify({
  "https://api.openai.com/auth": { chatgpt_account_id: name },
})).toString("base64url")}.test`;
const quota = { rate_limit: { allowed: true, limit_reached: false, primary_window: { used_percent: 10 } } };
let serial = 0;

// Real ModelRuntime and account pool; only the Codex transport and the WHAM quota reader are synthetic.
async function compact(failure) {
  const dir = qa.fixture(`codex-remote-rotation-${++serial}`);
  const accounts = ["a", "b"].map(name => ({ name, access: token(name), refresh: `synthetic-${name}`, expires: 9e12 }));
  const credentials = AuthStorage.inMemory({ "chatgpt-subscription": { type: "oauth", ...accounts[0], pinned: "a", accounts } });
  const runtime = await ModelRuntime.create({ credentials, agentDir: dir, modelsPath: null, allowModelNetwork: false });
  const resolve = runtime.credentialRotationSources.bind(runtime);
  runtime.credentialRotationSources = async (model, options) => {
    const sources = await resolve(model, options);
    if (sources) sources.getCodexUsage = async () => quota;
    return sources;
  };
  const seen = [];
  const result = await runOpenAiRemoteCompaction({
    model: runtime.getModel("chatgpt-subscription", "gpt-6-astra"), modelRegistry: { modelRuntime: runtime },
    getSystemPrompt: () => "Summarize.", sessionManager: { getSessionId: () => "remote-rotation" },
  }, {
    reason: "manual", requestId: "remote", signal: new AbortController().signal,
    branchEntries: [{ type: "message", id: "u", parentId: null, message: { role: "user", content: "Summarize this.", timestamp: 1 } }],
    preparation: { tokensBefore: 100, firstKeptEntryId: "u" },
  }, undefined, {
    streamRunner: (model, _context, options) => lazyStream(model, async () => {
      const account = qa.accountOf(options.apiKey);
      seen.push(account);
      if (account !== "a") return qa.responsesV2Events(model);
      if (failure.status !== undefined) await options.onResponse?.({ status: failure.status, headers: {} }, model);
      return qa.responsesV2Events(model, failure.message);
    }),
  });
  return { seen, result };
}

for (const failure of [
  { transport: "SSE 200", status: 200, message: "Codex error: The usage limit has been reached" },
  { transport: "WebSocket", message: "Codex error: The usage limit has been reached" },
  { transport: "SSE 200", status: 200, message: "Codex error: usage_not_included" },
  { transport: "HTTP 429", status: 429, message: "rate limited" },
]) {
  test(`remote compaction moves to the next account on "${failure.message}" (${failure.transport})`, async () => {
    const { seen, result } = await compact(failure);
    assert.deepEqual(seen, ["a", "b"]);
    assert.ok(result);
  });
}

test("a non-credential stream failure stays on the account and falls back to local compaction", async () => {
  const { seen, result } = await compact({ status: 200, message: "Codex error: context_length_exceeded" });
  assert.deepEqual(seen, ["a"]);
  assert.equal(result, undefined);
});
