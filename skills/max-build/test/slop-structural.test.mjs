import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addedLines, advisories, findings, parseProject } from "../scripts/slop-core.mjs";

const stacked = "return retry(() => retry(() => load(id)));";
const silent = "try { return await load(id); } catch { return null; }";
const pipeline = "const raw = read(id); const value = decode(raw); return normalize(value);";
const examples = [
  {
    kind: "workaround-stacking",
    match: stacked,
    clean: "return retry(() => load(id));",
  },
  {
    kind: "redundant-abstraction",
    match: "function lookup(id) {\n  return forward(id);\n}\nconst forward = key => load(key);",
    clean: "function lookup(id) { return forward(id); }\nconst forward = key => load(normalize(key));",
  },
  {
    kind: "silent-fallback",
    match: "try {\n  return await load(id);\n} catch (error) {\n  return [];\n}",
    clean: "try { return await load(id); } catch (e) { report(e); return []; }",
  },
  {
    kind: "unbounded-retry",
    match: "while (true) {\n  try { return await load(id); }\n  catch (e) { continue; }\n}",
    clean: "while (true) { try { return await load(id); } catch (e) { if (++n > 3) throw e; continue; } }",
  },
  {
    kind: "duplicate-mechanism",
    match: `function load(id) { ${pipeline} }\nfunction fetchItem(id) { ${pipeline} }`,
    number: 2,
    clean: `function load(id) { ${pipeline} }\nfunction fetchItem(id) { const raw = read(id); const value = decode(raw); return validate(value); }`,
  },
];

for (const { kind, match, clean, number = 1 } of examples) {
  test(`${kind} is advice on new code only, not a gate or a warning on the near miss`, () => {
    const lines = addedLines("", match);
    const notes = advisories("src/a.ts", lines);
    assert.deepEqual(notes.map((f) => [f.kind, f.number]), [[kind, number]]);
    assert.ok(notes[0].fix.trim());
    assert.deepEqual(findings("src/a.ts", lines), []);
    assert.deepEqual(advisories("src/a.ts", addedLines("", clean)), []);
    assert.deepEqual(advisories("src/a.ts", lines, parseProject({ off: [kind] })), []);
    assert.deepEqual(advisories("src/a.ts", addedLines(match, `${match}\nrun();`)), []);
  });
}

test("comments, literals, unrelated languages, ignored paths and incomplete hunks do not supply evidence", () => {
  const source = [
    `// ${stacked}`, `const sample = "${silent}";`, "const template = `", stacked, "`;",
    "/*", silent, "*/", "const pattern = /retry(() => retry(load))/;",
    `${stacked} // slop-ok: external policy requires both`,
  ].join("\n");
  assert.deepEqual(advisories("a.js", addedLines("", source)), []);
  assert.deepEqual(advisories("a.js", addedLines("  notify();", "try { return await load(id); } catch {\n  notify();\n  return null; }")), []);
  assert.deepEqual(advisories("a.py", addedLines("", stacked)), []);
  assert.deepEqual(advisories("dist/a.js", addedLines("", stacked)), []);
  assert.deepEqual(advisories("fixtures/a.ts", addedLines("", silent), parseProject({ ignore: ["fixtures/**"] })), []);
});

test("bounded attempts, service loops and public adapters are not unconditional retries or private chains", () => {
  const source = [
    "for (let n = 0; n < 3; n++) { try { return await load(id); } catch { continue; } }",
    "for (;;) { try { await next(); } catch { continue; } }",
    "export function lookup(id) { return forward(id); }",
    "function forward(id) { return load(id); }",
    "const normalized = id => forward(id)",
    "  .then(normalize);",
  ].join("\n");
  assert.deepEqual(advisories("a.mjs", addedLines("", source)), []);
});

for (const mixed of [false, true]) {
  test(`CLI check keeps advice off stderr and exits ${mixed ? 1 : 0} ${mixed ? "with a blocker" : "without blockers"}`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), "slop-cli-"));
    const original = { argv: process.argv, exitCode: process.exitCode };
    t.after(() => {
      Object.assign(process, original);
      t.mock.restoreAll();
      syncBuiltinESMExports();
      rmSync(root, { recursive: true, force: true });
    });
    const diff = `+++ b/a.ts\n@@ -0,0 +1,${mixed ? 2 : 1} @@\n+${silent}\n${mixed ? "+try { save(); } catch {}\n" : ""}`;
    t.mock.method(childProcess, "spawnSync", (command, args) => {
      assert.equal(command, "git");
      const stdout = { "rev-parse": root, diff, "ls-files": "" }[args[0]];
      assert.notEqual(stdout, undefined);
      return { status: 0, stdout };
    });
    syncBuiltinESMExports();
    const out = [];
    const err = [];
    t.mock.method(console, "log", (line) => out.push(line));
    t.mock.method(console, "error", (line) => err.push(line));
    process.argv = [process.execPath, "slop.mjs", "check"];
    await import(`../scripts/slop.mjs?mixed=${mixed}`);
    assert.equal(process.exitCode, mixed ? 1 : 0);
    assert.match(out[0], /advisory .*a\.ts:1 silent-fallback:/);
    assert.equal(out[1], mixed ? "slop: 1 findings in 2 added lines" : "slop ok: 1 added lines, 0 accepted");
    assert.equal(err.length, mixed ? 1 : 0);
    if (mixed) assert.match(err[0], /^a\.ts:2 swallowed-error:/);
  });
}
