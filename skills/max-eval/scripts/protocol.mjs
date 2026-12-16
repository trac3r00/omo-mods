import { createHash } from "node:crypto";

export class Invalid extends Error {}

export function requireValid(condition, reason) {
  if (!condition) throw new Invalid(reason);
}

export const digest = bytes => createHash("sha256").update(bytes).digest("hex");
export const name = value => typeof value === "string" && value.trim().length > 0;
export const count = value => Number.isSafeInteger(value) && value >= 0;

export function validate(plan) {
  requireValid(plan?.version === 1 && name(plan.original) && name(plan.environment), "invalid-protocol");
  requireValid(["score", "cost", "latencyMs", "costPerSuccess"].includes(plan.metric), "unsupported-metric");
  requireValid(Number.isFinite(plan.minGain) && plan.minGain > 0 &&
    Number.isFinite(plan.margin) && plan.margin >= 0 && plan.margin <= 1, "invalid-thresholds");
  requireValid(count(plan.seed) && plan.seed <= 0xffffffff && count(plan.repeats) && plan.repeats >= 2,
    "invalid-seed-or-repeats");
  for (const key of ["rounds", "trials", "cost", "ms", "perTrialCost", "perTrialMs"]) {
    const allowZero = key === "cost" || key === "perTrialCost";
    requireValid(count(plan.budget?.[key]) && (allowZero || plan.budget[key] > 0), `invalid-budget-${key}`);
  }
  requireValid(Array.isArray(plan.cases) && plan.cases.length, "missing-cases");
  const groups = new Map(), inputs = new Map(), ids = new Set(), splits = new Set();
  for (const entry of plan.cases) {
    requireValid(entry && name(entry.id) && name(entry.group) && name(entry.slice) && name(entry.input)
      && typeof entry.exposed === "boolean" && ["train", "validation", "test"].includes(entry.split), "invalid-case");
    requireValid(!ids.has(entry.id), "duplicate-case-id");
    ids.add(entry.id);
    requireValid(!entry.exposed || entry.split === "train", "exposed-holdout");
    requireValid(!groups.has(entry.group) || groups.get(entry.group) === entry.split, "group-crosses-splits");
    groups.set(entry.group, entry.split);
    const fingerprint = digest(entry.input.normalize("NFC").trim().replace(/\s+/gu, " "));
    requireValid(!inputs.has(fingerprint) || inputs.get(fingerprint) === entry.group, "duplicate-input-across-groups");
    inputs.set(fingerprint, entry.group);
    splits.add(entry.split);
  }
  requireValid(splits.has("train") && splits.has("validation"), "missing-development-split");
  requireValid(Array.isArray(plan.criticalSlices) && plan.criticalSlices.every(name), "invalid-critical-slices");
  for (const split of splits) {
    const population = plan.cases.filter(c => c.split === split);
    for (const slice of [null, ...plan.criticalSlices]) {
      const members = slice === null ? population : population.filter(c => c.slice === slice);
      requireValid(new Set(members.map(c => c.group)).size >= 2, "insufficient-independent-groups");
    }
  }
}
