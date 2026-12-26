#!/usr/bin/env node
// Freezes a max-build run's orders and edit scope, then fails any change or report that leaves them.
// Usage:
//   scope.mjs init  --slug S --order "<user's words>"... [--path GLOB]... [--git-dir D --work-tree W]
//   scope.mjs amend --slug S --path GLOB --reason "<why>"
//   scope.mjs check --slug S [--report FILE]
// Exit 0 ok, 1 offenders (one per stderr line), 2 usage or setup error.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

class UsageError extends Error {}

function git(config, ...args) {
  const flags = config ? ["--git-dir", config.gitDir, "--work-tree", config.workTree] : [];
  const r = spawnSync("git", [...flags, ...args], { encoding: "utf8" });
  return r.status === 0 ? r.stdout : null;
}

function top(config) {
  const out = git(config, "rev-parse", "--show-toplevel");
  if (out === null) throw new UsageError("not a git work tree; pass --git-dir and --work-tree");
  return out.trim();
}

const head = (config) => git(config, "rev-parse", "--verify", "-q", "HEAD")?.trim() || null;

// Porcelain v1 -z: "XY path\0", and renames/copies add "orig\0" after the entry.
function dirtyPaths(config) {
  const out = git(config, "status", "--porcelain=v1", "-uall", "-z");
  if (out === null) throw new UsageError("git status failed");
  const tokens = out.split("\0");
  const paths = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    paths.push(entry.slice(3));
    if (/[RC]/.test(entry.slice(0, 2))) paths.push(tokens[++i]);
  }
  return paths;
}

function committedPaths(config, since) {
  if (!head(config)) return [];
  const out = since ? git(config, "diff", "--name-only", "--no-renames", "-z", since, "HEAD") : git(config, "ls-tree", "-r", "--name-only", "-z", "HEAD");
  return (out ?? "").split("\0").filter(Boolean);
}

function hash(root, path) {
  try {
    return createHash("sha256").update(readFileSync(join(root, path))).digest("hex");
  } catch (error) {
    if (error.code === "ENOENT") return "deleted";
    if (error.code === "EISDIR") return "dir";
    throw error;
  }
}

// "**" crosses directories, "*" and "?" stay inside one, a trailing "/" means everything below.
function globToRegExp(glob) {
  let source = "";
  const g = glob.replace(/^\.\//, "").replace(/\/$/, "/**");
  for (let i = 0; i < g.length; i++) {
    if (g.startsWith("**/", i)) { source += "(?:.*/)?"; i += 2; }
    else if (g.startsWith("**", i)) { source += ".*"; i += 1; }
    else if (g[i] === "*") source += "[^/]*";
    else if (g[i] === "?") source += "[^/]";
    else source += g[i].replace(/[\\^$.|+()[\]{}]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

const words = (text) => text.toLowerCase().replace(/\s+/g, " ").trim();

// A line answers its order only if it quotes the order's opening words, so swapped answers fail.
function reportOffenders(text, orders) {
  const count = orders.length;
  const offenders = [];
  const seen = new Set();
  let last = 0;
  for (const line of text.split("\n")) {
    const match = /^\s*(?:-\s+)?O(\d+)\b/.exec(line);
    if (!match) continue;
    const n = Number(match[1]);
    if (n < 1 || n > count) offenders.push(`report: O${n} is not an order`);
    else if (seen.has(n)) offenders.push(`report: O${n} repeated`);
    else if (n < last) offenders.push(`report: O${n} out of order`);
    else if (!/\b(?:VERIFIED|INFERRED|UNKNOWN|BLOCKED)\b/.test(line)) offenders.push(`report: O${n} has no VERIFIED, INFERRED, UNKNOWN or BLOCKED label`);
    else if (!words(line).includes(words(orders[n - 1].text).slice(0, 40).trim())) offenders.push(`report: O${n} does not quote its order ("${orders[n - 1].text.slice(0, 40)}")`);
    seen.add(n);
    last = Math.max(last, n);
  }
  for (let n = 1; n <= count; n++) if (!seen.has(n)) offenders.push(`report: O${n} missing`);
  return offenders;
}

function main(argv) {
  const [command, ...rest] = argv;
  let values;
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        slug: { type: "string" },
        order: { type: "string", multiple: true },
        path: { type: "string", multiple: true },
        reason: { type: "string" },
        report: { type: "string" },
        "git-dir": { type: "string" },
        "work-tree": { type: "string" },
      },
    }));
  } catch (error) {
    throw new UsageError(error.message);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(values.slug ?? "")) throw new UsageError("--slug must be a plain name");
  const dir = resolve(".claude", "mods", "max-build", values.slug);
  const file = join(dir, "scope.json");

  if (command === "init") {
    if (existsSync(file)) throw new UsageError(`${file} exists: the contract is frozen; widen it with amend`);
    if (!values.order?.length) throw new UsageError("init needs at least one --order");
    if (Boolean(values["git-dir"]) !== Boolean(values["work-tree"])) throw new UsageError("pass --git-dir and --work-tree together");
    const config = values["git-dir"] ? { gitDir: resolve(values["git-dir"]), workTree: resolve(values["work-tree"]) } : null;
    const root = top(config);
    const baseline = {};
    for (const path of dirtyPaths(config).sort()) baseline[path] = hash(root, path);
    const state = {
      orders: values.order.map((text, i) => ({ id: `O${i + 1}`, text })),
      paths: values.path ?? [],
      amendments: [],
      baseline,
      git: config,
      head: head(config),
    };
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(`scope frozen: ${state.orders.length} orders, ${state.paths.length} paths, ${Object.keys(baseline).length} pre-existing changes`);
    return 0;
  }

  if (!existsSync(file)) throw new UsageError(`${file} missing: run init first`);
  const state = JSON.parse(readFileSync(file, "utf8"));

  if (command === "amend") {
    if (!values.path?.length) throw new UsageError("amend needs --path");
    if (!values.reason?.trim()) throw new UsageError("amend needs a non-empty --reason");
    for (const path of values.path) state.amendments.push({ path, reason: values.reason.trim() });
    writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
    console.log(`scope amended: ${values.path.join(", ")}`);
    return 0;
  }

  if (command === "check") {
    const root = top(state.git);
    const own = dir + sep;
    const globs = [...state.paths, ...state.amendments.map((a) => a.path)].map(globToRegExp);
    const committed = new Set(committedPaths(state.git, state.head));
    const candidates = new Set([...dirtyPaths(state.git), ...committed, ...Object.keys(state.baseline)]);
    const changed = [...candidates]
      .filter((path) => !join(root, path).startsWith(own))
      .filter((path) => committed.has(path) || !(path in state.baseline) || hash(root, path) !== state.baseline[path])
      .sort();
    const offenders = changed.filter((path) => !globs.some((re) => re.test(path))).map((path) => `out of scope: ${path}`);
    if (values.report) {
      if (!existsSync(values.report)) throw new UsageError(`report ${values.report} missing`);
      offenders.push(...reportOffenders(readFileSync(values.report, "utf8"), state.orders));
    }
    if (offenders.length) {
      console.error(offenders.join("\n"));
      return 1;
    }
    console.log(`scope ok: ${changed.length} files, ${state.orders.length} orders`);
    return 0;
  }

  throw new UsageError("command must be init, amend or check");
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  console.error(`scope: ${error.message}`);
  process.exitCode = 2;
}
