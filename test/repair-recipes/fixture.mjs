import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

if (!process.env.SENPI_TEST_PACKAGE_ROOT) {
  throw new Error("Set SENPI_TEST_PACKAGE_ROOT to an isolated engine under test");
}
export const root = resolve(process.env.SENPI_TEST_PACKAGE_ROOT);
// pi-ai as the engine loads it: bundled inside the engine through 5.1.0, hoisted beside it from 5.1.4.
const AI_DIR = "node_modules/@earendil-works/pi-ai";
const aiBase = [root, resolve(root, "../../..")].find((base) => existsSync(join(base, AI_DIR, "package.json")));
/** Engine-relative runtime path; recipe-style pi-ai paths follow pi-ai to wherever it is installed. */
export function enginePath(path) {
  if (!path.startsWith(`${AI_DIR}/`)) return join(root, path);
  if (!aiBase) throw new Error(`pi-ai is neither nested in nor hoisted beside ${root}`);
  return join(aiBase, path);
}
const state = mkdtempSync(join(tmpdir(), "repair-recipes-"));
export function fixture(name) {
  const path = join(state, name);
  mkdirSync(path, { recursive: true });
  return path;
}
process.env.HOME = fixture("home");
process.env.SENPI_CODING_AGENT_DIR = fixture("agent");
process.env.OMO_CODING_AGENT_DIR = process.env.SENPI_CODING_AGENT_DIR;
process.env.SENPI_OFFLINE = "1";
process.env.PI_OFFLINE = "1";
for (const key of Object.keys(process.env)) {
  if (/API_KEY|ACCESS_TOKEN|AUTH_TOKEN|REFRESH_TOKEN/.test(key)) delete process.env[key];
}
const nativeFetch = globalThis.fetch;
export function loopbackFetch(input, options) {
  if (new URL(input).hostname !== "127.0.0.1") throw new Error("Only loopback HTTP is permitted");
  return nativeFetch(input, options);
}
globalThis.fetch = async () => { throw new Error("Unexpected network request in repair QA"); };
process.once("exit", () => rmSync(state, { recursive: true, force: true }));
export async function load(path) {
  return import(pathToFileURL(enginePath(path)));
}
/** The ChatGPT account a synthetic subscription token names. */
export function accountOf(apiKey) {
  return JSON.parse(Buffer.from(apiKey.split(".")[1], "base64url").toString())["https://api.openai.com/auth"].chatgpt_account_id;
}
/** Stream events of a responses-v2 compaction (senpi 2026.9.29-5+, #2378): one compaction item, or a failure. */
export async function* responsesV2Events(model, errorMessage, reason = "error") {
  const message = {
    role: "assistant", provider: model.provider, api: model.api, model: model.id, timestamp: 1_000,
    content: errorMessage ? [] : [{ type: "providerNative", raw: { type: "compaction", encrypted_content: "checkpoint" } }],
    stopReason: errorMessage ? reason : "stop", ...(errorMessage ? { errorMessage } : {}),
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
  if (errorMessage) yield { type: "error", reason, error: message };
  else yield { type: "done", reason: "stop", message };
}
export function chunk(prefix) {
  const names = readdirSync(join(root, "dist/bundle/chunks")).filter(name => name.startsWith(prefix) && name.endsWith(".js"));
  if (names.length !== 1) throw new Error(`Expected one ${prefix} chunk; found ${names.length}`);
  return join(root, "dist/bundle/chunks", names[0]);
}
