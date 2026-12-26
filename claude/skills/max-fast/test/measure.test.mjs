import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compare, countLines, mad, median } from "../scripts/measure.mjs";

const SCRIPT = join(import.meta.dirname, "../scripts/measure.mjs");
const scratch = mkdtempSync(join(tmpdir(), "max-fast-measure-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
const json = (name, value) => {
  const path = join(scratch, name);
  writeFileSync(path, JSON.stringify(value));
  return path;
};
const MACHINE = "darwin-arm64 test-cpu x8";
const timed = (samples, extra = {}) => ({ kind: "time", cmd: "node bench.js", machine: MACHINE, samples, median: median(samples), mad: mad(samples), ...extra });
const PASS = 'node -e "process.exit(0)"';
const FAIL = 'node -e "process.exit(3)"';

describe("median and mad", () => {
  test("odd, even and single-sample inputs", () => {
    assert.equal(median([5, 1, 3]), 3);
    assert.equal(median([4, 1, 3, 2]), 2.5);
    assert.equal(median([7]), 7);
    assert.equal(mad([1, 2, 3, 4, 100]), 1);
    assert.equal(mad([10, 10, 10]), 0);
  });
});

describe("compare", () => {
  const before = timed([100, 102, 98, 101, 99]);
  const after = timed([10, 11, 9, 10, 10]);

  test("a 10x gain far above the noise passes", () => {
    const verdict = compare(before, after, { minGain: 10 });
    assert.equal(verdict.pass, true);
    assert.deepEqual(verdict.reasons, []);
    assert.equal(verdict.factor, 10);
  });

  test("a real gain under the asked factor fails", () => {
    assert.deepEqual(compare(before, after, { minGain: 11 }).reasons, ["gain-below-min"]);
  });

  test("a gain inside 3x the larger MAD is noise", () => {
    const noisy = timed([10, 40, 2, 30, 1]);
    const verdict = compare(timed([20, 60, 5, 45, 2]), noisy, { minGain: 1.5 });
    assert.ok(verdict.factor >= 1.5);
    assert.deepEqual(verdict.reasons, ["within-noise"]);
  });

  test("a slower after never passes, even with min gain 1", () => {
    assert.deepEqual(compare(after, before, { minGain: 1 }).reasons, ["gain-below-min"]);
  });

  test("the invariant command must exit 0", () => {
    assert.equal(compare(before, after, { minGain: 2, invariant: PASS }).pass, true);
    assert.deepEqual(compare(before, after, { minGain: 2, invariant: FAIL }).reasons, ["invariant-failed"]);
  });

  test("timed results need three samples, the same command and the same machine", () => {
    assert.deepEqual(compare(timed([100, 100]), timed([1, 1]), { minGain: 2 }).reasons, ["too-few-samples"]);
    assert.deepEqual(compare(before, { ...after, cmd: "node other.js" }, { minGain: 2 }).reasons, ["different-command"]);
    assert.deepEqual(compare(before, { ...after, machine: "linux-x64 other x4" }, { minGain: 2 }).reasons, ["different-machine"]);
  });

  test("a parsed metric is compared instead of wall time, higher-is-better when asked", () => {
    const metric = (samples) => ({ pattern: "ops=(\\d+)", samples, median: median(samples), mad: mad(samples) });
    const slowWall = timed([50, 50, 50], { metric: metric([100, 100, 100]) });
    const fastWall = timed([50, 50, 50], { metric: metric([1000, 1000, 1000]) });
    assert.equal(compare(slowWall, fastWall, { minGain: 10, higher: true }).pass, true);
    assert.deepEqual(compare(slowWall, fastWall, { minGain: 10 }).reasons, ["gain-below-min"]);
  });

  test("line counts compare exactly: half the lines is a 2x gain", () => {
    const loc = (lines) => ({ kind: "loc", glob: ["src/**/*.ts"], files: 3, samples: [lines], median: lines, mad: 0 });
    assert.equal(compare(loc(1000), loc(500), { minGain: 2 }).pass, true);
    assert.deepEqual(compare(loc(1000), loc(501), { minGain: 2 }).reasons, ["gain-below-min"]);
    assert.deepEqual(compare(loc(1000), { ...loc(400), glob: ["**/*.ts"] }, { minGain: 2 }).reasons, ["different-glob"]);
    assert.deepEqual(compare(loc(1000), timed([1, 1, 1]), { minGain: 2 }).reasons, ["different-kind"]);
  });
});

describe("cli", () => {
  test("compare exits 0 on a pass and 1 on a fail, with a JSON verdict", () => {
    const b = json("before.json", timed([100, 101, 99]));
    const a = json("after.json", timed([10, 10, 10]));
    const ok = cli("compare", b, a, "--min-gain", "5", "--invariant", PASS);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).pass, true);
    const bad = cli("compare", b, a, "--min-gain", "5", "--invariant", FAIL);
    assert.equal(bad.status, 1);
    assert.deepEqual(JSON.parse(bad.stdout).reasons, ["invariant-failed"]);
  });

  test("usage errors exit 2", () => {
    assert.equal(cli("compare", "x.json").status, 2);
    assert.equal(cli("--runs", "3").status, 2);
    assert.equal(cli("compare", join(scratch, "missing.json"), join(scratch, "missing.json"), "--min-gain", "0.5").status, 2);
  });

  test("run mode writes samples, median, mad and the parsed metric", () => {
    const out = join(scratch, "run.json");
    const cmd = `"${process.execPath}" -e "let x=0;for(let i=0;i<1e5;i++)x+=i;console.log('ops=42')"`;
    const res = cli("--cmd", cmd, "--runs", "3", "--metric", "ops=(\\d+)", "--out", out);
    assert.equal(res.status, 0, res.stderr);
    const result = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(result.kind, "time");
    assert.equal(result.cmd, cmd);
    assert.equal(result.samples.length, 3);
    assert.ok(result.samples.every((ms) => Number.isFinite(ms) && ms >= 0));
    assert.equal(result.median, median(result.samples));
    assert.equal(result.mad, mad(result.samples));
    assert.deepEqual(result.metric.samples, [42, 42, 42]);
    assert.equal(result.metric.mad, 0);
  });

  test("a failing benchmark command or a missing metric fails the run", () => {
    assert.equal(cli("--cmd", FAIL, "--runs", "3").status, 1);
    assert.equal(cli("--cmd", PASS, "--runs", "3", "--metric", "ops=(\\d+)").status, 1);
  });
});

describe("loc", () => {
  test("counts non-blank lines of matching files and skips node_modules and .git", () => {
    const root = join(scratch, "repo");
    mkdirSync(join(root, "src/deep"), { recursive: true });
    mkdirSync(join(root, "node_modules/pkg"), { recursive: true });
    mkdirSync(join(root, ".git"), { recursive: true });
    writeFileSync(join(root, "src/a.ts"), "one\n\n  \ntwo\n");
    writeFileSync(join(root, "src/deep/b.ts"), "three");
    writeFileSync(join(root, "src/c.md"), "not counted\n");
    writeFileSync(join(root, "node_modules/pkg/x.ts"), "skipped\n");
    writeFileSync(join(root, ".git/y.ts"), "skipped\n");
    assert.deepEqual(countLines(root, ["**/*.ts"]), { files: 2, lines: 3 });
    const res = cli("loc", "--root", root, "--glob", "**/*.ts", "--glob", "**/*.md");
    assert.equal(res.status, 0, res.stderr);
    const result = JSON.parse(res.stdout);
    assert.deepEqual([result.kind, result.files, result.median, result.mad, result.samples], ["loc", 3, 4, 0, [4]]);
  });
});
