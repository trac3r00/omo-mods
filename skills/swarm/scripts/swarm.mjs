#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

class UsageError extends Error {}

/** Git for Windows brings sh but leaves it off Path; `sh` or `bash` found there can be WSL, a separate Linux system. */
const SHELL = process.platform === "win32" ? join(spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout?.trim() || "", "../../../bin/sh.exe") : "sh";

const USAGE = `usage: swarm.mjs start PLAN | brief PLAN UNIT | verify PLAN [--unit ID]...   (bare checkout: --git-dir D --work-tree W)
start   checks the plan, prints its waves and records the tree before any worker runs
brief   prints the full prompt for one unit
verify  runs each unit's check itself and finds edits outside the owned files
exit 0 ok, 1 plan or unit failures (one per stderr line), 2 usage or setup error`;
const LIMITS = { files: 3, steps: 7, seconds: 300 };
const LANES = ["quick", "unspecified-low"];
const EMPTY_CHECK = /^\s*(?:true|:|exit 0|echo\b[^&|;]*|ls\b[^&|;]*|cat\b[^&|;]*)\s*$/;
const words = (value) => typeof value === "string" && value.trim().length > 0;
const list = (value) => Array.isArray(value) && value.every(words) ? value : null;
const inside = (path) => !path.startsWith("/") && !posix.normalize(path).startsWith("..") && !/[*?]/.test(path);

function readPlan(file) {
  if (!file || !existsSync(file)) throw new UsageError(`plan ${file ?? ""} not found\n${USAGE}`);
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new UsageError(`${file}: ${error.message}`);
  }
}

function waves(units) {
  const done = new Set();
  const out = [];
  let rest = units;
  while (rest.length) {
    const ready = rest.filter((unit) => (unit.dependsOn ?? []).every((id) => done.has(id)));
    if (!ready.length) return null;
    out.push(ready.map((unit) => unit.id));
    for (const unit of ready) done.add(unit.id);
    rest = rest.filter((unit) => !done.has(unit.id));
  }
  return out;
}

function planIssues(plan) {
  const issues = [];
  if (!words(plan?.goal)) issues.push("plan: goal is missing");
  if (!list(plan?.direction)?.length) issues.push("plan: direction needs at least one decision the workers must follow");
  if (!words(plan?.finalCheck) || EMPTY_CHECK.test(plan.finalCheck)) issues.push("plan: finalCheck must be a command that can fail on the combined result");
  const units = Array.isArray(plan?.units) ? plan.units : [];
  if (!units.length) return [...issues, "plan: units is empty"];
  const ids = new Set();
  for (const [i, unit] of units.entries()) {
    const at = /^[a-z0-9][a-z0-9-]*$/.test(unit?.id ?? "") ? unit.id : `units[${i}]`;
    if (at !== unit?.id) issues.push(`${at}: id must be lower-case letters, digits and hyphens`);
    if (ids.has(unit?.id)) issues.push(`${at}: id is used twice`);
    ids.add(unit?.id);
    if (!words(unit?.goal)) issues.push(`${at}: goal is missing`);
    const files = list(unit?.files);
    if (!files?.length) issues.push(`${at}: files must name what this unit alone may write`);
    else {
      if (files.length > LIMITS.files) issues.push(`${at}: ${files.length} files is too wide for a small model; split it to ${LIMITS.files} or fewer`);
      for (const path of files) if (!inside(path)) issues.push(`${at}: ${path} must be an exact path inside the project`);
    }
    if (unit?.read !== undefined && !list(unit.read)) issues.push(`${at}: read must be a list of paths`);
    const steps = list(unit?.steps);
    if (!steps?.length) issues.push(`${at}: steps are missing; a unit whose steps you cannot write still needs your judgment`);
    else if (steps.length > LIMITS.steps) issues.push(`${at}: ${steps.length} steps; split it to ${LIMITS.steps} or fewer`);
    if (!words(unit?.check) || EMPTY_CHECK.test(unit.check)) issues.push(`${at}: check must be a command that fails when the unit is wrong`);
    if (!LANES.includes(unit?.category ?? "quick")) issues.push(`${at}: category ${unit.category} is not a small-model lane (${LANES.join(", ")}); do that part yourself`);
  }
  for (const unit of units) for (const id of unit?.dependsOn ?? []) if (!ids.has(id)) issues.push(`${unit.id}: depends on unknown unit ${id}`);
  const owners = new Map();
  for (const unit of units) for (const path of list(unit?.files) ?? []) {
    const key = posix.normalize(path);
    if (owners.has(key)) issues.push(`${unit.id}: ${key} already belongs to ${owners.get(key)}; give each file one owner`);
    else owners.set(key, unit.id);
  }
  if (!issues.length && !waves(units)) issues.push("plan: dependsOn forms a cycle");
  return issues;
}

function brief(plan, unit, root) {
  return [
    `TASK: ${unit.goal}`,
    "",
    `Project root, not necessarily your current folder: ${root}`,
    `Overall goal, for context only: ${plan.goal}`,
    "Decisions already made. Follow them; do not reopen them:",
    ...plan.direction.map((item) => `- ${item}`),
    "",
    `Write only: ${unit.files.join(", ")}`,
    ...(unit.read?.length ? [`Read first: ${unit.read.join(", ")}`] : []),
    "Do not commit, push, install, delete other files, start servers or spawn agents.",
    "",
    "Steps:",
    ...unit.steps.map((step, i) => `${i + 1}. ${step}`),
    "",
    `Check, run from the project root: ${unit.check}`,
    "Never edit the check or its tests to make it pass unless they are in your write list.",
    "",
    "Finish with one of these lines and nothing after it:",
    "DONE: <the check's last output line>",
    "BLOCKED: <the exact step, what you saw, and the decision you need>",
  ].join("\n");
}

