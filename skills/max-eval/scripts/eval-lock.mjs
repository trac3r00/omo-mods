#!/usr/bin/env node
// Freezes an evaluation (cases, labels, grader, runner, configuration) by content, so a tuning run can prove it
// never changed the yardstick it was measured with.
// Usage:
//   eval-lock.mjs freeze --lock FILE PATH...   record every file under each PATH (relative to the current dir)
//   eval-lock.mjs check  --lock FILE           compare the same paths with the record
// Exit 0 unchanged, 1 one changed, missing or added file per stderr line, 2 usage or setup error.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

class UsageError extends Error {}

const SKIP = new Set([".git", "node_modules", "__pycache__", ".DS_Store"]);

function filesUnder(path) {
  if (statSync(path).isFile()) return [path];
  return readdirSync(path).sort().flatMap((name) => (SKIP.has(name) ? [] : filesUnder(join(path, name))));
}

function snapshot(paths, lockFile) {
  const files = {};
  for (const path of paths) {
    const full = resolve(path);
    if (!existsSync(full)) continue;
    for (const file of filesUnder(full)) {
      if (file === lockFile) continue;
      files[relative(process.cwd(), file)] = createHash("sha256").update(readFileSync(file)).digest("hex");
    }
  }
  return files;
}

export function freeze(lock, paths) {
  if (paths.length === 0) throw new UsageError("freeze needs at least one PATH");
  const missing = paths.filter((path) => !existsSync(resolve(path)));
  if (missing.length > 0) throw new UsageError(`no such path: ${missing.join(", ")}`);
  const lockFile = resolve(lock);
  const files = snapshot(paths, lockFile);
  if (Object.keys(files).length === 0) throw new UsageError("the paths hold no files");
  mkdirSync(dirname(lockFile), { recursive: true });
  writeFileSync(lockFile, `${JSON.stringify({ paths, files }, null, 2)}\n`);
  return Object.keys(files).length;
}

export function check(lock) {
  const lockFile = resolve(lock);
  let record;
  try {
    record = JSON.parse(readFileSync(lockFile, "utf8"));
  } catch {
    throw new UsageError(`cannot read lock ${lock}; run freeze first`);
  }
  const now = snapshot(record.paths, lockFile);
  const issues = [];
  for (const [file, hash] of Object.entries(record.files)) {
    if (!(file in now)) issues.push(`missing ${file}`);
    else if (now[file] !== hash) issues.push(`changed ${file}`);
  }
  for (const file of Object.keys(now)) if (!(file in record.files)) issues.push(`added ${file}`);
  return issues;
}

function main(argv) {
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({ args: rest, options: { lock: { type: "string" } }, allowPositionals: true });
  if (!values.lock) throw new UsageError("--lock FILE is required");
  if (command === "freeze") {
    process.stdout.write(`frozen ${freeze(values.lock, positionals)} files in ${values.lock}\n`);
    return 0;
  }
  if (command === "check") {
    const issues = check(values.lock);
    for (const issue of issues) process.stderr.write(`${issue}\n`);
    if (issues.length === 0) process.stdout.write("evaluation unchanged\n");
    return issues.length === 0 ? 0 : 1;
  }
  throw new UsageError("usage: eval-lock.mjs freeze|check --lock FILE [PATH...]");
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
