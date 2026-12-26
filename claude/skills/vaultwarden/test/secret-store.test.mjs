import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { secretStore } from "../scripts/secret-store.mjs";

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "secret-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const secretFiles = (dir) => readdirSync(dir).filter((name) => name.endsWith(".secret"));

test("without a keyring a secret lands in a private file; with one it leaves the file", { skip: process.platform === "win32" && "Windows files have no mode bits" }, async (t) => {
  const dir = scratch(t);
  const file = secretStore({ service: "s", dir, platform: "linux", run: async () => ({ code: 127, stdout: "", stderr: "not installed" }) });
  assert.match(await file.set("a", "pässword\n"), /only your account/);
  assert.equal(statSync(join(dir, readdirSync(dir)[0])).mode & 0o777, 0o600);
  assert.equal(await file.get("a"), "pässword\n");
  const seen = [];
  let kept = "";
  const keyring = secretStore({ service: "s", dir, platform: "linux", run: async (command, args, input) => {
    seen.push([command, ...args]);
    if (args[0] === "store") kept = input;
    return { code: 0, stdout: args[0] === "lookup" ? kept : "", stderr: "" };
  } });
  assert.match(await keyring.set("a", "newer"), /keyring/);
  assert.deepEqual(secretFiles(dir), []);
  assert.equal(await keyring.get("a"), "newer");
  assert.equal(await keyring.has("a"), true);
  const locked = secretStore({ service: "s", dir, platform: "linux", run: async () => ({ code: 1, stdout: "", stderr: "locked" }) });
  await assert.rejects(locked.get("a"), /locked/);
  await assert.rejects(locked.remove("a"), /locked/);
  await assert.rejects(locked.set("a", "changed while locked"), /locked/);
  assert.deepEqual(secretFiles(dir), []);
  assert.equal(await locked.get("never stored"), undefined);
  assert.equal(await keyring.get("a"), "newer");
  await keyring.remove("a");
  assert.equal(await locked.get("a"), undefined);
  assert.ok(!JSON.stringify(seen).includes("newer"));
});

test("a Windows secret that cannot be decrypted is an error, never a missing login", async (t) => {
  const run = async (_command, args, input) => args.join(" ").includes("Unprotect") ? { code: 1, stdout: "", stderr: "Key not valid" } : { code: 0, stdout: input, stderr: "" };
  const store = secretStore({ service: "s", dir: scratch(t), platform: "win32", run });
  assert.equal(await store.get("a"), undefined);
  await store.set("a", "value");
  await assert.rejects(store.get("a"), /Key not valid/);
});
