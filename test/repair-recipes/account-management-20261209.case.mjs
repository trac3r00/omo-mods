import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

// Senpi 2026.11.30+ ships no dist/core modules: the public bundle and its shared chunks are the only entry points.
const { AuthStorage, ModelRuntime } = await qa.load("dist/bundle/index.js");
const shared = async (prefix) => import(pathToFileURL(qa.chunk(prefix)).href);
const helpers = { ...(await shared("chunk-QYM5IAUL")), ...(await shared("chunk-P2IWBEH5")) };
const HELPERS = ["getCredentialAccounts", "pinCredentialAccount", "removeCredentialAccount", "renameCredentialAccount", "accountDisplayNameCommand", "describeCredentialAccount"];

/** One function's source from bundle text: braces are matched outside strings and template text. */
function sourceOf(text, head) {
  const start = text.indexOf(head);
  assert.ok(start >= 0 && text.indexOf(head, start + 1) < 0, `Expected one ${head}`);
  let parens = 0;
  let open = start + head.length - 1;
  for (; ; open++) {
    if (text[open] === "(") parens++;
    else if (text[open] === ")" && --parens === 0) break;
  }
  const modes = [];
  let depth = 0;
  for (let at = text.indexOf("{", open); at < text.length; at++) {
    const char = text[at];
    const mode = modes.at(-1);
    if (mode === '"' || mode === "'" || mode === "`") {
      if (char === "\\") at++;
      else if (char === mode) modes.pop();
      else if (mode === "`" && char === "$" && text[at + 1] === "{") { modes.push(depth); depth++; at++; }
    } else if (char === '"' || char === "'" || char === "`") modes.push(char);
    else if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (modes.at(-1) === depth) modes.pop();
      else if (depth === 0) return text.slice(start, at + 1);
    }
  }
  assert.fail(`Unterminated ${head}`);
}

/** The patched `/account` command of one bundle copy, bound to the engine's own account helpers. */
function accountCommand(path) {
  const text = readFileSync(path, "utf8");
  const body = ["async function manageAnthropicAccounts(", "function accountExtension(", "async function showAccounts(", "function usage(", "function parseArgs2("]
    .map((head) => sourceOf(text, head)).join("\n");
  let command;
  new Function(...HELPERS, `${body}\nreturn accountExtension;`)(...HELPERS.map((name) => helpers[name]))({
    registerCommand: (_name, definition) => { command = definition; },
  });
  return command;
}

test("bundled Anthropic login rejects a duplicate key and keeps the committed account receipt", async () => {
  const credentials = AuthStorage.inMemory({});
  const runtime = await ModelRuntime.create({
    credentials, agentDir: qa.fixture("management-login"), modelsPath: null, allowModelNetwork: false,
  });
  const receipts = [];
  const interaction = {
    prompt: async () => "synthetic-anthropic-key",
    notify() {}, onAccountCommitted: (receipt) => receipts.push(receipt),
  };
  await runtime.login("anthropic", "api_key", interaction);
  const before = structuredClone(await credentials.read("anthropic"));
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].providerId, "anthropic");
  await assert.rejects(runtime.login("anthropic", "api_key", interaction),
    (error) => error.message === "Anthropic API key is already added.");
  assert.deepEqual(await credentials.read("anthropic"), before);
  assert.equal(receipts.length, 1);
  await runtime.login("anthropic", "api_key", { ...interaction, prompt: async () => "synthetic-second-key" });
  assert.equal(receipts.length, 2);
});

