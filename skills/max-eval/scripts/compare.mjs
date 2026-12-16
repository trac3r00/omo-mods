import { baselineProblem, paired } from "./paired.mjs";
import { count, name, requireValid } from "./protocol.mjs";

function mean(rows, repeats) {
  requireValid(rows?.size === repeats, "missing-trial");
  const result = { score: 0, cost: 0, latencyMs: 0 };
  for (let i = 0; i < repeats; i++) {
    const row = rows.get(i);
    for (const field of Object.keys(result)) result[field] += row[field];
  }
  for (const field of Object.keys(result)) result[field] /= repeats;
  return result;
}

function match(plan, cases, rows, left, right, originals) {
  const byCase = new Map(cases.map(c => [c.id, { left: new Map(), right: new Map() }]));
  for (const row of rows) {
    requireValid(row.status === "ok", "incomplete-trial");
    requireValid(row.environment === plan.environment, "environment-drift");
    requireValid(["left", "right"].includes(row.arm) && byCase.has(row.id), "unexpected-trial");
    requireValid(row.config === (row.arm === "left" ? left : right), "configuration-drift");
    requireValid(count(row.repeat) && row.repeat < plan.repeats, "invalid-repeat");
    requireValid(Number.isFinite(row.score) && row.score >= 0 && row.score <= 1, "invalid-score");
    if (plan.metric === "costPerSuccess") requireValid([0, 1].includes(row.score), "expected-binary-score");
    requireValid(typeof row.guardrail === "boolean", "missing-guardrail");
    const trials = byCase.get(row.id)[row.arm];
    requireValid(!trials.has(row.repeat), "duplicate-trial");
    trials.set(row.repeat, row);
  }
  return cases.map(c => {
    const trials = byCase.get(c.id);
    const before = mean(trials.left, plan.repeats);
    const after = mean(trials.right, plan.repeats);
    return { ...c, left: before, right: after, original: originals.get(c.id) ?? before };
  });
}

export function compare(plan, cases, rows, incumbent, originals, stage) {
  const baseline = stage === 0;
  const final = stage === "test";
  const left = final ? plan.original : incumbent;
  const right = rows.find(r => r.arm === "right")?.config;
  requireValid(name(right), "missing-candidate");
  requireValid(baseline ? right === plan.original : final ? right === incumbent : right !== left, "wrong-candidate");
  const pairs = match(plan, cases, rows, left, right, originals);
  if (baseline) for (const p of pairs) originals.set(p.id, p.left);
  const results = [];
  const reasons = new Set();
  let inconclusive = false;
  if (rows.some(row => !row.guardrail)) reasons.add("guardrail-failed");
  for (const split of final ? ["test"] : ["train", "validation"]) {
    const subset = pairs.filter(p => p.split === split);
    for (const slice of [null, ...new Set(subset.map(p => p.slice))]) {
      const population = slice === null ? subset : subset.filter(p => p.slice === slice);
      const stats = paired(population, plan.metric, plan.seed);
      const required = slice === null || plan.criticalSlices.includes(slice);
      results.push({ split, slice, required, ...stats });
      if (!required) continue;
      if (baseline || stats.inconclusive) {
        const problem = baselineProblem(stats, plan.minGain);
        if (problem) {
          reasons.add(problem);
          inconclusive = true;
        }
        continue;
      }
      if (stats.qualityInterval.lower < -plan.margin) reasons.add("quality-regression");
      if (stats.gain < 0) reasons.add("regression");
      if (slice === null) {
        if (stats.gain < plan.minGain) reasons.add("below-target");
        if (stats.interval.lower <= 0) reasons.add("uncertain-gain");
      }
    }
  }
  let decision = baseline ? "ready" : "keep";
  if (reasons.size) decision = baseline || inconclusive ? "stop" : "discard";
  return { stage, left, right, decision, reasons: [...reasons], results };
}
