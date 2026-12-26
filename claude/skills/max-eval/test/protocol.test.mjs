import assert from "node:assert/strict";
import { test } from "node:test";
import { validate } from "../scripts/protocol.mjs";
import { baselineProblem, paired } from "../scripts/paired.mjs";

const train = { id: "1", input: "billing question", group: "a", split: "train", slice: "billing", exposed: true };
const held = { ...train, id: "2", input: "price check", group: "b", split: "validation", exposed: false };
const plan = {
  version: 1, seed: 7, repeats: 2, metric: "score", minGain: 0.02, margin: 0,
  original: "v1", environment: "runtime1", criticalSlices: ["billing"],
  budget: { rounds: 2, trials: 100, cost: 0, perTrialCost: 0, ms: 10000, perTrialMs: 100 },
};

test("only clean, independent holdout cases may enter a comparison", () => {
  const extra = [train, held].map(c => ({ ...c, id: c.id + "b", input: c.input + "b", group: c.group + "2" }));
  validate({ ...plan, cases: [train, held, ...extra] });
  assert.throws(() => validate({ ...plan, cases: [train, held] }));
  for (const patch of [{ group: "a" }, { exposed: true }, { input: " billing   question " },
    { id: "1" }, { slice: "other" }, { split: "train" }]) {
    assert.throws(() => validate({ ...plan, cases: [train, { ...held, ...patch }, ...extra] }));
  }
});

test("resampling keeps related cases together and blocks noisy baselines at the threshold", () => {
  const pairs = [0, 0, 1].map(group => ({
    group, left: { score: 0.5 }, right: { score: 1 - group }, original: { score: 0.5 },
  }));
  const stats = paired(pairs, "score", 8);
  assert.deepEqual(stats, paired(pairs, "score", 8));
  assert.equal(stats.groups, 2);
  assert.equal(stats.after, 2 / 3);
  assert.equal(stats.interval.lower, -0.5);
  assert.equal(stats.interval.upper, 0.5);
  assert.equal(baselineProblem(stats, 0.5), "baseline-noise");
  assert.ok(paired(pairs.slice(0, 2), "score", 8).inconclusive);
});

test("cost per success includes failed attempts and never divides by zero to declare a win", () => {
  const pairs = [0, 1].map(group => ({
    group, left: { cost: 100, score: 1 }, right: { cost: 60, score: 0.5 }, original: { score: 1 },
  }));
  assert.equal(paired(pairs, "costPerSuccess", 42).gain, -20);
  pairs[0].right.score = 0;
  assert.ok(paired(pairs, "costPerSuccess", 42).inconclusive);
});
