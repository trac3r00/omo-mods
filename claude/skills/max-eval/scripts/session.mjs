import { compare } from "./compare.mjs";
import { count, name, requireValid, validate } from "./protocol.mjs";

function usage(rows) {
  const total = { trials: rows.length, cost: 0, ms: 0, tokens: 0, valid: 0 };
  for (const r of rows) {
    requireValid(count(r?.cost) && count(r?.latencyMs) && count(r?.tokens), "missing-usage");
    total.cost += r.cost;
    total.ms += r.latencyMs;
    total.tokens += r.tokens;
    if (r.status === "ok") total.valid++;
  }
  requireValid(Object.values(total).every(count), "usage-overflow");
  return total;
}

function capacity(plan, cases, spent, stage) {
  const trials = cases.length * 2 * plan.repeats;
  const { budget } = plan;
  const reserve = { trials, cost: trials * budget.perTrialCost, ms: trials * budget.perTrialMs };
  const limits = Object.keys(reserve).filter(key => !count(reserve[key]) || reserve[key] > budget[key] - spent[key]);
  if (stage !== "test" && stage > budget.rounds) limits.push("rounds");
  return { stage, reserve, limits, allowed: limits.length === 0 };
}

// Replay the append-only ledger. Never trust a candidate's reported winner or totals.
export function replay(plan, rows, lock, report) {
  validate(plan);
  report.usage = usage(rows);
  const development = plan.cases.filter(c => c.split !== "test");
  const sealed = plan.cases.filter(c => c.split === "test");
  const originals = new Map(), ids = new Set();
  let incumbent = plan.original, stalls = 0, stage = 0, offset = 0;
  const spent = usage([]);
  const rounds = [];
  while (offset < rows.length) {
    const final = rows[offset].stage === "test";
    if (final) {
      requireValid(incumbent !== plan.original && sealed.length > 0, "unexpected-sealed-test");
      stage = "test";
    } else {
      requireValid(stalls < 2, "stalled-round-limit");
    }
    const cases = final ? sealed : development;
    const budget = capacity(plan, cases, spent, stage);
    requireValid(budget.allowed, "budget-exceeded");
    const batch = rows.slice(offset, offset + budget.reserve.trials);
    for (const r of batch) {
      requireValid(r.stage === stage, "out-of-order-stage");
      requireValid(r.lock === lock, "different-lock");
      requireValid(name(r.run) && !ids.has(r.run), "missing-or-duplicate-run");
      ids.add(r.run);
      requireValid(r.cost <= plan.budget.perTrialCost && r.latencyMs <= plan.budget.perTrialMs, "trial-limit-exceeded");
    }
    requireValid(batch.length === budget.reserve.trials, "incomplete-batch");
    const outcome = compare(plan, cases, batch, incumbent, originals, stage);
    const used = usage(batch);
    for (const key of Object.keys(spent)) spent[key] += used[key];
    rounds.push({ ...outcome, usage: used });
    offset += batch.length;
    if (final || outcome.decision === "stop") {
      requireValid(offset === rows.length, "trials-after-stop");
      return {
        rounds, decision: outcome.decision, next: [],
        selected: final && outcome.decision === "keep" ? incumbent : plan.original,
        confirmed: final && outcome.decision === "keep",
      };
    }
    if (outcome.decision === "keep") incumbent = outcome.right;
    stalls = outcome.decision === "discard" ? stalls + 1 : 0;
    stage++;
  }
  const next = [];
  if (stalls < 2) next.push(capacity(plan, development, spent, stage));
  if (sealed.length && incumbent !== plan.original) next.push(capacity(plan, sealed, spent, "test"));
  return {
    rounds, decision: rounds.at(-1)?.decision ?? "pending", selected: incumbent,
    confirmed: false, next, stalls, stop: stalls >= 2 ? "classify-training-errors" :
      next.some(option => option.allowed) ? null : "budget-exhausted",
  };
}
