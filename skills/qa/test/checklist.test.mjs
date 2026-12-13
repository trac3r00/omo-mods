import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dirname, "../checklist/scripts/checklist.mjs");
const dirs = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

// A project root with two evidence files, and the ledger written inside it.
function project(ledger, files = { "src/a.ts": "one\ntwo\nthree\n", "README.md": "# r\n" }) {
  const root = mkdtempSync(join(tmpdir(), "qa-checklist-"));
  dirs.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  if (ledger !== undefined) writeFileSync(join(root, "LEDGER.md"), ledger);
  return root;
}

function run(root, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: root, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr, lines: r.stdout.trim().split("\n").filter(Boolean) };
}

const check = (ledger, ...flags) => { const root = project(ledger); return run(root, "check", "LEDGER.md", "--root", root, ...flags); };
const failures = (r) => r.lines.filter((line) => /^LEDGER\.md:\d+: /.test(line));

const GOOD = `# QA ledger: demo

## Ideal
- [x] I1: parse accepts upper-case units
  evidence: \`bun test test/a.test.ts\` -> 12 pass, 0 fail
- [x] I2: README documents the error type
  evidence: README.md:1
- [X] I3: dead helper removed
  evidence: src/a.ts:2-3

## Gaps
- GAP G1 -> I1: "1H" returned NaN | status: fixed
- GAP G2 -> I3: legacyParse still exported | status: wontfix(the public API freeze in ROADMAP.md keeps it until 3.0)

\`\`\`text
- [ ] X9: an example inside a fence is not an item
- GAP G9 -> X9: not a gap either | status: open
\`\`\`
`;

describe("check: a complete ledger", () => {
  test("passes with exit 0 and the summary line", () => {
    const r = check(GOOD);
    assert.equal(r.code, 0, r.out + r.err);
    assert.deepEqual(r.lines, ["checklist ok: 3 items, 2 gaps closed"]);
  });

  test("passes --strict-ideal when every gap targets an Ideal item", () => {
    assert.equal(check(GOOD, "--strict-ideal").code, 0);
  });

  test("the root defaults to the working directory", () => {
    const root = project(GOOD);
    assert.equal(run(root, "check", "LEDGER.md").code, 0);
  });
});

describe("check: each failure exits 1 with one line naming it", () => {
  const cases = [
    ["unchecked item", GOOD.replace("- [x] I2", "- [ ] I2"), /I2 is not checked/],
    ["checked item without evidence", GOOD.replace("  evidence: README.md:1\n", ""), /I2 is checked but has no evidence/],
    ["empty evidence", GOOD.replace("evidence: README.md:1", "evidence:"), /I2 has an empty evidence line/],
    ["evidence file missing under root", GOOD.replace("README.md:1", "docs/missing.md"), /I2 evidence path not found under root: docs\/missing\.md/],
    ["bare-word evidence is a missing path", GOOD.replace("README.md:1", "works"), /I2 evidence path not found under root: works/],
    ["evidence path leaving the root", GOOD.replace("README.md:1", "../outside.md"), /I2 evidence path leaves the root: \.\.\/outside\.md/],
    ["absolute evidence path", GOOD.replace("README.md:1", "/etc/hosts"), /I2 evidence path leaves the root: \/etc\/hosts/],
    ["evidence line past the end of the file", GOOD.replace("src/a.ts:2-3", "src/a.ts:2-9"), /I3 evidence line 9 is past the end of src\/a\.ts \(3 lines\)/],
    ["command evidence without a result line", GOOD.replace("-> 12 pass, 0 fail", ""), /I1 command evidence needs `command` -> literal result line/],
    ["duplicate item IDs", GOOD.replace("- [X] I3", "- [X] I2").replace("G2 -> I3", "G2 -> I2"), /duplicate ID I2 \(first at line 6\)/],
    ["a gap reusing an item ID", GOOD.replace("GAP G1", "GAP I1"), /duplicate ID I1 \(first at line 4\)/],
    ["gap referencing an unknown item", GOOD.replace("G1 -> I1", "G1 -> I7"), /G1 references unknown item I7/],
    ["open gap", GOOD.replace("status: fixed", "status: open"), /G1 is still open/],
    ["wontfix without a reason", GOOD.replace(/wontfix\(.*\)/, "wontfix"), /G2 wontfix needs a reason: wontfix\(<reason>\)/],
    ["wontfix with an empty reason", GOOD.replace(/wontfix\(.*\)/, "wontfix(  )"), /G2 wontfix needs a reason/],
    ["unknown gap status", GOOD.replace("status: fixed", "status: done"), /G1 has unknown status "done"/],
    ["malformed item line", GOOD.replace("- [x] I2: README", "- [x] README"), /malformed item line/],
    ["malformed gap line", GOOD.replace("- GAP G1 -> I1:", "- GAP G1 I1"), /malformed gap line/],
    ["evidence line outside an item", GOOD.replace("## Gaps\n", "## Gaps\n  evidence: README.md\n"), /evidence line outside an item/],
    ["init placeholder left in place", GOOD.replace("parse accepts upper-case units", "<criterion>"), /I1 still holds an init placeholder/],
    ["no items at all", "# QA ledger: empty\n\n## Ideal\n", /no checklist items found/],
  ];
  for (const [name, ledger, pattern] of cases) {
    test(name, () => {
      const r = check(ledger);
      assert.equal(r.code, 1, `${name}: expected exit 1\n${r.out}${r.err}`);
      const lines = failures(r);
      assert.equal(lines.length, 1, `${name}: expected one failure line, got\n${r.out}`);
      assert.match(lines[0], pattern);
      assert.equal(r.lines.at(-1), "checklist failed: 1 problem");
    });
  }

  test("prints one line per failure and counts them", () => {
    const r = check(GOOD.replace("- [x] I2", "- [ ] I2").replace("status: fixed", "status: open").replace("src/a.ts:2-3", "src/gone.ts"));
    assert.equal(r.code, 1);
    assert.equal(failures(r).length, 3, r.out);
    assert.equal(r.lines.at(-1), "checklist failed: 3 problems");
  });
});

