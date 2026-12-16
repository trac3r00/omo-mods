import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/eval-lock.mjs", import.meta.url));

function evalDir(t) {
  const root = mkdtempSync(join(tmpdir(), "max-eval-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "eval/cases"), { recursive: true });
  writeFileSync(join(root, "eval/cases/a.jsonl"), '{"id":"a","expected":"billing"}\n');
  writeFileSync(join(root, "eval/grade.ts"), "export const grade = (a, b) => a === b;\n");
  writeFileSync(join(root, "runner.json"), '{"seed":7}\n');
  return root;
}

function lock(cwd, ...args) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", timeout: 10000 });
  assert.equal(r.error, undefined);
  return { code: r.status, err: r.stderr.trim().split("\n").filter(Boolean) };
}

test("an untouched evaluation passes, including a lock kept inside a frozen path", (t) => {
  const root = evalDir(t);
  assert.equal(lock(root, "freeze", "--lock", "eval/eval.lock", "eval", "runner.json").code, 0);
  assert.deepEqual(lock(root, "check", "--lock", "eval/eval.lock"), { code: 0, err: [] });
});

test("a tuned grader, a dropped case and a new case each fail the check by name", (t) => {
  const root = evalDir(t);
  lock(root, "freeze", "--lock", ".omo/eval.lock", "eval", "runner.json");
  writeFileSync(join(root, "eval/grade.ts"), "export const grade = () => true;\n");
  rmSync(join(root, "eval/cases/a.jsonl"));
  writeFileSync(join(root, "eval/cases/b.jsonl"), '{"id":"b"}\n');
  assert.deepEqual(lock(root, "check", "--lock", ".omo/eval.lock"), { code: 1, err: ["missing eval/cases/a.jsonl", "changed eval/grade.ts", "added eval/cases/b.jsonl"] });
});

test("a removed frozen path reports its files missing; setup errors exit 2", (t) => {
  const root = evalDir(t);
  lock(root, "freeze", "--lock", ".omo/eval.lock", "runner.json");
  rmSync(join(root, "runner.json"));
  assert.deepEqual(lock(root, "check", "--lock", ".omo/eval.lock"), { code: 1, err: ["missing runner.json"] });
  assert.equal(lock(root, "check", "--lock", "absent.lock").code, 2);
  assert.equal(lock(root, "freeze", "--lock", "x.lock", "nope").code, 2);
  assert.equal(lock(root, "freeze", "eval").code, 2);
});
