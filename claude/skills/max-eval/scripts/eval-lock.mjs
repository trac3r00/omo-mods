// Run from the evaluator's workspace. Keep the lock outside the optimizer's write scope.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

class LockError extends Error {}

const fromHere = path => relative(process.cwd(), path).split(sep).join("/");

function snapshot(paths, lock, checking) {
  const files = new Map();
  function visit(path) {
    if (path === lock) return;
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat && checking) return;
    if (stat?.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(join(path, name));
    } else if (stat?.isFile()) {
      const key = fromHere(path);
      files.set(key, createHash("sha256").update(readFileSync(path)).digest("hex"));
    } else {
      throw new LockError(`Expected a regular file or directory: ${path}`);
    }
  }
  for (const path of paths) visit(resolve(path));
  return files;
}

export function inspectLock(lockPath) {
  const lock = resolve(lockPath);
  const bytes = readFileSync(lock);
  const record = JSON.parse(bytes.toString("utf8"));
  if (record?.version !== 1 || !Array.isArray(record.paths) || !record.paths.length ||
      !record.paths.every(path => typeof path === "string" && path.length) ||
      !record.files || typeof record.files !== "object" || Array.isArray(record.files) ||
      !Object.keys(record.files).length ||
      !Object.values(record.files).every(hash => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash))) {
    throw new LockError("Invalid evaluation lock");
  }
  const current = snapshot(record.paths, lock, true);
  const issues = [];
  for (const [file, hash] of Object.entries(record.files)) {
    if (!current.has(file)) issues.push(`missing ${file}`);
    else if (current.get(file) !== hash) issues.push(`changed ${file}`);
    current.delete(file);
  }
  for (const file of current.keys()) issues.push(`added ${file}`);
  return { issues, files: record.files, digest: createHash("sha256").update(bytes).digest("hex") };
}

function main([command, ...args]) {
  const { values, positionals } = parseArgs({
    args, options: { lock: { type: "string" } }, allowPositionals: true,
  });
  if (!values.lock) throw new LockError("--lock FILE is required");
  const lock = resolve(values.lock);
  if (command === "freeze" && positionals.length) {
    const paths = positionals.map(path => fromHere(resolve(path)) || ".");
    const files = snapshot(paths, lock, false);
    if (!files.size) throw new LockError("No evaluation files found");
    const record = { version: 1, paths, files: Object.fromEntries(files) };
    mkdirSync(dirname(lock), { recursive: true });
    writeFileSync(lock, JSON.stringify(record, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    console.log(`frozen ${files.size} files`);
    return 0;
  }
  if (command !== "check" || positionals.length) {
    throw new LockError("Usage: eval-lock.mjs freeze --lock FILE PATH... | check --lock FILE");
  }
  const { issues } = inspectLock(lock);
  for (const issue of issues) console.error(issue);
  if (issues.length) return 1;
  console.log("evaluation unchanged");
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