const planHash = (plan) => createHash("sha256").update(JSON.stringify(plan)).digest("hex");

function gitFlags(values) {
  if ((values["git-dir"] === undefined) !== (values["work-tree"] === undefined)) throw new UsageError("pass --git-dir and --work-tree together");
  return values["git-dir"] ? ["--git-dir", resolve(values["git-dir"]), "--work-tree", resolve(values["work-tree"])] : [];
}

function git(flags, args, cwd) {
  const r = spawnSync("git", [...flags, ...args], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new UsageError(`git ${args[0]} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
  return r.stdout;
}

function snapshot(flags, root) {
  const out = {};
  for (const entry of git(flags, ["status", "--porcelain=v1", "--no-renames", "-uall", "-z"], root).split("\0").filter(Boolean)) {
    const path = entry.slice(3);
    const full = join(root, path);
    const stat = lstatSync(full, { throwIfNoEntry: false });
    out[path] = !stat ? "deleted" : stat.isFile() ? createHash("sha256").update(readFileSync(full)).digest("hex") : "not a file";
  }
  return out;
}

function runCheck(command, cwd) {
  const r = spawnSync(SHELL, ["-c", command], { cwd, encoding: "utf8", timeout: LIMITS.seconds * 1000, maxBuffer: 64 * 1024 * 1024 });
  const tail = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim().split("\n").slice(-3).join(" | ").slice(0, 400);
  return { ok: r.status === 0, detail: r.error?.code === "ETIMEDOUT" ? `no result in ${LIMITS.seconds} s` : tail };
}

function main(argv) {
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { unit: { type: "string", multiple: true }, "git-dir": { type: "string" }, "work-tree": { type: "string" } } });
  if (!["start", "brief", "verify"].includes(command)) throw new UsageError(USAGE);
  const file = positionals[0];
  const plan = readPlan(file);
  const issues = planIssues(plan);
  if (issues.length) {
    console.error(issues.join("\n"));
    return 1;
  }
  const flags = gitFlags(values);
  const root = git(flags, ["rev-parse", "--show-toplevel"]).trim();
  if (command === "brief") {
    const unit = plan.units.find((item) => item.id === positionals[1]);
    if (!unit) throw new UsageError(`no unit ${positionals[1] ?? ""}; the plan has ${plan.units.map((item) => item.id).join(", ")}`);
    console.log(brief(plan, unit, root));
    return 0;
  }
  const state = join(dirname(resolve(file)), "start.json");
  if (command === "start") {
    if (existsSync(state)) throw new UsageError(`${state} exists: this plan already started; use a new folder for a new plan`);
    writeFileSync(state, `${JSON.stringify({ plan: planHash(plan), head: git(flags, ["rev-parse", "HEAD"], root).trim(), files: snapshot(flags, root) }, null, 2)}\n`);
    waves(plan.units).forEach((ids, i) => console.log(`wave ${i + 1}: ${ids.join(" ")}`));
    return 0;
  }
  if (!existsSync(state)) throw new UsageError(`${state} missing: run start before the workers`);
  const known = new Set(plan.units.map((unit) => unit.id));
  for (const id of values.unit ?? []) if (!known.has(id)) throw new UsageError(`no unit ${id}`);
  const start = JSON.parse(readFileSync(state, "utf8"));
  if (start.plan !== planHash(plan)) {
    console.error("plan: changed since start; put a new plan in a new folder instead of changing a check that workers were given");
    return 1;
  }
  const failures = [];
  if (git(flags, ["rev-parse", "HEAD"], root).trim() !== start.head) failures.push("tree: HEAD moved since start; a worker may have committed");
  const now = snapshot(flags, root);
  const own = new Set([resolve(file), state].map((path) => relative(root, realpathSync(path))));
  const changed = new Set([...Object.keys(now), ...Object.keys(start.files)].filter((path) => now[path] !== start.files[path] && !own.has(path) && !path.startsWith(".omo/")));
  const owned = new Set(plan.units.flatMap((unit) => unit.files.map((path) => posix.normalize(path))));
  for (const path of changed) if (!owned.has(path)) failures.push(`tree: ${path} changed but no unit owns it`);
  const chosen = plan.units.filter((unit) => !values.unit || values.unit.includes(unit.id));
  for (const unit of chosen) {
    if (!unit.files.some((path) => changed.has(posix.normalize(path)))) {
      failures.push(`${unit.id}: none of its files changed`);
      continue;
    }
    const { ok, detail } = runCheck(unit.check, root);
    if (ok) console.log(`ok ${unit.id}: ${detail || "check exited 0"}`);
    else failures.push(`${unit.id}: check failed: ${detail || "no output"}`);
  }
  if (!values.unit && !failures.length) {
    const { ok, detail } = runCheck(plan.finalCheck, root);
    if (ok) console.log(`ok final: ${detail || "check exited 0"}`);
    else failures.push(`final: check failed: ${detail || "no output"}`);
  }
  if (failures.length) console.error(failures.join("\n"));
  return failures.length ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError) && !String(error?.code).startsWith("ERR_PARSE_ARGS")) throw error;
  console.error(error.message);
  process.exitCode = 2;
}
