import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// slop-ok: Windows cannot send SIGINT to one other process
const posixTest = process.platform === "win32" ? test.skip : test;

const MUTATE = join(import.meta.dirname, "../scripts/mutate.mjs");
const NODE = JSON.stringify(process.execPath);
const roots = [];
after(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

// A fixture project: lib.mjs under test, check.mjs as the test command, mutations.json for the gate.
function project(lib, check, mutations) {
  const dir = mkdtempSync(join(tmpdir(), "max-test-mutate-"));
  roots.push(dir);
  writeFileSync(join(dir, "lib.mjs"), lib);
  writeFileSync(join(dir, "check.mjs"), check);
  writeFileSync(join(dir, "mutations.json"), JSON.stringify(mutations));
  return dir;
}

const gate = (dir, cmd = `${NODE} check.mjs`, extra = []) =>
  spawnSync(process.execPath, [MUTATE, "mutations.json", "--cmd", cmd, ...extra], { cwd: dir, encoding: "utf8", timeout: 60_000 });

const ADD = 'export const add = (a, b) => a + b;\nexport const label = "sum";\n';
const CHECK_ADD = 'import { add } from "./lib.mjs";\nif (add(2, 3) !== 5) process.exit(1);\n';

test("a mutant the tests catch is killed, exit 0, file restored", () => {
  const dir = project(ADD, CHECK_ADD, [{ file: "lib.mjs", find: "a + b", replace: "a - b", note: "add -> sub" }]);
  const res = gate(dir);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /\| 1 \| lib\.mjs \| add -> sub \| killed \|/);
  assert.match(res.stdout, /killed 1\/1, survived 0, restore failures 0/);
  assert.equal(readFileSync(join(dir, "lib.mjs"), "utf8"), ADD);
});

test("a surviving mutant exits 1 and is named", () => {
  const dir = project(ADD, CHECK_ADD, [
    { file: "lib.mjs", find: "a + b", replace: "a - b", note: "add -> sub" },
    { file: "lib.mjs", find: '"sum"', replace: '"diff"', note: "label untested" },
  ]);
  const res = gate(dir);
  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.match(res.stdout, /\| 2 \| lib\.mjs \| label untested \| SURVIVED \|/);
  assert.match(res.stdout, /killed 1\/2, survived 1, restore failures 0/);
  assert.equal(readFileSync(join(dir, "lib.mjs"), "utf8"), ADD);
});

test("a find that is missing or not unique is rejected before any file changes or the command runs", () => {
  for (const find of ["a", "missing text", "ab", ""]) {
    const dir = project("ab ab\n", 'import { writeFileSync } from "node:fs";\nwriteFileSync("ran", "");\n', [{ file: "lib.mjs", find, replace: "x" }]);
    const res = gate(dir);
    assert.equal(res.status, 2, `${JSON.stringify(find)}: ${res.stdout}${res.stderr}`);
    assert.match(res.stderr, /lib\.mjs/);
    assert.equal(readFileSync(join(dir, "lib.mjs"), "utf8"), "ab ab\n");
    assert.equal(existsSync(join(dir, "ran")), false);
  }
});

test("overlapping matches count as more than one", () => {
  const dir = project("aaa\n", CHECK_ADD, [{ file: "lib.mjs", find: "aa", replace: "b" }]);
  assert.equal(gate(dir).status, 2);
});

test("a command that fails on the unmutated code is a usage error, not a kill", () => {
  const dir = project(ADD, "process.exit(3);\n", [{ file: "lib.mjs", find: "a + b", replace: "a - b" }]);
  const res = gate(dir);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /unmutated/);
  assert.equal(readFileSync(join(dir, "lib.mjs"), "utf8"), ADD);
});