describe("check --strict-ideal", () => {
  const outside = GOOD.replace("## Gaps\n", "## Extra\n- [x] E1: logged elsewhere\n  evidence: README.md\n\n## Gaps\n- GAP G3 -> E1: noted outside the ideal | status: fixed\n");

  test("a gap targeting an item outside Ideal passes plain check", () => {
    assert.equal(check(outside).code, 0);
  });

  test("fails when a gap targets an item outside the Ideal section", () => {
    const r = check(outside, "--strict-ideal");
    assert.equal(r.code, 1);
    assert.ok(failures(r).some((line) => /G3 targets E1, which is not an Ideal item/.test(line)), r.out);
    assert.ok(failures(r).some((line) => /E1 sits outside the Ideal section/.test(line)), r.out);
  });

  test("fails when there is no Ideal section", () => {
    const r = check(GOOD.replace("## Ideal", "## Checklist"), "--strict-ideal");
    assert.equal(r.code, 1);
    assert.ok(failures(r).some((line) => /no "## Ideal" section/.test(line)), r.out);
  });

  test("fails when the Ideal has fewer items than the gaps target", () => {
    const thin = "# QA ledger: thin\n\n## Ideal\n- [x] I1: one\n  evidence: README.md\n\n## Notes\n- [x] N1: two\n  evidence: README.md\n\n## Gaps\n- GAP G1 -> I1: a | status: fixed\n- GAP G2 -> N1: b | status: fixed\n";
    const r = check(thin, "--strict-ideal");
    assert.equal(r.code, 1);
    assert.ok(failures(r).some((line) => /Ideal has 1 item but gaps target 2/.test(line)), r.out);
  });
});

describe("init", () => {
  test("writes a skeleton with the title that check rejects until filled", () => {
    const root = project(undefined);
    const made = run(root, "init", "qa/LEDGER.md", "--title", "duration parser");
    assert.equal(made.code, 0, made.out + made.err);
    const text = readFileSync(join(root, "qa/LEDGER.md"), "utf8");
    assert.match(text, /^# QA ledger: duration parser$/m);
    assert.match(text, /^## Ideal$/m);
    assert.match(text, /^## Gaps$/m);
    const r = run(root, "check", "qa/LEDGER.md", "--root", root);
    assert.equal(r.code, 1);
    assert.ok(r.lines.some((line) => /I1 is not checked/.test(line)), r.out);
    assert.ok(r.lines.some((line) => /G1 is still open/.test(line)), r.out);
  });

  test("refuses to overwrite an existing ledger", () => {
    const root = project(GOOD);
    const r = run(root, "init", "LEDGER.md", "--title", "again");
    assert.equal(r.code, 2);
    assert.equal(readFileSync(join(root, "LEDGER.md"), "utf8"), GOOD);
  });

  test("requires --title", () => {
    const root = project(undefined);
    assert.equal(run(root, "init", "LEDGER.md").code, 2);
    assert.equal(existsSync(join(root, "LEDGER.md")), false);
  });
});

describe("usage errors exit 2", () => {
  test("missing ledger file", () => {
    const root = project(undefined);
    assert.equal(run(root, "check", "nope.md").code, 2);
  });
  test("unknown command", () => {
    assert.equal(run(project(undefined), "verify", "x.md").code, 2);
  });
});