for (const copy of ["chunk-WN4FVA3S", "session-worker"]) {
  test(`${copy}: the Anthropic account command manages accounts and preserves a cancelled removal`, async () => {
    const credentials = AuthStorage.inMemory({ anthropic: {
      type: "api_key", key: "synthetic-a",
      accounts: [{ name: "a", key: "synthetic-a" }, { name: "b", key: "synthetic-b" }],
    } });
    const command = accountCommand(qa.chunk(copy));
    const names = async () => (await helpers.getCredentialAccounts(credentials, "anthropic")).map((account) => account.name);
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
    assert.deepEqual(command.getArgumentCompletions("anth").map((item) => item.value), ["anthropic"]);
    assert.deepEqual(command.getArgumentCompletions("anthropic re").map((item) => item.label), ["reset", "remove", "rename"]);
    choices.push(0, "Pin", "Back");
    await command.handler("anthropic", context);
    assert.equal((await credentials.read("anthropic")).pinned, "a");
    choices.push(0, "Rename", "Back");
    await command.handler("anthropic", context);
    assert.equal((await helpers.getCredentialAccounts(credentials, "anthropic"))[0].displayName, "Work");
    const before = structuredClone(await credentials.read("anthropic"));
    choices.push(0, "Remove", "Back");
    await command.handler("anthropic", context);
    assert.deepEqual(await credentials.read("anthropic"), before);
    confirmed = true;
    choices.push(0, "Remove", "Back");
    await command.handler("anthropic", context);
    assert.deepEqual(await names(), ["b"]);
    assert.equal(choices.length, 0);
    await command.handler("anthropic list", { ...context, mode: "print", ui: {
      ...context.ui, select: async () => assert.fail("print mode must not open a picker"),
    } });
    assert.deepEqual(notices.filter((notice) => notice.kind === "error"), []);
    assert.equal(JSON.stringify(notices).includes("synthetic-"), false);
  });

  test(`${copy}: login names the saved Anthropic account and still reports other providers' verification`, async () => {
    const text = readFileSync(qa.chunk(copy), "utf8");
    const methods = ["async showApiKeyLoginDialog(", "async loginProvider("].map((head) => sourceOf(text, head));
    const dialog = new Function("LoginDialogComponent", "promptAccountDisplayName", `return ({${methods.join(",")}});`)(
      class { signal = new AbortController().signal; }, helpers.promptAccountDisplayName,
    );
    const authStorage = AuthStorage.inMemory({});
    const modelRuntime = await ModelRuntime.create({
      credentials: authStorage, agentDir: qa.fixture(`login-${copy}`), modelsPath: null, allowModelNetwork: false,
    });
    const verified = [];
    const inputs = [];
    Object.assign(dialog, {
      session: { modelRegistry: { authStorage }, modelRuntime },
      editorContainer: { clear() {}, addChild() {} }, ui: { setFocus() {}, requestRender() {} },
      showAuthPrompt: async () => "synthetic-dialog-key", notifyAuthDialog() {},
      completeProviderAuthentication() {}, reportApiKeyVerification: (provider) => verified.push(provider),
      createExtensionUIContext: () => ({ input: async (title) => { inputs.push(title); return "Work"; }, notify() {} }),
    });
    await dialog.showApiKeyLoginDialog("openai", "OpenAI");
    await dialog.showApiKeyLoginDialog("anthropic", "Anthropic");
    assert.deepEqual(verified, ["openai", "anthropic"]);
    assert.equal(inputs.length, 1);
    const [account] = await helpers.getCredentialAccounts(authStorage, "anthropic");
    assert.equal(account.displayName, "Work");
  });
}

test("cursor position replies are accepted in standard and private form", async () => {
  const nested = (await qa.load("node_modules/@earendil-works/pi-tui/dist/terminal.js")).parseCursorPositionResponse;
  const bundled = new Function(`${sourceOf(readFileSync(qa.chunk("chunk-2RJYRSMG"), "utf8"), "function parseCursorPositionResponse(")}\nreturn parseCursorPositionResponse;`)();
  for (const parse of [nested, bundled]) {
    assert.deepEqual(parse("\x1b[12;5R"), { row: 12, column: 5 });
    assert.deepEqual(parse("\x1b[?12;5;1R"), { row: 12, column: 5, page: 1 });
    assert.equal(parse("\x1b[12;5~"), undefined);
  }
});

test("mouse capture leases follow the replacement renderer", async () => {
  const copies = [(await qa.load("node_modules/@earendil-works/pi-tui/dist/tui.js")).TUI, (await shared("chunk-2RJYRSMG")).TUI];
  for (const TUI of copies) {
    const renderer = () => {
      const tracking = [];
      return Object.defineProperties(Object.create(TUI.prototype), {
        mouseLeases: { value: new Map() }, mouseBlockers: { value: new Set() }, terminal: { value: {} },
        stopped: { value: false, writable: true }, placementEpoch: { value: 0, writable: true },
        mouseWriteUnsubscribe: { value: undefined, writable: true },
        applyMouseTracking: { value: (enabled) => tracking.push(enabled) }, calibrateMouseAnchor: { value: () => {} },
        tracking: { value: tracking },
      });
    };
    const previous = renderer();
    const next = renderer();
    const release = previous.acquireMouseCapture("question");
    assert.deepEqual(previous.tracking, [true]);
    previous.transferMouseCaptureTo(next);
    assert.equal(previous.mouseLeases.size, 0);
    assert.equal(next.mouseCaptureEnabled, true);
    next.syncMouseCaptureState();
    assert.deepEqual(next.tracking, [true]);
    release();
    assert.deepEqual(next.tracking, [true, false]);
    assert.deepEqual(previous.tracking, [true]);
    assert.equal(next.mouseLeases.size, 0);
  }
});

test("the launcher runs the repaired bundle in place instead of handing off to a runtime snapshot", async () => {
  const agentDir = qa.fixture("launcher-agent");
  const { stdout } = await promisify(execFile)(process.execPath, [join(qa.root, "dist/bundle/cli.js"), "--help"], {
    env: { ...process.env, FORCE_COLOR: "0", SENPI_CODING_AGENT_DIR: agentDir, OMO_CODING_AGENT_DIR: agentDir }, timeout: 60_000,
  });
  assert.match(stdout, /^Usage:/m);
  assert.equal(existsSync(join(agentDir, "runtime")), false);
});
