#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { advisories, describe, findings, globToRegExp, ignored, loadProject, proseFindings } from "./slop-core.mjs";

class UsageError extends Error {}

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

function git(config, args) {
  const flags = config ? ["--git-dir", config.gitDir, "--work-tree", config.workTree] : [];
  const r = spawnSync("git", [...flags, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new UsageError(`git ${args[0]} failed: ${(r.stderr || "").trim().split("\n")[0]}`);
  return r.stdout;
}

function addedLines(config, root, base) {
  const hasBase = spawnSync("git", [...(config ? ["--git-dir", config.gitDir, "--work-tree", config.workTree] : []), "rev-parse", "--verify", "-q", base], { encoding: "utf8" }).status === 0;
  if (!hasBase && base !== "HEAD") throw new UsageError(`unknown base ${base}`);
  const files = new Map();
  let path = null;
  let next = 0;
  for (const line of git(config, ["diff", "--no-color", "--no-ext-diff", "--no-renames", "-U0", hasBase ? base : EMPTY_TREE, "--"]).split("\n")) {
    if (line.startsWith("+++ ")) {
      path = line === "+++ /dev/null" ? null : line.slice(6);
      if (path && !files.has(path)) files.set(path, []);
    } else if (line.startsWith("@@")) {
      next = Number(/\+(\d+)/.exec(line)[1]);
    } else if (path && line.startsWith("+")) {
      files.get(path).push({ number: next++, text: line.slice(1) });
    }
  }
  for (const untracked of git(config, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean)) {
    const body = readFileSync(join(root, untracked));
    if (body.includes(0)) continue;
    files.set(untracked, body.toString("utf8").replace(/\n$/, "").split("\n").map((text, i) => ({ number: i + 1, text })));
  }
  return files;
}

function check(values) {
  if ((values["git-dir"] === undefined) !== (values["work-tree"] === undefined)) throw new UsageError("pass --git-dir and --work-tree together");
  const config = values["git-dir"] ? { gitDir: values["git-dir"], workTree: values["work-tree"] } : null;
  const accepted = new Map();
  for (const entry of values.accept ?? []) {
    const m = /^(.+):(\d+)\s+(\S.*)$/.exec(entry);
    if (!m) throw new UsageError(`--accept needs "path:line reason", got: ${entry}`);
    accepted.set(`${m[1]}:${m[2]}`, m[3]);
  }
  const root = git(config, ["rev-parse", "--show-toplevel"]).trim();
  let project;
  try {
    project = loadProject(config ? config.workTree : root);
  } catch (error) {
    throw new UsageError(error.message);
  }
  const globs = (values.path ?? []).map(globToRegExp);
  let added = 0;
  const all = [];
  for (const [path, lines] of addedLines(config, root, values.base ?? "HEAD")) {
    if (ignored(path, project) || (globs.length && !globs.some((g) => g.test(path)))) continue;
    added += lines.length;
    all.push(...findings(path, lines, project));
    for (const note of advisories(path, lines, project)) {
      if (!accepted.has(`${path}:${note.number}`)) console.log(`advisory (nonblocking) ${describe(note)}`);
    }
  }
  const open = [];
  for (const f of all) {
    const reason = accepted.get(`${f.path}:${f.number}`) ?? f.accepted;
    if (reason) console.log(`accepted ${f.path}:${f.number} ${f.kind}: ${reason}`);
    else open.push(f);
  }
  for (const f of open) console.error(describe(f));
  console.log(open.length ? `slop: ${open.length} findings in ${added} added lines` : `slop ok: ${added} added lines, ${all.length - open.length} accepted`);
  return open.length ? 1 : 0;
}

function prose(files) {
  if (!files.length) throw new UsageError("prose needs at least one file");
  let count = 0;
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      throw new UsageError(`cannot read ${file}: ${error.code}`);
    }
    for (const f of proseFindings(text)) {
      count++;
      console.error(`${file}:${f.number} ${f.id}: "${f.match}" -> ${f.fix}`);
    }
  }
  console.log(count ? `slop: ${count} prose findings` : `slop ok: ${files.length} files`);
  return count ? 1 : 0;
}

function main(argv) {
  const [command, ...rest] = argv;
  if (command === "check") {
    const { values } = parseArgs({ args: rest, options: { base: { type: "string" }, path: { type: "string", multiple: true }, accept: { type: "string", multiple: true }, "git-dir": { type: "string" }, "work-tree": { type: "string" } } });
    return check(values);
  }
  if (command === "prose") return prose(parseArgs({ args: rest, allowPositionals: true }).positionals);
  throw new UsageError("usage: slop.mjs check [--base REF] [--path GLOB]... [--accept \"path:line reason\"]... [--git-dir D --work-tree W] | slop.mjs prose FILE...\nproject rules, ignored paths and kinds turned off: .slop.json at the repository root\nexit 0 clean, 1 findings (one per stderr line), 2 usage or setup error");
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError) && error?.code !== "ERR_PARSE_ARGS_UNKNOWN_OPTION") throw error;
  console.error(error.message);
  process.exitCode = 2;
}