test("the file is restored byte-identical when the command crashes (signal, throw, binary bytes)", () => {
  const bytes = Buffer.concat([Buffer.from("export const add = (a, b) => a + b;\r\n// "), Buffer.from([0xff, 0xfe, 0x00, 0xc3]), Buffer.from("\r\nexport const k = 1;")]);
  const crash = [
    'import { add } from "./lib.mjs";',
    "if (add(2, 3) !== 5) process.kill(process.pid, 'SIGKILL');",
    'import("./lib.mjs").then(({ k }) => { if (k !== 1) throw new Error("boom"); });',
  ].join("\n");
  const dir = project("", crash, [
    { file: "lib.mjs", find: "a + b", replace: "a * b", note: "sigkill" },
    { file: "lib.mjs", find: "k = 1", replace: "k = 2", note: "throws" },
  ]);
  writeFileSync(join(dir, "lib.mjs"), bytes);
  const res = gate(dir);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /killed 2\/2/);
  assert.deepEqual(readFileSync(join(dir, "lib.mjs")), bytes);
});

test("a mutant that hangs past --timeout is killed and the file restored", () => {
  const hang = 'import { add } from "./lib.mjs";\nif (add(2, 3) !== 5) setInterval(() => {}, 1e6);\n';
  const dir = project(ADD, hang, [{ file: "lib.mjs", find: "a + b", replace: "a - b" }]);
  const res = gate(dir, undefined, ["--timeout", "2"]);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /\| killed \(timeout\) \|/);
  assert.equal(readFileSync(join(dir, "lib.mjs"), "utf8"), ADD);
});

posixTest("SIGINT during a mutant restores the file and exits 130", async () => {
  const wait = 'import { add } from "./lib.mjs";\nif (add(2, 3) !== 5) { console.log("MUTANT-RUNNING"); setInterval(() => {}, 1e6); }\n';
  const dir = project(ADD, wait, [{ file: "lib.mjs", find: "a + b", replace: "a - b" }]);
  const child = spawn(process.execPath, [MUTATE, "mutations.json", "--cmd", `${NODE} check.mjs`], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
  const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  let seen = "";
  await new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error(`no MUTANT-RUNNING line: ${seen}`)), 30_000);
    child.stdout.on("data", (chunk) => {
      seen += chunk;
      if (seen.includes("MUTANT-RUNNING")) {
        clearTimeout(deadline);
        resolve();
      }
    });
  });
  assert.equal(readFileSync(join(dir, "lib.mjs"), "utf8").includes("a - b"), true);
  child.kill("SIGINT");
  assert.equal(await exited, 130);
  assert.equal(readFileSync(join(dir, "lib.mjs"), "utf8"), ADD);
});

test("a restore that cannot write exits 1 and points to the backup", { skip: process.getuid?.() === 0 && "root ignores file modes" }, () => {
  const lock = 'import { chmodSync } from "node:fs";\nimport { add } from "./lib.mjs";\nif (add(2, 3) !== 5) { chmodSync("lib.mjs", 0o444); process.exit(1); }\n';
  const dir = project(ADD, lock, [{ file: "lib.mjs", find: "a + b", replace: "a - b" }]);
  const res = gate(dir);
  chmodSync(join(dir, "lib.mjs"), 0o644);
  assert.equal(res.status, 1, res.stdout + res.stderr);
  const backup = /RESTORE FAILED lib\.mjs: .*original kept at (\S+)/.exec(res.stdout + res.stderr)?.[1];
  assert.ok(backup, res.stdout + res.stderr);
  assert.equal(readFileSync(backup, "utf8"), ADD);
  rmSync(join(backup, ".."), { recursive: true, force: true });
});

test("usage errors exit 2", () => {
  const dir = project(ADD, CHECK_ADD, [{ file: "lib.mjs", find: "a + b", replace: "a - b" }]);
  assert.equal(spawnSync(process.execPath, [MUTATE, "mutations.json"], { cwd: dir }).status, 2);
  assert.equal(spawnSync(process.execPath, [MUTATE, "--cmd", "true"], { cwd: dir }).status, 2);
  writeFileSync(join(dir, "bad.json"), '[{"file":"lib.mjs"}]');
  assert.equal(spawnSync(process.execPath, [MUTATE, "bad.json", "--cmd", "true"], { cwd: dir }).status, 2);
});
