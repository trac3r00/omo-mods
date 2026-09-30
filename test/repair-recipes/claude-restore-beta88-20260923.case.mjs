import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const root = qa.root + "";
const chunks = `${root}/dist/bundle/chunks`;
const files = [
  qa.enginePath("node_modules/@earendil-works/pi-ai/dist/auth/pool/slots.js"),
  ...readdirSync(chunks).filter((name) => name.endsWith(".js"))
    .map((name) => `${chunks}/${name}`)
    .filter((path) => readFileSync(path, "utf8").includes("function mergeProvidedPool(")),
];

assert.equal(files.length, 3, "expected module, shared bundle and worker");
for (const path of files) {
  const source = readFileSync(path, "utf8");
  const extract = (name) => {
    const start = source.indexOf(`function ${name}(`);
    if (start < 0) return "";
    let end = source.indexOf("{", start);
    let depth = 1;
    while (depth && ++end < source.length) {
      if (source[end] === "{") depth++;
      if (source[end] === "}") depth--;
    }
    assert.equal(depth, 0);
    return source.slice(start, end + 1);
  };
  // Since senpi 2026.9.28 the merge delegates its expiry comparison to a sibling helper.
  const merge = runInNewContext(`(() => { ${extract("hasNewerMaterial")}; return ${extract("mergeProvidedPool")}; })()`);
  test(`${path}: refreshes target, preserves newer sibling and pin`, () => {
    const blocked = { name: "default", access: "synthetic-old", expires: 1, blockReason: "auth_error" };
    const sibling = { name: "work", access: "synthetic-rotated", expires: 9, blockReason: "rate_limit" };
    const current = { accounts: [blocked, sibling], pinned: "work" };
    const refreshed = { name: "default", access: "synthetic-new", expires: 8 };
    const result = merge(current, current.accounts, [refreshed, { ...sibling, expires: 2 }]);
    assert.equal(result.accounts[0], refreshed);
    assert.equal(result.accounts[0].blockReason, undefined);
    assert.equal(result.accounts[1], sibling);
    assert.equal(result.pinned, "work");
  });
  test(`${path}: equal-expiry and API-key echoes preserve stored state`, () => {
    for (const slot of [
      { name: "default", expires: 5, blockReason: "rate_limit" },
      { name: "default", key: "synthetic-key" },
    ]) {
      const current = { accounts: [slot] };
      assert.equal(merge(current, current.accounts, [{ ...slot }]), current);
    }
  });
}
