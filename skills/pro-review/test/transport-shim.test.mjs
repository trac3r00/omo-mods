import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { modelEvidence, resolveTransportCli } from "../scripts/pro-engine.mjs";
import { adaptConversationTurns, buildProSelectionExpression, matchesRecordedPrompt, requireProBeforeSubmission } from "../scripts/transport-shim.mjs";

const browserRoot = new URL("../src/browser/", new URL("file://" + resolveTransportCli()));

test("missing fingerprint recovery requires the same full prompt and latest-user pairing", () => {
  const expected = "Review this bounded protocol and return its unique nonce.";
  const current = { assistantFollowsLatestUser: true, lastUserContentText: expected };
  assert.equal(matchesRecordedPrompt(current, expected), true);
  assert.equal(matchesRecordedPrompt({ ...current, lastUserContentText: "A different task" }, expected), false);
  assert.equal(matchesRecordedPrompt({ ...current, assistantFollowsLatestUser: false }, expected), false);
  assert.equal(matchesRecordedPrompt(current, undefined), false);
});

test("current model evidence waits for the menu and rejects older Pro generations", async () => {
  for (const [label, expected] of [["6Pro", true], ["5.6Pro", false], ["6High", false]]) {
    let open = false;
    let mounted = false;
    let notify;
    const button = {
      textContent: "Thinking effortPro",
      getAttribute: () => String(open),
      click() {
        open = !open;
        queueMicrotask(() => notify?.());
      },
    };
    const document = {
      body: {},
      querySelector(selector) {
        return selector.startsWith("button") ? (mounted ? button : null)
          : open ? { textContent: label, getClientRects: () => [{}] } : null;
      },
    };
    class MutationObserver {
      constructor(callback) { notify = callback; }
      observe() {
        queueMicrotask(() => { mounted = true; notify?.(); });
      }
      disconnect() { notify = undefined; }
    }
    const result = await vm.runInNewContext(buildProSelectionExpression(), {
      document, MutationObserver, setTimeout, clearTimeout,
    });
    assert.equal(result.confirmed, expected);
    assert.equal(result.label, label);
    assert.equal(open, false);
  }
});

test("pinned current-strategy adapter compiles and records menu evidence", async () => {
  const { ensureModelSelection } = await import(new URL("actions/modelSelection.js", browserRoot));
  const Runtime = {
    evaluate: async ({ expression }) => {
      new vm.Script(expression);
      return { result: { value: { status: "already-selected", label: "6Pro" } } };
    },
  };
  const result = await ensureModelSelection(Runtime, "gpt-6-pro", () => {}, "current");
  assert.equal(result.resolvedLabel, "6Pro");
});

function turn(role, key) {
  const attributes = new Map([["data-turn-key", key]]);
  const unit = { getAttribute: () => `thread-${role}` };
  return {
    hasAttribute: (name) => attributes.has(name),
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, value),
    querySelectorAll: (selector) => selector === "[data-content-search-unit-key]" ? [unit] : [],
  };
}

test("adapter identifies current user and assistant turns when old selectors return none", async () => {
  // Given: the pinned transport runs against current ChatGPT turn wrappers.
  const user = turn("user", "user-turn");
  const assistant = turn("assistant", "assistant-turn");
  const document = {
    querySelectorAll: (selector) => selector === "div[data-turn-key]" ? [user, assistant] : [],
  };
  const { buildConversationTurnListExpression } = await import(new URL("conversationTurns.js", browserRoot));

  // When: the transport counts the conversation turns before reading their roles.
  const result = vm.runInNewContext(buildConversationTurnListExpression(), { document });

  // Then: both roles and message identities are available to the old readers.
  assert.equal(result.length, 2);
  assert.equal(user.getAttribute("data-message-author-role"), "user");
  assert.equal(user.getAttribute("data-message-id"), "user-turn");
  assert.equal(assistant.getAttribute("data-message-author-role"), "assistant");
});

test("unreviewed turn and submission source fails closed", () => {
  assert.throws(() => adaptConversationTurns("export const changed = true;"), /builder changed/);
  assert.throws(() => requireProBeforeSubmission("export const changed = true;"), /submission point changed/);
});

