import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { isTest } from "./harness-core.mjs";

export const DEFAULT_SECONDS = 120;
const MAX_RECEIPTS = 1_000;
const MAX_OUTPUT = 200_000;
const SHOWN_LINES = 30;
const SETTINGS = /^(?:package(?:-lock)?\.json|bun\.lockb?|bunfig\.toml|pnpm-lock\.yaml|yarn\.lock|tsconfig[^/]*\.json|(?:vite|vitest|jest)\.config\.\w+)$/;
const PRELOADS = /^(?:bunfig\.toml|(?:vite|vitest|jest)\.config\.\w+)$/;
const OPEN_INPUT = /\b(?:readdir(?:Sync)?|opendir(?:Sync)?|globSync|Glob|glob|fetch)\s*\(/;
const GIT_LOCATION = /^GIT_(?:DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE)$/;
const sha = (text) => createHash("sha256").update(text).digest("hex");

/** A test may import its runner through a helper, so its own text comes first and what it imports after. */
export function runnerOf(texts, packageJson = "{}") {
  for (const text of texts) {
    if (/["']bun:test["']/.test(text)) return "bun";
    if (/["']node:test["']/.test(text)) return "node";
  }
  const { dependencies, devDependencies } = JSON.parse(packageJson);
  return ["vitest", "jest"].find((name) => name in { ...dependencies, ...devDependencies });
}

function closure(path, graph) {
  const seen = new Set([path]);
  for (const file of seen) for (const target of graph.get(file) ?? []) seen.add(target);
  return [...seen].sort();
}

const FILE_NAME = /["'`]([^\s"'`/]+\.\w+)["'`]/g;

/** `key` names the exact code a test ran on. `open` marks a test that also reads inputs its imports do not show: a folder, the network, or a project file it names only in part. */
export function identify(path, graph, files, tool, names) {
  const settings = [...files.keys()].filter((file) => SETTINGS.test(file));
  const preloads = settings.filter((file) => PRELOADS.test(file))
    .flatMap((file) => [...files.get(file).matchAll(/["'](?:\.\/)?([\w./@-]+\.\w+)["']/g)].map((match) => match[1]).filter((name) => files.has(name)));
  const used = new Set([...closure(path, graph), ...settings, ...preloads.flatMap((file) => closure(file, graph))]);
  const reads = (text) => OPEN_INPUT.test(text) || [...text.matchAll(FILE_NAME)].some(([, name]) => names.has(name) && !files.has(name));
  const key = sha([path, tool, ...[...used].sort().map((file) => `${file} ${files.has(file) ? sha(files.get(file)) : "absent"}`)].join("\n"));
  return { key, used: [...used], open: [...used].some((file) => isTest(file) && reads(files.get(file) ?? "")) };
}

export function readReceipts(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return {};
    throw error;
  }
}

/** Changes with every write, also one that was undone again. */
const stamp = (root, file) => {
  const info = statSync(join(root, file), { bigint: true, throwIfNoEntry: false });
  return info ? `${info.ino} ${info.ctimeNs}` : "absent";
};

function saveReceipts(file, added, failed) {
  const newest = Object.entries({ ...readReceipts(file), ...added }).filter(([key]) => !failed.has(key)).sort(([, a], [, b]) => b.at - a.at).slice(0, MAX_RECEIPTS);
  mkdirSync(dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}`;
  writeFileSync(draft, JSON.stringify(Object.fromEntries(newest)));
  renameSync(draft, file);
}

/** Asked from this folder: Bun runs the preload scripts of a project it starts in, and that project may not be trusted. */
function versionOf(command, script) {
  const r = spawnSync(command, ["-p", script], { cwd: import.meta.dirname, encoding: "utf8", timeout: 5_000 });
  return r.status === 0 ? r.stdout.trim() : "";
}

function onPath(name) {
  const file = process.platform === "win32" ? `${name}.exe` : name;
  return (process.env.PATH ?? "").split(delimiter).filter(Boolean).map((folder) => join(folder, file)).filter(existsSync);
}

const running = new Set();
const nodeVersion = (command) => versionOf(command, "process.versions.bun ? '' : process.version");

/** A computer with only OmO has no bun command; OmO itself acts as Bun when BUN_BE_BUN is set. `node` on PATH can be a link to Bun. */
export function findTool(runner, root) {
  if (runner === "bun") {
    const command = onPath("bun")[0] ?? (process.versions.bun ? process.execPath : undefined);
    return command && { id: `bun ${versionOf(command, "process.versions.bun")}`, argv: (path) => [command, "test", `./${path}`] };
  }
  const node = [process.execPath, ...onPath("node")].find(nodeVersion);
  if (!node) return undefined;
  const id = `${runner} ${nodeVersion(node)}`;
  if (runner === "node") return { id, argv: (path) => [node, "--test", path] };
  const script = join(root, "node_modules", runner, runner === "jest" ? "bin/jest.js" : "vitest.mjs");
  return existsSync(script) ? { id, argv: (path) => [node, script, ...(runner === "jest" ? ["--runTestsByPath"] : ["run"]), path] } : undefined;
}

function stop(child) {
  if (!child.pid) return undefined;
  if (process.platform === "win32") return spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true }).status === 0;
  try {
    return process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
    return false;
  }
}

/** Test processes lead their own groups, so stopping this script does not stop them. */
export function stopRunning() {
  for (const child of running) stop(child);
}

function execute(argv, root, milliseconds) {
  return new Promise((done) => {
    const started = Date.now();
    const env = Object.fromEntries(Object.entries({ ...process.env, FORCE_COLOR: "0" }).filter(([name]) => !GIT_LOCATION.test(name) && name !== "NODE_TEST_CONTEXT" && (name !== "BUN_BE_BUN" || argv[0] === process.execPath)));
    const child = spawn(argv[0], argv.slice(1), { cwd: root, env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    running.add(child);
    let output = "";
    let late = false;
    const keep = (chunk) => {
      output = (output + chunk).slice(-MAX_OUTPUT);
    };
    child.stdout.setEncoding("utf8").on("data", keep);
    child.stderr.setEncoding("utf8").on("data", keep);
    const deadline = setTimeout(() => {
      late = true;
      stop(child);
    }, milliseconds);
    child.on("error", (error) => keep(error.message));
    child.on("close", (code) => {
      clearTimeout(deadline);
      running.delete(child);
      done({ status: late ? "unfinished" : code === 0 ? "passed" : "failed", ms: Date.now() - started, output });
    });
  });
}

function excerpt(output) {
  const lines = output.trimEnd().split("\n").filter((line) => line.trim() && !/^\s*(?:\(pass\)|✔|✓)/.test(line));
  return lines.slice(-SHOWN_LINES).join("\n");
}

export function planTests(tests, { graph, files, root, receiptFile }) {
  const receipts = readReceipts(receiptFile);
  const tools = new Map();
  const names = new Set([...files.keys()].map((file) => basename(file)));
  return tests.map((path) => {
    const runner = runnerOf([path, ...closure(path, graph)].map((file) => files.get(file) ?? ""), files.get("package.json"));
    if (runner && !tools.has(runner)) tools.set(runner, findTool(runner, root));
    const tool = tools.get(runner);
    if (!tool) return { path, status: "no-runner" };
    const { key, open, used } = identify(path, graph, files, tool.id, names);
    const stamps = used.map((file) => [file, stamp(root, file)]);
    const current = used.every((file) => !files.has(file) || (existsSync(join(root, file)) && readFileSync(join(root, file), "utf8") === files.get(file)));
    const unchanged = () => current && stamps.every(([file, was]) => stamp(root, file) === was);
    const receipt = receipts[key];
    return { path, key, open, unchanged, argv: tool.argv(path), receipt, status: receipt ? "proven" : "unproven" };
  });
}

/** Runs what has no receipt, tests this change edited first, then the quickest ones, until the time is used up. A failure beside other tests is confirmed alone, because a busy computer can break a test's own deadline. */
export async function runTests(plan, { root, receiptFile, edited = new Set(), seconds = DEFAULT_SECONDS, rerun = false }) {
  const until = Date.now() + seconds * 1_000;
  const lasting = new Map(Object.values(readReceipts(receiptFile)).map((receipt) => [receipt.path, receipt.ms]));
  const wait = plan.filter((test) => test.argv && (rerun || test.open || !test.receipt))
    .sort((a, b) => edited.has(b.path) - edited.has(a.path) || (lasting.get(a.path) ?? 0) - (lasting.get(b.path) ?? 0));
  const results = new Map(plan.filter((test) => !wait.includes(test)).map((test) => [test.path, { path: test.path, status: test.argv ? "reused" : "no-runner", ms: 0 }]));
  const passed = {};
  const unproven = new Set();
  const together = wait.length > 1;
  const runOne = async (test, extra = {}) => {
    const left = until - Date.now();
    const result = left > 0 ? await execute(test.argv, root, left) : { status: "unfinished", ms: 0, output: "" };
    if (result.status === "passed" && test.unchanged()) passed[test.key] = { path: test.path, at: Date.now(), ms: result.ms };
    if (result.status === "failed") unproven.add(test.key);
    else if (result.status === "passed") unproven.delete(test.key);
    results.set(test.path, { path: test.path, status: result.status, ms: result.ms, ...(result.status === "passed" ? extra : { output: excerpt(result.output) }) });
  };
  const failed = [];
  const work = async () => {
    for (let test = wait.shift(); test; test = wait.shift()) {
      await runOne(test);
      if (results.get(test.path).status === "failed") failed.push(test);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, availableParallelism() >> 1)) }, work));
  if (together) for (const test of failed) if (Date.now() < until) await runOne(test, { unsteady: true });
  if (Object.keys(passed).length || unproven.size) saveReceipts(receiptFile, passed, unproven);
  return plan.map((test) => results.get(test.path));
}

export const receiptPath = (commonDir, root) => join(resolve(root, commonDir), "omo-harness", "tests.json");
