import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { resolveOracleCli, resolveTransportCli } from "../scripts/pro-engine.mjs";
import { parseLocationFlags, prepareInvocation } from "../scripts/transport-guard.mjs";
import * as legacyGuard from "../scripts/oracle-guard.mjs";

const scripts = new URL("../scripts/", import.meta.url).pathname;
const dir = mkdtempSync(join(os.tmpdir(), "pro-review-naming-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const node = (args, cwd = dir) => spawnSync(process.execPath, args, { cwd, encoding: "utf8" });

test("PRO_REVIEW_TRANSPORT_CLI is preferred and PRO_REVIEW_ORACLE_CLI is still accepted", () => {
  assert.equal(resolveTransportCli({ PRO_REVIEW_TRANSPORT_CLI: "/a/new.js", PRO_REVIEW_ORACLE_CLI: "/a/old.js" }), "/a/new.js");
  assert.equal(resolveTransportCli({ PRO_REVIEW_ORACLE_CLI: "/a/old.js" }), "/a/old.js");
  assert.throws(() => resolveTransportCli({ PRO_REVIEW_TRANSPORT_CLI: "rel.js" }), /PRO_REVIEW_TRANSPORT_CLI must be an absolute path/);
  assert.throws(() => resolveTransportCli({ PRO_REVIEW_ORACLE_CLI: "rel.js" }), /PRO_REVIEW_ORACLE_CLI must be an absolute path/);
  assert.equal(resolveOracleCli, resolveTransportCli);
});

test("guard location flags accept the new names and the old aliases in any order", () => {
  const want = { cli: "/c", home: "/h", profile: "/p", args: ["status", "--all"] };
  assert.deepEqual(parseLocationFlags(["--transport-cli", "/c", "--transport-home", "/h", "--profile-dir", "/p", "status", "--all"]), want);
  assert.deepEqual(parseLocationFlags(["--oracle-cli", "/c", "--oracle-home", "/h", "--profile-dir", "/p", "status", "--all"]), want);
  assert.deepEqual(parseLocationFlags(["--profile-dir", "/p", "--oracle-home", "/h", "--transport-cli", "/c", "status", "--all"]), want);
  assert.throws(() => parseLocationFlags(["--transport-cli", "/c", "--profile-dir", "/p", "status"]), /expected --transport-cli/);
  assert.throws(() => parseLocationFlags(["--transport-cli", "/c", "--oracle-cli", "/d", "--transport-home", "/h", "--profile-dir", "/p"]), /expected --transport-cli/);
});

test("the guard still rejects relative paths, and the old module and command line forward to it", () => {
  assert.throws(() => prepareInvocation({ cli: "rel", home: "/h", profile: "/p", args: ["status"] }),
    /--transport-cli, --transport-home and --profile-dir must be absolute paths/);
  assert.equal(legacyGuard.prepareInvocation, prepareInvocation);
  for (const [script, flags] of [["transport-guard.mjs", ["--transport-cli", "--transport-home"]], ["oracle-guard.mjs", ["--oracle-cli", "--oracle-home"]]]) {
    const run = node([join(scripts, script), flags[0], "rel", flags[1], "/h", "--profile-dir", "/p", "status"]);
    assert.equal(run.status, 2, script);
    assert.match(run.stderr, /must be absolute paths/, script);
  }
});

const sectionedReport = (marker) => [
  "# OmO Pro Review", "", "## Verdict", "", "APPROVE", "", "One sentence.", "", "## Scope", "",
  "- reviewed: `a.txt`", "- not reviewed: nothing", "- engine: test", "", "## Findings", "", "No confirmed findings.", "",
  "## Checks run", "", "- `none` -> not run", "", "## Limits", "", "- none", "", "PRO_REVIEW_DONE " + marker, ""].join("\n");

test("plan records the new transport label and verify accepts a manifest with the old one", () => {
  const out = join(dir, "out");
  writeFileSync(join(dir, "a.txt"), "hello\n");
  const plan = node([join(scripts, "handoff.mjs"), "plan", "--repo", dir, "--target", "a.txt", "--out", out, "--question", "q"]);
  assert.equal(plan.status, 0, plan.stderr);
  const manifestPath = join(out, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.engine.transport, "pro-review-transport-0.21.1");

  const marker = /PRO_REVIEW_DONE (\S+)|\b(PR-[0-9a-f]+)\b/.exec(readFileSync(join(out, "brief-pass1.md"), "utf8"));
  const report = join(out, "report-pass1.md");
  writeFileSync(report, sectionedReport(marker[1] ?? marker[2]));
  const verifyArgs = [join(scripts, "handoff.mjs"), "verify", "--report", report, "--manifest", manifestPath, "--format", "terminal"];
  assert.equal(node(verifyArgs).status, 0, "new label");

  for (const oldLabel of ["oracle-0.21.1-browser", "oracle-0.21.1"]) {
    manifest.engine.transport = oldLabel;
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    const run = node(verifyArgs);
    assert.equal(run.status, 0, oldLabel + ": " + run.stderr);
  }
});
