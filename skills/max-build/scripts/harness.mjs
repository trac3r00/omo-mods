#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { addedLines, git, hasRef, tryGit, UsageError } from "./git-diff.mjs";
import { commitGroups, deletedImports, describeDirection, directionFindings, exportedNames, importGraph, isCode, isTest, loadHarness, nearestTests, questionPacket, removedExports, shipVerdict, staleReferences, usersOf } from "./harness-core.mjs";
import { describeMap, existingWork, mapOf, repeatedExports } from "./harness-map.mjs";
import { baseHarness, repository, savedHarness, withBaseRules } from "./harness-repo.mjs";
import { planTests, receiptPath, runTests, stopRunning } from "./harness-tests.mjs";
import { describe, findings, ignored, loadProject, SKIPPED_PATH } from "./slop-core.mjs";

const USAGE = `usage: harness.mjs check [--base REF] [--json] | direction [--base REF] [--committed | --staged | --ref REF... | --heads] | why [--base REF]
       harness.mjs test [--path FILE...] [--rerun] [--timeout SECONDS] [--json] | map FILE... | existing "REQUEST" [--json]   (bare checkout: --git-dir D --work-tree W)
check      direction, slop, tests to run, stale references and the commit or PR verdict
direction  only the .harness.json rules, for a pre-push hook; --committed reads HEAD, --staged the index,
           --ref the named commits and --heads every local branch
why        prints a question packet for a reviewer who knows nothing about the change
test       runs only the tests the change can reach; one that passed on exactly this code is not run again
map        who uses a file, what it uses, what lies beside it and which tests reach it
existing   files that already do part of what the request asks
--project DIR checks the project in DIR instead of the current folder.
Without --base the change is everything since the trunk branch, committed or not.
exit 0 nothing blocks, 1 blocking findings (one per stderr line), 2 usage or setup error`;
const MAX_TEXT = 1_000_000;
const MAX_PACKET = 60_000;
const PRIVATE = /(?:^|\/)(?:\.env(?:\..*)?|auth\.json|credentials[^/]*|[^/]+\.(?:pem|key|p12))$/i;
const list = (text) => text.split("\0").filter(Boolean);
const agentRecord = (path) => path.startsWith(".omo/");

function readTracked(config, root) {
  const files = new Map();
  for (const path of list(git(config, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], root))) {
    if (SKIPPED_PATH.test(path) || agentRecord(path)) continue;
    const full = join(root, path);
    const stat = lstatSync(full, { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isFile() || stat.size > MAX_TEXT) continue;
    const body = readFileSync(full);
    if (!body.includes(0)) files.set(path, body.toString("utf8"));
  }
  return files;
}

function changeOf({ config, root, base }) {
  const named = list(git(config, ["diff", "--name-status", "--no-renames", "-z", base, "--"], root));
  const status = new Map();
  for (let i = 0; i + 1 < named.length; i += 2) status.set(named[i + 1], named[i]);
  for (const path of list(git(config, ["ls-files", "--others", "--exclude-standard", "-z"], root))) status.set(path, "A");
  const paths = [...status.keys()].filter((path) => !agentRecord(path)).sort();
  return { paths, deleted: paths.filter((path) => status.get(path) === "D"), modified: paths.filter((path) => status.get(path) === "M") };
}

function dirtyPaths({ config, root }) {
  const tokens = list(git(config, ["status", "--porcelain=v1", "--no-renames", "-uall", "-z"], root));
  return tokens.map((entry) => entry.slice(3)).filter((path) => !agentRecord(path)).sort();
}

function reviewLines({ config, root, base }) {
  return git(config, ["diff", "--numstat", "--no-renames", base, "HEAD", "--"], root).split("\n").filter(Boolean)
    .map((row) => row.split("\t"))
    .filter(([added, , path]) => added !== "-" && !SKIPPED_PATH.test(path))
    .reduce((sum, [added, removed]) => sum + Number(added) + Number(removed), 0);
}

function direction(repo, harness, saved) {
  return [...addedLines(repo.config, repo.root, repo.base, saved)].flatMap(([path, lines]) => directionFindings(path, lines, harness, "diff"));
}

