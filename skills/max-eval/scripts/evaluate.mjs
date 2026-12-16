import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { inspectLock } from "./eval-lock.mjs";
import { digest, Invalid, requireValid } from "./protocol.mjs";
import { replay } from "./session.mjs";

function verifiedLock(path, protocol, hash) {
  const { files, issues, digest: lock } = inspectLock(path);
  requireValid(!issues.length, "evaluation-drift");
  const key = relative(process.cwd(), resolve(protocol));
  requireValid(files[key] === hash, "protocol-not-frozen");
  return lock;
}

function main(report) {
  const { values } = parseArgs({
    options: { lock: { type: "string" }, protocol: { type: "string" }, trials: { type: "string" } },
  });
  requireValid(values.lock && values.protocol && values.trials, "expected---lock---protocol---trials");
  const protocol = readFileSync(values.protocol);
  const ledger = readFileSync(values.trials);
  report.protocol = digest(protocol);
  report.ledger = digest(ledger);
  report.lock = verifiedLock(values.lock, values.protocol, report.protocol);
  const plan = JSON.parse(protocol.toString("utf8"));
  const rows = ledger.toString("utf8").split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
  const result = replay(plan, rows, report.lock, report);
  requireValid(verifiedLock(values.lock, values.protocol, report.protocol) === report.lock, "lock-replaced");
  requireValid(digest(readFileSync(values.trials)) === report.ledger, "ledger-changed-during-analysis");
  Object.assign(report, {
    metric: plan.metric, minGain: plan.minGain, margin: plan.margin, budget: plan.budget,
    repeats: plan.repeats, environment: plan.environment, ...result,
  });
  return 0;
}

const report = { version: 1 };
try {
  process.exitCode = main(report);
} catch (error) {
  // Neither input text nor protected file contents belong in diagnostics.
  const invalid = error instanceof Invalid;
  Object.assign(report, {
    decision: "invalid", confirmed: false, next: [],
    reason: invalid ? error.message : error.code ?? "invalid-input",
  });
  process.exitCode = invalid ? 1 : 2;
}
console.log(JSON.stringify(report, null, 2));
