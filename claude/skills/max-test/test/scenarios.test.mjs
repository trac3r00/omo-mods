import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { scenarios } from "../scripts/scenarios.mjs";

const never = (row, rules) => rules.some((rule) => Object.entries(rule).every(([name, value]) => row[name] === value));
const every = (factors) => Object.entries(factors).reduce((rows, [name, values]) => rows.flatMap((row) => values.map((value) => ({ ...row, [name]: value }))), [{}]);
const pairs = (row) => Object.entries(row).flatMap(([a, x], i, all) => all.slice(i + 1).map(([b, y]) => `${a}=${x} ${b}=${y}`));

const specs = {
  "retry orders twice": {
    reported: { network: "lost after write", key: "same", tabs: "one" },
    factors: { network: ["ok", "lost before write", "lost after write"], key: ["same", "new"], tabs: ["one", "two"] },
    never: [{ network: "ok", tabs: "two", key: "new" }],
  },
  "a rule that forbids a whole pair": {
    reported: { os: "mac", shell: "zsh", path: "plain" },
    factors: { os: ["mac", "windows"], shell: ["zsh", "powershell"], path: ["plain", "spaces", "한글"] },
    never: [{ os: "windows", shell: "zsh" }],
  },
  "two rules that together leave a pair impossible": {
    reported: { a: "1", b: "1", c: "1" },
    factors: { a: ["1", "2"], b: ["1", "2"], c: ["1", "2"] },
    never: [{ a: "2", c: "1" }, { b: "2", c: "2" }],
  },
  "six factors": {
    reported: Object.fromEntries("abcdef".split("").map((name) => [name, "2"])),
    factors: Object.fromEntries("abcdef".split("").map((name) => [name, ["1", "2", "3"]])),
  },
};

for (const [name, spec] of Object.entries(specs)) test(`${name}: the report comes first, each change stands alone, and every possible pair appears`, () => {
  const { rows } = scenarios(spec);
  const values = rows.map((row) => row.values);
  assert.deepEqual(values[0], spec.reported);
  const possible = every(spec.factors).filter((row) => !never(row, spec.never ?? []));
  for (const row of values) assert.ok(!never(row, spec.never ?? []));
  assert.deepEqual([...new Set(values.flatMap(pairs))].sort(), [...new Set(possible.flatMap(pairs))].sort());
  const alone = possible.filter((row) => Object.keys(row).filter((key) => row[key] !== spec.reported[key]).length === 1);
  for (const row of alone) assert.ok(values.some((value) => JSON.stringify(value) === JSON.stringify(row)));
  assert.equal(new Set(values.map((row) => JSON.stringify(row))).size, values.length);
});

test("six factors with three values need far fewer cases than all 729", () => {
  const { rows, combinations } = scenarios(specs["six factors"]);
  assert.equal(combinations, 729);
  assert.ok(rows.length <= 40, `${rows.length} cases`);
});

test("a report the factors cannot express is refused with the field to fix", (t) => {
  const script = fileURLToPath(new URL("../scripts/scenarios.mjs", import.meta.url));
  const folder = mkdtempSync(join(tmpdir(), "scenarios-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const report = join(folder, "report.json");
  const run = (spec) => {
    writeFileSync(report, JSON.stringify(spec));
    return spawnSync(process.execPath, [script, report], { encoding: "utf8" });
  };
  const base = { reported: { a: "1", b: "1" }, factors: { a: ["1", "2"], b: ["1", "2"] } };
  assert.equal(run(base).status, 0);
  for (const [spec, message] of [[{ ...base, reported: { a: "3", b: "1" } }, /reported\.a must be/], [{ ...base, never: [{ a: "1" }] }, /did happen/], [{ ...base, never: [{ z: "1" }] }, /never\[0\]\.z/], [{ ...base, factors: { a: ["1", "1"], b: ["1", "2"] } }, /factor a needs/]]) {
    const result = run(spec);
    assert.equal(result.status, 2);
    assert.match(result.stderr, message);
  }
});