const ruleNotes = (harness) => [
  ...harness.altered.map((id) => `rule ${id} was removed or changed in this change, so its earlier form still applies here -> the user decides; land the new direction first`),
  ...(harness.note ? [harness.note] : []),
];

const receiptsOf = ({ config, root }) => receiptPath(git(config, ["rev-parse", "--git-common-dir"], root).trim(), config ? process.cwd() : root);
const testable = (path, files, project) => files.has(path) && !ignored(path, project);

function addedExports({ config, root, base }, paths, files) {
  return paths.filter((path) => files.has(path) && isCode(path) && !isTest(path)).flatMap((path) => {
    const before = exportedNames(tryGit(config, ["show", `${base}:${path}`], root) ?? "").names;
    const names = [...exportedNames(files.get(path)).names].filter((name) => !before.has(name));
    return names.length ? [{ path, names }] : [];
  });
}

function inspect(repo, harness) {
  const { config, root, base } = repo;
  const files = readTracked(config, root);
  const change = changeOf(repo);
  const graph = importGraph(files, change.deleted);
  const project = loadProject(root);
  const slop = [...addedLines(config, root, base)].filter(([path]) => !ignored(path, project)).flatMap(([path, lines]) => findings(path, lines, project)).filter((f) => !f.accepted);
  const rules = direction(repo, harness);
  const missing = deletedImports(change.deleted, files);
  const broken = change.modified.flatMap((path) => {
    const after = files.get(path);
    const before = after === undefined || !/\.[cm]?[jt]sx?$/.test(path) ? null : tryGit(config, ["show", `${base}:${path}`], root);
    return before === null ? [] : usersOf(path, removedExports(before, after), files).map((use) => ({ ...use, from: path }));
  });
  const tests = nearestTests(graph, change.paths.filter((path) => testable(path, files, project) || missing.some((f) => f.name === path)));
  const passed = planTests(tests.run, { graph, files, root, receiptFile: receiptsOf(repo) }).filter((test) => test.receipt).map((test) => test.path);
  const kept = new Map([...files].filter(([path]) => !ignored(path, project)));
  const repeated = repeatedExports(addedExports(repo, change.paths, kept), graph, kept);
  const dirty = dirtyPaths(repo);
  const branch = tryGit(config, ["symbolic-ref", "--short", "-q", "HEAD"], root)?.trim() ?? "";
  const count = (range) => Number(tryGit(config, ["rev-list", "--count", range], root) ?? 0);
  const blockers = rules.filter((f) => f.level === "block").length + slop.length + broken.length + missing.length;
  const { units, shared } = commitGroups(dirty, graph);
  const dirtyCode = new Set(dirty);
  const ship = shipVerdict({
    branch, trunk: repo.trunk, operation: repo.operation, dirty,
    ahead: repo.trunkRef ? count(`${repo.trunkRef}..HEAD`) : 0,
    behind: repo.trunkRef ? count(`HEAD..${repo.trunkRef}`) : 0,
    lines: reviewLines(repo), units, blockers, unreached: tests.unreached.filter((path) => dirtyCode.has(path)), maxLines: harness.maxLines,
  });
  return {
    changed: change.paths.length, direction: rules, slop, broken, missing, stale: staleReferences(change.deleted, files), tests: { ...tests, passed }, repeated,
    state: Object.fromEntries(change.paths.map((path) => [path, files.has(path) ? createHash("sha256").update(files.get(path)).digest("hex") : "unread"])),
    analysed: change.paths.filter((path) => isCode(path) && !isTest(path) && !graph.has(path) && files.has(path)),
    units: units.length > 1 ? units : [], shared: units.length > 1 ? shared : [], ship, configured: harness.present, notes: ruleNotes(harness), blockers,
  };
}

