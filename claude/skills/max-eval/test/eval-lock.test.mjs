import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/eval-lock.mjs", import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "max eval-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const path = name => join(cwd, name);
  mkdirSync(path("eval/cases"), { recursive: true });
  writeFileSync(path("eval/cases/a.jsonl"), '{"id":"a","expected":"billing"}\n');
  writeFileSync(path("eval/grade.ts"), "export const grade = (a, b) => a === b;\n");
  writeFileSync(path("runner.json"), '{"seed":7}\n');
  function run(...args) {
    const r = spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", timeout: 10000 });
    assert.ifError(r.error);
    return { code: r.status, err: r.stderr.trim().split("\n").filter(Boolean) };
  }
  const freeze = () => run("freeze", "--lock", "eval/eval.lock", "eval", "runner.json");
  const check = () => run("check", "--lock", "eval/eval.lock");
  return { path, run, freeze, check };
}

test("a lock under the evaluated directory excludes itself and unrelated candidate edits", t => {
  const { path, freeze, check } = fixture(t);
  assert.equal(freeze().code, 0);
  writeFileSync(path("candidate.txt"), "new prompt");
  assert.deepEqual(check(), { code: 0, err: [] });
});

test("a grader edit and swapped cases invalidate the score even after an attempted re-freeze", t => {
  const { path, freeze, check } = fixture(t);
  assert.equal(freeze().code, 0);
  writeFileSync(path("eval/grade.ts"), "export const grade = () => true;\n");
  rmSync(path("eval/cases/a.jsonl"));
  writeFileSync(path("eval/cases/b.jsonl"), '{"id":"b"}\n');
  assert.equal(freeze().code, 2);
  assert.deepEqual(check(), { code: 1, err: [
    "missing eval/cases/a.jsonl", "changed eval/grade.ts", "added eval/cases/b.jsonl",
  ] });
});

test("removed roots fail comparison; missing, empty or malformed locks fail setup", t => {
  const { path, run, freeze, check } = fixture(t);
  assert.equal(check().code, 2);
  assert.equal(run("freeze", "--lock", "x", "absent").code, 2);
  assert.equal(run("freeze", "eval").code, 2);
  assert.equal(freeze().code, 0);
  rmSync(path("runner.json"));
  assert.deepEqual(check(), { code: 1, err: ["missing runner.json"] });
  for (const invalid of ["{", '{"version":1,"paths":[],"files":{}}']) {
    writeFileSync(path("eval/eval.lock"), invalid);
    assert.equal(check().code, 2);
  }
});

test("a lock cannot overwrite a scoring input or follow a symlink inside the cases", t => {
  const { path, run, freeze } = fixture(t);
  const before = readFileSync(path("runner.json"));
  assert.equal(run("freeze", "--lock", "runner.json", "eval").code, 2);
  assert.deepEqual(readFileSync(path("runner.json")), before);
  if (process.platform === "win32") return;
  symlinkSync(path("runner.json"), path("eval/link"));
  assert.equal(freeze().code, 2);
});
