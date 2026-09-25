import { mkdtempSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

if (!process.env.SENPI_TEST_PACKAGE_ROOT) {
  throw new Error("Set SENPI_TEST_PACKAGE_ROOT to an isolated engine under test");
}
export const root = resolve(process.env.SENPI_TEST_PACKAGE_ROOT);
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
  return import(pathToFileURL(join(root, path)));
}
export function chunk(prefix) {
  const names = readdirSync(join(root, "dist/bundle/chunks")).filter(name => name.startsWith(prefix) && name.endsWith(".js"));
  if (names.length !== 1) throw new Error(`Expected one ${prefix} chunk; found ${names.length}`);
  return join(root, "dist/bundle/chunks", names[0]);
}