function report(result) {
  const out = [];
  const err = [];
  for (const f of result.direction) (f.level === "block" ? err : out).push(`direction ${f.level} ${describeDirection(f)}`);
  for (const f of result.slop) err.push(`slop ${describe(f)}`);
  for (const f of result.broken) err.push(`broken ${f.path}:${f.number} still imports ${f.name}, which ${f.from} no longer exports -> confirm with lsp_find_references, then update or restore it`);
  for (const f of result.missing) err.push(`broken ${f.path}:${f.number} still imports ${f.name}, which this change deletes -> update the import or restore the file`);
  for (const f of result.stale) out.push(`stale ${f.path}:${f.number} still names ${f.name}, deleted in this change -> update or remove the mention`);
  out.push(...result.notes);
  if (!result.configured) out.push("direction: no .harness.json, so nothing was checked against a stated direction");
  for (const f of result.repeated) out.push(`repeated ${f.path} exports ${f.name}, which ${f.others.join(", ")} already does -> extend or replace that one, or rename this if it means something else`);
  const waiting = result.tests.run.filter((path) => !result.tests.passed.includes(path));
  if (waiting.length) out.push(`tests to run: ${waiting.join(" ")}`, "  run them: harness.mjs test");
  if (result.tests.passed.length) out.push(`tests that passed on this code: ${result.tests.passed.join(" ")}`);
  for (const path of result.tests.unreached) out.push(`no test reaches ${path} within 3 imports -> add one, or say how it was checked`);
  if (result.analysed.length) out.push(`tests not mapped for ${result.analysed.join(" ")}: only JS and TS imports are followed`);
  result.units.forEach((paths, i) => out.push(`commit ${i + 1}: ${paths.join(" ")}`));
  if (result.shared.length) out.push(`place with the commit they describe: ${result.shared.join(" ")}`);
  out.push(`ship: ${result.ship.verdict} (${result.ship.reasons.join("; ")})`);
  for (const step of result.ship.first) out.push(`  first: ${step}`);
  return { out, err };
}

function packet(repo, harness) {
  const { config, root, base } = repo;
  const change = changeOf(repo);
  const omitted = [];
  let diff = "";
  const order = (path) => isCode(path) ? (isTest(path) ? 1 : 0) : 2;
  for (const path of [...change.paths].sort((a, b) => order(a) - order(b))) {
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (SKIPPED_PATH.test(path) || PRIVATE.test(path) || (stat && !stat.isFile())) {
      omitted.push(path);
      continue;
    }
    const tracked = tryGit(config, ["ls-files", "--error-unmatch", "--", path], root) !== null || change.deleted.includes(path);
    const part = tracked
      ? git(config, ["diff", "--no-color", "--no-ext-diff", "--no-renames", "-U6", base, "--", path], root)
      : `new file ${path}\n${readFileSync(join(root, path), "utf8")}\n`;
    if (part.includes("\0") || diff.length + part.length > MAX_PACKET) omitted.push(path);
    else diff += part;
  }
  if (!diff) throw new UsageError("no reviewable change");
  return questionPacket({ goals: harness.goals, avoid: harness.avoid, diff, omitted });
}

function load(repo, saved) {
  try {
    return withBaseRules(saved ? savedHarness(repo, saved === "--cached" ? ":" : `${saved}:`) : loadHarness(repo.root), baseHarness(repo));
  } catch (error) {
    throw new UsageError(error.message);
  }
}

function checkDirection(values) {
  const heads = () => {
    const { config, root } = repository(values);
    return git(config, ["for-each-ref", "--format=%(refname)", "refs/heads"], root).split("\n").filter(Boolean);
  };
  const states = values.heads ? heads() : values.ref ?? [values.committed ? "HEAD" : values.staged ? "--cached" : undefined];
  let blocked = 0;
  for (const saved of states) {
    const repo = repository({ ...values, at: saved && saved !== "--cached" ? saved : undefined });
    if (saved && saved !== "--cached" && !hasRef(repo.config, saved, repo.root)) throw new UsageError(`unknown ref ${saved}`);
    if (saved && saved !== "--cached") git(repo.config, ["rev-parse", "--verify", "-q", `${saved}^{commit}`], repo.root);
    const harness = load(repo, saved);
    const found = direction(repo, harness, saved);
    for (const f of found) (f.level === "block" ? console.error : console.log)(`${f.level} ${describeDirection(f)}`);
    for (const note of ruleNotes(harness)) console.log(note);
    const here = found.filter((f) => f.level === "block").length;
    blocked += here;
    console.log(harness.present ? `direction${states.length > 1 ? ` ${saved}` : ""}: ${here} blocking, ${found.length - here} advisory, ${harness.rules.length} rules` : "direction: no .harness.json");
  }
  return blocked ? 1 : 0;
}

