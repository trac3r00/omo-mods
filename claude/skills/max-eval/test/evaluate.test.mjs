import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

function fixture(t, budget = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "max-eval-review-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const cases = ["train", "validation", "test"].flatMap(split => [0, 1, 2, 3].map(i => ({
    id: `${split}-${i}`, split, group: `private-${split}-${i}`, slice: i < 2 ? "urgent" : "normal",
    exposed: split === "train", input: `confidential ${split} example ${i}`,
  })));
  const plan = {
    version: 1, metric: "cost", minGain: 5, margin: 0.01, seed: 19, repeats: 2,
    original: "v1", environment: "fixed", criticalSlices: ["urgent"], cases,
    budget: { trials: 200, cost: 30000, ms: 20000, rounds: 4, perTrialCost: 150, perTrialMs: 100, ...budget },
  };
  const write = (path, data) => writeFileSync(join(cwd, path), data);
  const call = (script, ...args) => {
    const path = fileURLToPath(new URL(`../scripts/${script}.mjs`, import.meta.url));
    const r = spawnSync(process.execPath, [path, ...args], { cwd, encoding: "utf8", timeout: 10000 });
    assert.ifError(r.error);
    return r;
  };
  write("protocol.json", JSON.stringify(plan));
  write("grader", "approved");
  const freeze = call("eval-lock", "freeze", "--lock", "eval.lock", "protocol.json", "grader");
  assert.equal(freeze.status, 0, freeze.stderr);
  const lock = createHash("sha256").update(readFileSync(join(cwd, "eval.lock"))).digest("hex");
  function batch(stage, right = "v2", left = "v1") {
    return cases.filter(c => (stage === "test") === (c.split === "test")).flatMap(c =>
      ["left", "right"].flatMap(arm => [0, 1].map(repeat => ({
        stage, run: `${stage}-${c.id}-${arm}-${repeat}`, lock, id: c.id, arm, repeat, environment: "fixed",
        config: arm === "left" ? left : right, score: 1, guardrail: true, status: "ok",
        cost: arm === "left" || stage === 0 ? 100 : 90, tokens: 5, latencyMs: 10,
      }))));
  }
  function evaluate(rows, exit = 0) {
    write("records.jsonl", rows.map(r => JSON.stringify(r)).join("\n"));
    const r = call("evaluate", "--protocol", "protocol.json", "--lock", "eval.lock", "--trials", "records.jsonl");
    assert.equal(r.status, exit, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /confidential|private-|validation-0/);
    return JSON.parse(r.stdout);
  }
  return { write, batch, evaluate, base: batch(0, "v1"), candidate: batch(1) };
}

test("replay produces stable paired evidence, bills both arms and confirms on sealed data only once", t => {
  const { evaluate, batch, base, candidate } = fixture(t);
  assert.equal(evaluate([]).next[0].reserve.trials, 32);
  const rows = [...base, ...candidate];
  const dev = evaluate(rows);
  assert.equal(dev.confirmed, false);
  assert.equal(dev.selected, "v2");
  assert.equal(dev.rounds[1].results[0].interval.lower, 10);
  assert.deepEqual(dev.usage, { trials: 64, valid: 64, cost: 6240, ms: 640, tokens: 320 });
  const sealed = [...rows, ...batch("test")];
  const report = evaluate(sealed);
  assert.deepEqual(report, evaluate(sealed));
  assert.equal(report.confirmed, true);
  assert.deepEqual(report.next, []);
  assert.equal(evaluate([...sealed, ...batch("test")], 1).decision, "invalid");
  sealed.at(-1).guardrail = false;
  assert.equal(evaluate(sealed).selected, "v1");
});

test("flat validation and critical-slice regressions discard the candidate and stop after two stalls", t => {
  const { evaluate, batch, base, candidate } = fixture(t);
  for (const r of candidate) if (r.id.startsWith("validation")) r.cost = 100;
  const second = batch(2, "v3");
  for (const r of second) if (r.arm === "right" && r.id.endsWith("-0")) r.cost = 112;
  const rows = [...base, ...candidate, ...second];
  const report = evaluate(rows);
  assert.deepEqual(report.rounds.map(r => r.decision), ["ready", "discard", "discard"]);
  assert.equal(report.selected, "v1");
  assert.deepEqual(report.next, []);
  assert.equal(evaluate([...rows, ...batch(3)], 1).decision, "invalid");
});

test("a later candidate cannot compound small quality losses against a moving incumbent", t => {
  const { evaluate, batch, base, candidate } = fixture(t);
  for (const r of candidate) if (r.arm === "right") r.score = 0.994;
  const second = batch(2, "v3", "v2");
  for (const r of second) {
    r.score = r.arm === "left" ? 0.994 : 0.988;
    r.cost -= 10;
  }
  const report = evaluate([...base, ...candidate, ...second]);
  assert.equal(report.selected, "v2");
  assert.equal(report.decision, "discard");
});

test("an exact one-point loss is allowed but a larger loss fails the quality floor", t => {
  const { evaluate, base, candidate } = fixture(t);
  for (const r of candidate) if (r.arm === "right") r.score = 0.99;
  assert.equal(evaluate([...base, ...candidate]).decision, "keep");
  for (const r of candidate) if (r.arm === "right") r.score = 0.989999;
  assert.equal(evaluate([...base, ...candidate]).decision, "discard");
});

test("budget preflight refuses unreserved trials and counts failed attempts", t => {
  const { evaluate, base, candidate } = fixture(t, { cost: 7999, trials: 63, ms: 3519 });
  const report = evaluate(base);
  assert.equal(report.next[0].allowed, false);
  assert.deepEqual(report.next[0].limits.sort(), ["cost", "ms", "trials"]);
  assert.equal(evaluate([...base, ...candidate], 1).decision, "invalid");
  base[0].status = "timeout";
  const failed = evaluate(base, 1);
  assert.equal(failed.usage.valid, 31);
  assert.equal(failed.usage.cost, 3200);
});

test("unmatched repeats, stale locks, configuration drift and malformed records never yield a winner", t => {
  const { evaluate, write, base, candidate } = fixture(t);
  const rows = [...base, ...candidate];
  for (const patch of [{ lock: "old" }, { repeat: 0 }, { environment: "other" },
    { config: "other" }, { score: null }, { status: "error" }, { run: base[0].run }]) {
    const altered = [...rows.slice(0, -1), { ...rows.at(-1), ...patch }];
    assert.equal(evaluate(altered, 1).decision, "invalid");
  }
  assert.equal(evaluate(rows.slice(1), 1).decision, "invalid");
  write("grader", "silently changed");
  assert.equal(evaluate(rows, 1).reason, "evaluation-drift");
});

test("noisy baseline blocks the first candidate before a tuning edit", t => {
  const { evaluate, base, candidate } = fixture(t);
  for (const r of base) if (r.arm === "right") r.cost += r.id.endsWith("-0") ? 20 : -5;
  assert.equal(evaluate(base).decision, "stop");
  assert.equal(evaluate([...base, ...candidate], 1).decision, "invalid");
});
