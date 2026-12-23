import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/swarm.mjs", import.meta.url));
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
const PLAN = ".omo/swarm/demo/plan.json";

const unit = (id, extra = {}) => ({ id, goal: `make ${id}`, files: [`src/${id}.txt`], steps: [`write ok to src/${id}.txt`], check: `grep -qx ok src/${id}.txt`, ...extra });
const plan = (units, extra = {}) => ({ goal: "all parts say ok", direction: ["the word is ok"], finalCheck: "test $(cat src/*.txt | sort -u) = ok", units, ...extra });

function project(t, content) {
  const root = mkdtempSync(join(tmpdir(), "swarm-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const swarm = (command, ...args) => {
    const r = spawnSync(process.execPath, [script, command, PLAN, ...args], { cwd: root, env, encoding: "utf8", timeout: 20_000 });
    assert.equal(r.error, undefined);
    return { code: r.status, out: r.stdout.trim().split("\n").filter(Boolean), err: r.stderr.trim().split("\n").filter(Boolean) };
  };
  git("init", "-q", "-b", "main");
  put("README.md", "demo\n");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  put(PLAN, JSON.stringify(content));
  return { root, git, put, swarm };
}

test("a sound plan starts in dependency waves", (t) => {
  const p = project(t, plan([unit("a"), unit("b"), unit("c", { dependsOn: ["a", "b"] })]));
  assert.deepEqual(p.swarm("start"), { code: 0, out: ["wave 1: a b", "wave 2: c"], err: [] });
  assert.equal(p.swarm("start").code, 2);
});

for (const [name, content, message] of [
  ["two owners for one file", plan([unit("a"), unit("b", { files: ["./src/a.txt"] })]), "b: src/a.txt already belongs to a; give each file one owner"],
  ["a unit too wide for a small model", plan([unit("a", { files: ["1", "2", "3", "4"] })]), "a: 4 files is too wide for a small model; split it to 3 or fewer"],
  ["a check that cannot fail", plan([unit("a", { check: "echo done" })]), "a: check must be a command that fails when the unit is wrong"],
  ["a large-model lane", plan([unit("a", { category: "ultrabrain" })]), "a: category ultrabrain is not a small-model lane (quick, unspecified-low); do that part yourself"],
  ["no settled direction", plan([unit("a")], { direction: [] }), "plan: direction needs at least one decision the workers must follow"],
  ["no check on the combined result", plan([unit("a")], { finalCheck: "true" }), "plan: finalCheck must be a command that can fail on the combined result"],
  ["a dependency cycle", plan([unit("a", { dependsOn: ["b"] }), unit("b", { dependsOn: ["a"] })]), "plan: dependsOn forms a cycle"],
  ["a path outside the project", plan([unit("a", { files: ["../x"] })]), "a: ../x must be an exact path inside the project"],
]) test(`start refuses ${name}`, (t) => {
  assert.deepEqual(project(t, content).swarm("start"), { code: 1, out: [], err: [message] });
});

test("verify reruns checks, so a worker's false DONE, an unowned edit and a commit are all caught", (t) => {
  const p = project(t, plan([unit("a"), unit("b"), unit("c")]));
  p.put("user.txt", "the user's own change\n");
  p.swarm("start");
  p.put("src/a.txt", "ok\n");
  p.put("src/b.txt", "almost\n");
  assert.deepEqual(p.swarm("verify", "--unit", "a"), { code: 0, out: ["ok a: check exited 0"], err: [] });
  p.put("stray.txt", "x\n");
  const wave = p.swarm("verify");
  assert.equal(wave.code, 1);
  assert.deepEqual(wave.err, ["tree: stray.txt changed but no unit owns it", "b: check failed: no output", "c: none of its files changed"]);
  p.git("commit", "-q", "--allow-empty", "-m", "worker commit");
  assert.equal(p.swarm("verify", "--unit", "a").err[0], "tree: HEAD moved since start; a worker may have committed");
});

test("weakening a check after the start does not turn a wrong result into a pass", (t) => {
  const p = project(t, plan([unit("a")]));
  p.swarm("start");
  p.put("src/a.txt", "wrong\n");
  assert.equal(p.swarm("verify").code, 1);
  p.put(PLAN, JSON.stringify(plan([unit("a", { check: "echo ran | tee marker | grep -q ran" })], { finalCheck: "test -s src/a.txt" })));
  const { code, err } = p.swarm("verify");
  assert.equal(code, 1);
  assert.match(err[0], /^plan: changed since start/);
  assert.equal(existsSync(join(p.root, "marker")), false);
});

test("a plan kept at the project root does not report its own records", (t) => {
  const p = project(t, plan([unit("a")]));
  p.put("plan.json", JSON.stringify(plan([unit("a")])));
  const at = (command) => spawnSync(process.execPath, [script, command, "plan.json"], { cwd: p.root, env, encoding: "utf8" });
  assert.equal(at("start").status, 0);
  p.put("src/a.txt", "ok\n");
  const done = at("verify");
  assert.equal(done.status, 0, done.stderr);
});

test("the final check covers what no unit check sees", (t) => {
  const p = project(t, plan([unit("a", { check: "test -s src/a.txt" }), unit("b")]));
  p.swarm("start");
  p.put("src/a.txt", "okay\n");
  p.put("src/b.txt", "ok\n");
  assert.match(p.swarm("verify").err.join("\n"), /^final: check failed/);
  p.put("src/a.txt", "ok\n");
  assert.deepEqual(p.swarm("verify").out.at(-1), "ok final: check exited 0");
});

test("a brief carries the decisions, ownership and check a cold worker needs", (t) => {
  const p = project(t, plan([unit("a", { read: ["README.md"] })]));
  const text = p.swarm("brief", "a").out.join("\n").replaceAll("\\", "/");
  for (const part of ["TASK: make a", `Project root, not necessarily your current folder: ${realpathSync(p.root).replaceAll("\\", "/")}`, "- the word is ok", "Write only: src/a.txt", "Read first: README.md", "1. write ok to src/a.txt", "Check, run from the project root: grep -qx ok src/a.txt", "Do not commit"]) assert.ok(text.includes(part), part);
  assert.equal(p.swarm("brief", "zzz").code, 2);
});