async function checkTests(repo, values) {
  const files = readTracked(repo.config, repo.root);
  const project = loadProject(repo.root);
  const change = changeOf(repo);
  const graph = importGraph(files, change.deleted);
  const paths = (values.path ?? change.paths).filter((path) => testable(path, files, project) || change.deleted.includes(path));
  const seconds = values.timeout === undefined ? undefined : Number(values.timeout);
  if (seconds !== undefined && !(seconds > 0)) throw new UsageError("--timeout must be a positive number of seconds");
  const { run, unreached } = nearestTests(graph, paths);
  const receiptFile = receiptsOf(repo);
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => {
    stopRunning();
    process.exit(1);
  });
  const results = await runTests(planTests(run, { graph, files, root: repo.root, receiptFile }), { root: repo.root, receiptFile, edited: new Set(paths), seconds, rerun: values.rerun });
  if (values.json) console.log(JSON.stringify({ results, unreached }));
  else {
    for (const { path, status, ms, output, unsteady } of results) {
      console.log(`${status} ${path}${ms ? ` ${(ms / 1_000).toFixed(1)}s` : ""}${unsteady ? " alone, after failing beside other tests" : ""}`);
      if (output) console.error(`${path}\n${output}\n`);
    }
    for (const path of unreached) console.log(`no test reaches ${path} within 3 imports`);
    const count = (status) => results.filter((result) => result.status === status).length;
    console.log(`tests: ${count("passed")} passed, ${count("reused")} already passed on this code, ${count("failed")} failed, ${count("unfinished")} unfinished, ${count("no-runner")} without a known runner`);
  }
  return results.some(({ status }) => status === "failed" || status === "unfinished") ? 1 : 0;
}

function describeProject(command, repo, harness, words, values) {
  if (!words.length) throw new UsageError(USAGE);
  const project = loadProject(repo.root);
  const files = new Map([...readTracked(repo.config, repo.root)].filter(([path]) => !ignored(path, project)));
  if (command === "map") {
    const graph = importGraph(files);
    const maps = words.map((path) => mapOf(path, graph, files));
    console.log(values.json ? JSON.stringify(maps) : maps.map(describeMap).join("\n"));
  } else {
    const found = existingWork(words.join(" "), files, harness.terms);
    console.log(values.json ? JSON.stringify(found) : found.map(({ path, matched, exports }) => `${path}${exports.length ? ` (${exports.join(", ")})` : ""}: ${matched.join(", ") || "project term"}`).join("\n") || "nothing here matches the request");
  }
  return 0;
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (!["check", "direction", "why", "test", "map", "existing"].includes(command)) throw new UsageError(USAGE);
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: command === "map" || command === "existing", options: { path: { type: "string", multiple: true }, rerun: { type: "boolean" }, timeout: { type: "string" }, base: { type: "string" }, json: { type: "boolean" }, committed: { type: "boolean" }, staged: { type: "boolean" }, ref: { type: "string", multiple: true }, heads: { type: "boolean" }, "git-dir": { type: "string" }, "work-tree": { type: "string" }, project: { type: "string" } } });
  if (values.project) process.chdir(values.project);
  if (command === "direction") return checkDirection(values);
  const repo = repository(values);
  if (command === "test") return checkTests(repo, values);
  const harness = load(repo);
  if (command === "map" || command === "existing") return describeProject(command, repo, harness, positionals, values);
  if (command === "why") {
    console.log(packet(repo, harness));
    return 0;
  }
  const result = inspect(repo, harness);
  if (values.json) console.log(JSON.stringify(result));
  else {
    const { out, err } = report(result);
    if (err.length) console.error(err.join("\n"));
    console.log(out.join("\n"));
  }
  return result.blockers ? 1 : 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError) && !String(error?.code).startsWith("ERR_PARSE_ARGS")) throw error;
  console.error(error.message);
  process.exitCode = 2;
}