test("shared current wrapper yields distinct colon-keyed user and assistant units", async () => {
  const user = turn("user", "shared");
  const assistant = turn("assistant", "shared");
  user.setAttribute("data-content-search-unit-key", "fallback-turn-0:0:user");
  assistant.setAttribute("data-content-search-unit-key", "fallback-turn-0:2:assistant");
  const document = {
    querySelectorAll: (selector) => selector === "[data-content-search-unit-key]"
      ? [user, assistant] : [],
  };
  const { buildConversationTurnListExpression } = await import(new URL("conversationTurns.js", browserRoot));
  const result = vm.runInNewContext(buildConversationTurnListExpression(), { document });
  assert.equal(result.length, 2);
  assert.equal(user.getAttribute("data-message-author-role"), "user");
  assert.equal(assistant.getAttribute("data-message-author-role"), "assistant");
  assert.notEqual(user.getAttribute("data-message-id"), assistant.getAttribute("data-message-id"));
});

test("prompt identity reader normalizes current turns before querying user ids", async () => {
  // Given: the legacy user selector sees nothing until the shared adapter visits turns.
  const user = turn("user", "current-id");
  const document = {
    querySelectorAll: (selector) => selector === "div[data-turn-key]" ? [user]
      : selector === '[data-message-author-role="user"]' && user.hasAttribute("data-message-author-role") ? [user] : [],
  };
  const { readUserMessageIds } = await import(new URL("promptFingerprint.js", browserRoot));
  const runtime = {
    evaluate: async ({ expression }) => ({ result: { value: vm.runInNewContext(expression, { document }) } }),
  };

  // When: the transport captures the pre-submit message identities.
  const ids = await readUserMessageIds(runtime);

  // Then: the current turn is visible through the old role selector.
  assert.deepEqual(Array.from(ids), ["current-id"]);
});

test("publication rejects a generic Pro label without GPT-6 composer evidence", (t) => {
  // Given: a saved session labels a Pro chip, but not the model generation.
  const home = mkdtempSync(join(os.tmpdir(), "pro-review-evidence-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const session = join(home, "sessions", "selection");
  mkdirSync(session, { recursive: true });
  writeFileSync(join(session, "meta.json"), JSON.stringify({
    model: "gpt-6-pro", mode: "browser",
    browser: { config: { desiredModel: "Latest" }, modelSelection: { resolvedLabel: "Pro" }, harvest: { currentModelLabel: "Pro" } },
  }));

  // When: the engine checks the saved model identity.
  const evidence = modelEvidence("selection", home);

  // Then: a generic Pro marker does not authorize publication as GPT-6 Pro.
  assert.equal(evidence.ok, false);
});

test("publication accepts a recorded GPT-6 Pro composer selection", (t) => {
  // Given: the pinned picker recorded Latest plus Pro effort before submission.
  const home = mkdtempSync(join(os.tmpdir(), "pro-review-evidence-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const session = join(home, "sessions", "selection");
  mkdirSync(session, { recursive: true });
  writeFileSync(join(session, "meta.json"), JSON.stringify({
    model: "gpt-6-pro", mode: "browser",
    browser: { config: { desiredModel: "Latest" }, modelSelection: { resolvedLabel: "6Pro", status: "already-selected", source: "chatgpt-model-picker" } },
  }));
  writeFileSync(join(session, "output.log"), "[browser] Pre-submit GPT-6 Pro selection: 6Pro\n");

  // When: the engine checks the saved model identity.
  const evidence = modelEvidence("selection", home);

  // Then: this particular model is eligible for publication.
  assert.equal(evidence.ok, true);
  assert.equal(evidence.label, "6Pro");
});

for (const [flag, value, reason] of [
  ["--client", "codex", /requires --client chatgpt-pro/],
  ["--engine", "pane", /requires --engine pro/],
  ["--engine", "headless", /requires --engine pro/],
  ["--engine", "subagent", /requires --engine pro/],
  ["--model", "gpt-4.1", /requires --model gpt-6-pro/],
]) {
  test(`planning rejects ${flag} ${value} before writing a handoff`, () => {
    // Given: a caller explicitly requests a non-Pro route.
    const output = join(os.tmpdir(), "pro-review-should-not-create");

    // When: the planner receives the non-Pro request.
    const run = spawnSync(process.execPath, [
      new URL("../scripts/handoff.mjs", import.meta.url).pathname, "plan",
      flag, value, "--out", output,
    ], { encoding: "utf8" });

    // Then: the request fails at the selection boundary.
    assert.equal(run.status, 2);
    assert.match(run.stderr, reason);
  });
}
