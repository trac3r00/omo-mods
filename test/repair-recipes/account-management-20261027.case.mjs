import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { AuthStorage } = await qa.load("dist/core/auth-storage.js");
const { ModelRuntime } = await qa.load("dist/core/model-runtime.js");
const { default: accountExtension } = await qa.load("dist/core/extensions/builtin/account/index.js");
const { listSlots } = await qa.load("node_modules/@earendil-works/pi-ai/dist/auth/pool/slots.js");

test("native Anthropic login rejects duplicate keys and preserves the committed account receipt", async () => {
  const credentials = AuthStorage.inMemory({});
  const runtime = await ModelRuntime.create({
    credentials, agentDir: qa.fixture("management-login"), modelsPath: null, allowModelNetwork: false,
  });
  const receipts = [];
  const interaction = {
    prompt: async () => "synthetic-anthropic-key",
    notify() {}, onAccountCommitted: receipt => receipts.push(receipt),
  };
  await runtime.login("anthropic", "api_key", interaction);
  const before = structuredClone(await credentials.read("anthropic"));
  assert.equal(listSlots(before).length, 1);
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].providerId, "anthropic");
  await assert.rejects(runtime.login("anthropic", "api_key", interaction),
    error => error.message === "Anthropic API key is already added.");
  assert.deepEqual(await credentials.read("anthropic"), before);
  assert.equal(receipts.length, 1);
});

test("actual Anthropic account command manages accounts and preserves cancelled removal", async () => {
  const credentials = AuthStorage.inMemory({ anthropic: {
    type: "api_key", key: "synthetic-a",
    accounts: [{ name: "a", key: "synthetic-a" }, { name: "b", key: "synthetic-b" }],
  } });
  let command;
  accountExtension({ registerCommand: (_name, definition) => { command = definition; } });
  const notices = [];
  const choices = [];
  let confirmed = false;
  const context = {
    hasUI: true, mode: "tui", modelRegistry: { authStorage: credentials },
    ui: {
      select: async (_title, items) => {
        const next = choices.shift();
        return typeof next === "number" ? items[next] : next;
      },
      input: async () => "Work",
      confirm: async () => confirmed,
      notify: (message, kind) => notices.push({ message, kind }),
    },
  };
  assert.deepEqual(command.getArgumentCompletions("anth").map(item => item.value), ["anthropic"]);
  choices.push(0, "Pin", "Back");
  await command.handler("anthropic", context);
  assert.equal((await credentials.read("anthropic")).pinned, "a");
  choices.push(0, "Rename", "Back");
  await command.handler("anthropic", context);
  assert.equal(listSlots(await credentials.read("anthropic"))[0].displayName, "Work");
  const before = structuredClone(await credentials.read("anthropic"));
  choices.push(0, "Remove", "Back");
  await command.handler("anthropic", context);
  assert.deepEqual(await credentials.read("anthropic"), before);
  confirmed = true;
  choices.push(0, "Remove", "Back");
  await command.handler("anthropic", context);
  assert.deepEqual(listSlots(await credentials.read("anthropic")).map(slot => slot.name), ["b"]);
  await command.handler("anthropic list", { ...context, mode: "print", ui: {
    ...context.ui, select: async () => assert.fail("print mode must not open a picker"),
  } });
  assert.equal(notices.some(notice => notice.kind === "error"), false);
  assert.equal(JSON.stringify(notices).includes("synthetic-"), false);
});
