import { describeDirection } from "./harness-core.mjs";
import { describeUnlinted } from "./harness-lint.mjs";
import { describe } from "./slop-core.mjs";

/** The lines `check` prints: findings that block go to `err`, everything else to `out`. */
export function report(result) {
  const out = [];
  const err = [];
  for (const f of result.direction) (f.level === "block" ? err : out).push(`direction ${f.level} ${describeDirection(f)}`);
  for (const f of result.slop) err.push(`slop ${describe(f)}`);
  for (const f of result.broken) err.push(`broken ${f.path}:${f.number} still imports ${f.name}, which ${f.from} no longer exports -> confirm with LSP references or a search, then update or restore it`);
  for (const f of result.missing) err.push(`broken ${f.path}:${f.number} still imports ${f.name}, which this change deletes -> update the import or restore the file`);
  for (const f of result.stale) out.push(`stale ${f.path}:${f.number} still names ${f.name}, deleted in this change -> update or remove the mention`);
  out.push(...result.notes);
  if (!result.configured) out.push("direction: no .harness.json, so nothing was checked against a stated direction");
  out.push(...result.unlinted.map(describeUnlinted));
  for (const f of result.repeated) out.push(`repeated ${f.path} exports ${f.name}, which ${f.others.join(", ")} already does -> extend or replace that one, or rename this if it means something else`);
  const waiting = result.tests.run.filter((path) => !result.tests.passed.includes(path));
  if (waiting.length) out.push(`tests to run: ${waiting.join(" ")}`, "  run them: harness.mjs test");
  if (result.tests.passed.length) out.push(`tests that passed on this code: ${result.tests.passed.join(" ")}`);
  for (const path of result.tests.unreached) out.push(`no test reaches ${path} within 3 imports -> add one, or say how it was checked`);
  if (result.analysed.length) out.push(`tests not mapped for ${result.analysed.join(" ")}: only JS and TS imports are followed`);
  result.units.forEach((paths, i) => out.push(`commit ${i + 1}: ${paths.join(" ")}`));
  if (result.shared.length) out.push(`place with the commit they describe: ${result.shared.join(" ")}`);
  out.push(`ship: ${result.ship.verdict} (${result.ship.reasons.join("; ")})`);
  for (const step of result.ship.first) out.push(`  first: ${step}`);
  return { out, err };
}
