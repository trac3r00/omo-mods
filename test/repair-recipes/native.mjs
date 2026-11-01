import * as qa from "./fixture.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

const base = qa.root;
const dir = qa.fixture("native");
const entry = `${base}/dist/bundle/cli.js`;
const env = {
  SENPI_TEST_PACKAGE_ROOT: base,
  PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
  SENPI_CODING_AGENT_DIR: `${dir}/agent`, OMO_CODING_AGENT_DIR: `${dir}/agent`,
  SENPI_OFFLINE: "1", PI_OFFLINE: "1",
};
const args = ["--offline", "--no-tools", "--no-extensions", "--no-skills",
  "--no-context-files", "--no-prompt-templates", "--extension", fileURLToPath(new URL("./native-extension.mjs", import.meta.url))];


assert.ok(process.env.OMO_TEST_MEMORY_SUPERVISOR, "Set OMO_TEST_MEMORY_SUPERVISOR to the official OmO memory supervisor");
mkdirSync(dir + "/agent", { recursive: true });
mkdirSync(dir + "/memory", { recursive: true });
const accounts = ["quota-a", "quota-b"].map(name => ({ name,
  access: "test." + Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: name } })).toString("base64url") + ".test",
  refresh: "test-refresh-" + name, expires: 9e12,
}));
writeFileSync(dir + "/agent/auth.json", JSON.stringify({ "chatgpt-subscription": { type: "oauth", ...accounts[0], pinned: "quota-a", accounts } }));
writeFileSync(dir + "/agent/settings.json", JSON.stringify({
  retry: { enabled: false, maxRetries: 0, modelFallback: false },
  compaction: { enabled: true, reserveTokens: 512, keepRecentTokens: 1 },
}));
writeFileSync(dir + "/memory/launch.json", JSON.stringify({ command: process.execPath,
  args: [entry, ...args, "--no-session", "--model", "chatgpt-subscription/gpt-6-astra", "--thinking", "low", "--mode", "json", "--print", "Verify memory account routing."],
  cwd: dir, env: { ...env, SENPI_MEMORY_REFLECTION: "1" },
}));

async function run(command, argv, options = {}) {
  const child = spawn(command, argv, {
    env, cwd: dir, stdio: ["pipe", "pipe", "pipe", "pipe"],
    signal: AbortSignal.timeout(90_000), ...options,
  });
  const closed = once(child, "close");
  child.stdio[3]?.resume();
  let stdout = "", stderr = "";
  child.stdout.on("data", data => { stdout += data; });
  child.stderr.on("data", data => { stderr += data; });
  if (argv.includes("--child-bootstrap")) child.stdin.write("START\n");
  else child.stdin.end();
  const [code] = await closed;
  assert.equal(code, 0, stderr);
  assert.match(stdout, /QA_ROUTING_OK/);
  const events = stdout.split("\n").filter(line => line.startsWith("{")).map(line => JSON.parse(line));
  const notice = events.find(event => event.type === "account_failover");
  assert.equal(notice?.from, "quota-a");
  assert.equal(notice?.to, "quota-b");
  assert.ok(Object.keys(notice).every(key =>
    ["type", "provider", "from", "to", "reason", "sessionId", "source"].includes(key)));
  assert.equal(JSON.stringify(notice).includes("test-refresh"), false);
  assert.match(stderr, /Account fallback: chatgpt-subscription\/quota-a -> quota-b/);
  return notice;
}

await run(process.execPath, [entry, ...args, "--no-session", "--model", "chatgpt-subscription/gpt-6-astra",
  "--thinking", "low", "--mode", "json", "--print", "Verify restored account routing."]);
console.log("CLI_RESTORE_OK: bundled CLI selected included quota and rendered one safe notice");
const memoryNotice = await run(process.execPath, [
  process.env.OMO_TEST_MEMORY_SUPERVISOR,
  "--child-bootstrap", `${dir}/memory`,
]);
assert.equal(memoryNotice.source, "memory reflection");
console.log("MEMORY_RESTORE_OK: native supervisor child used restored routing and source-specific notice");

const rpc = spawn(process.execPath, [entry, ...args, "--mode", "rpc", "--multi-session",
  "--session-runtime", "worker", "--session-dir", `${dir}/sessions`], {
  env: { ...env, QA_WORKER: "1" }, cwd: dir, stdio: ["pipe", "pipe", "pipe"],
  signal: AbortSignal.timeout(90_000),
});
const closed = once(rpc, "close");
const pending = new Map();
const observers = new Set();
let sequence = 0, stderr = "";
rpc.stderr.on("data", data => { stderr += data; });
createInterface({ input: rpc.stdout }).on("line", line => {
  if (!line.startsWith("{")) return;
  const event = JSON.parse(line);
  if (event.type === "response" && pending.has(event.id)) {
    const deferred = pending.get(event.id);
    pending.delete(event.id);
    event.success ? deferred.resolve(event.data) : deferred.reject(new Error(JSON.stringify(event)));
  }
  for (const observer of observers) {
    if (observer.matches(event)) {
      observers.delete(observer);
      observer.resolve(event);
    }
  }
});
const request = command => new Promise((resolve, reject) => {
  const id = `qa-${++sequence}`;
  pending.set(id, { resolve, reject });
  rpc.stdin.write(`${JSON.stringify({ ...command, id })}\n`);
});
const observe = matches => new Promise(resolve => observers.add({ matches, resolve }));
try {
  const opened = await request({ type: "open_session", cwd: dir, provider: "chatgpt-subscription",
    modelId: "gpt-6-astra", thinkingLevel: "low", kind: "worker", auto_title: true });
  const notice = observe(event => event.type === "account_failover" && event.sessionId === opened.sessionId);
  const titled = observe(event => event.type === "session_info_changed" && typeof event.name === "string");
  const finished = observe(event => event.type === "agent_end" && event.sessionId === opened.sessionId);
  await request({ type: "prompt", sessionId: opened.sessionId, message: "Verify restored worker routing." });
  assert.match(JSON.stringify((await finished).messages), /QA_ROUTING_OK/);
  assert.equal((await notice).to, "quota-b");
  assert.ok((await titled).name.trim());
  const continued = observe(event => event.type === "agent_end" && event.sessionId === opened.sessionId);
  await request({ type: "prompt", sessionId: opened.sessionId, message: "Continue the account routing verification." });
  await continued;
  const compacted = await request({ type: "compact", sessionId: opened.sessionId });
  const compactRequest = compacted.summary.match(/QA_ROUTING_OK_(\d+)/)?.[1];
  assert.ok(Number(compactRequest) >= 4, "compaction must generate a fresh response after two turns and a title");
  await request({ type: "close_session", sessionId: opened.sessionId });
  rpc.stdin.end();
  assert.equal((await closed)[0], 0, stderr);
  assert.ok(stderr.split("\n").includes(`QA_AUTH_OK_${compactRequest}`),
    "the compaction response must belong to an authorized provider request");
  console.log("WORKER_RESTORE_OK: isolated worker emitted account notice, generated title, and exited cleanly");
  console.log("COMPACTION_RESTORE_OK: bundled worker compacted through selected-account authorization");
} finally {
  rpc.kill("SIGTERM");
}
