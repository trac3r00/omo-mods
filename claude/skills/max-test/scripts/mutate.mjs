#!/usr/bin/env node
// Mutation gate: proves a test command can fail. For each mutation, `find` must occur exactly once in `file`; it is
// replaced, the command runs, and a non-zero exit (or a timeout) counts as killed. The file is then restored from the
// original bytes and checked by sha256 before the next mutation. Restore also runs on SIGINT, SIGTERM and exceptions.
//   node mutate.mjs <mutations.json> --cmd "<test command>" [--timeout <seconds>]
// mutations.json: [{ "file": "src/x.ts", "find": "a < b", "replace": "a <= b", "note": "boundary" }]
// Paths resolve from the current directory; the command runs there through sh -c, in its own process group.
// Exit 0: every mutant killed and every file restored. 1: a survivor or a failed restore. 2: usage or input error
// (missing or non-unique find, command failing on unmutated code). 130/143: interrupted, after restoring.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const windows = process.platform === "win32";
/** Git for Windows brings sh but leaves it off Path; `sh` or `bash` found there can be WSL, a separate Linux system. */
const SHELL = process.platform === "win32" ? join(spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout?.trim() || "", "../../../bin/sh.exe") : "sh";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const usage = (message) => {
  process.stderr.write(`mutate: ${message}\nusage: node mutate.mjs <mutations.json> --cmd "<test command>" [--timeout <seconds>]\n`);
  process.exit(2);
};

function parseArgs(argv) {
  const args = { file: undefined, cmd: undefined, timeout: 600 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--cmd") args.cmd = argv[++i];
    else if (argv[i] === "--timeout") args.timeout = Number(argv[++i]);
    else if (!argv[i].startsWith("--") && args.file === undefined) args.file = argv[i];
    else usage(`unknown argument ${argv[i]}`);
  }
  if (!args.file) usage("missing mutations file");
  if (!args.cmd) usage("missing --cmd");
  if (!(args.timeout > 0)) usage("--timeout must be a positive number of seconds");
  return args;
}

function occurrences(haystack, needle) {
  let count = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) count++;
  return count;
}

function loadMutations(path) {
  let list;
  try {
    list = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    usage(`cannot read ${path}: ${error.message}`);
  }
  if (!Array.isArray(list) || list.length === 0) usage(`${path} must be a non-empty JSON array`);
  return list.map((m, index) => {
    const where = `mutation ${index + 1} (${m?.file})`;
    if (typeof m?.file !== "string" || typeof m.find !== "string" || typeof m.replace !== "string") usage(`${where}: file, find and replace must be strings`);
    if (m.find === "" || m.find === m.replace) usage(`${where}: find must be non-empty and differ from replace`);
    let bytes;
    try {
      bytes = readFileSync(resolve(m.file));
    } catch (error) {
      usage(`${where}: ${error.message}`);
    }
    const count = occurrences(bytes, Buffer.from(m.find));
    if (count !== 1) usage(`${where}: find occurs ${count} times, needs exactly 1: ${JSON.stringify(m.find)}`);
    return { file: m.file, find: m.find, replace: m.replace, note: typeof m.note === "string" ? m.note : "" };
  });
}

let child; // the running command, killed with its process group on interrupt
let active; // { path, original } while a file holds a mutant

function runCmd(cmd, timeoutSec) {
  return new Promise((done) => {
    child = spawn(SHELL, ["-c", cmd], { stdio: "inherit", detached: !windows });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, timeoutSec * 1000);
    child.on("error", (error) => {
      clearTimeout(timer);
      child = undefined;
      done({ code: 127, signal: null, timedOut, error });
    });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      child = undefined;
      done({ code, signal, timedOut });
    });
  });
}

function killGroup() {
  if (!child?.pid) return;
  if (windows) {
    spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore" });
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // the group already exited
  }
}

// Writes the original bytes back and proves them by sha256; returns an error message or undefined.
function restore() {
  if (!active) return undefined;
  const { path, original, backup } = active;
  try {
    writeFileSync(path, original);
    if (sha(readFileSync(path)) !== sha(original)) return `RESTORE FAILED ${active.label}: sha256 differs after write; original kept at ${backup}`;
  } catch (error) {
    return `RESTORE FAILED ${active.label}: ${error.code ?? error.message}; original kept at ${backup}`;
  } finally {
    active = undefined;
  }
  return undefined;
}

function onSignal(signal, exitCode) {
  process.on(signal, () => {
    killGroup();
    const failure = restore();
    process.stderr.write(`mutate: interrupted by ${signal}; ${failure ?? "file restored"}\n`);
    process.exit(failure ? 1 : exitCode);
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const mutations = loadMutations(args.file);
  onSignal("SIGINT", 130);
  onSignal("SIGTERM", 143);

  const baseline = await runCmd(args.cmd, args.timeout);
  if (baseline.code !== 0 || baseline.timedOut) usage(`the command fails on the unmutated code (exit ${baseline.code ?? baseline.signal}${baseline.timedOut ? ", timeout" : ""}); fix it before mutating`);

  const backups = mkdtempSync(join(tmpdir(), "max-test-mutate-backup-"));
  const rows = [];
  let restoreFailure;
  for (const [index, m] of mutations.entries()) {
    const path = resolve(m.file);
    const original = readFileSync(path);
    const needle = Buffer.from(m.find);
    if (occurrences(original, needle) !== 1) {
      rows.push({ index, m, result: "SKIPPED (find no longer unique)", exit: "-" });
      restoreFailure ??= `mutation ${index + 1}: ${m.file} changed during the run`;
      break;
    }
    const backup = join(backups, `${index + 1}-${m.file.replace(/[\\/]/g, "_")}`);
    copyFileSync(path, backup);
    const at = original.indexOf(needle);
    active = { path, original, backup, label: m.file };
    writeFileSync(path, Buffer.concat([original.subarray(0, at), Buffer.from(m.replace), original.subarray(at + needle.length)]));
    let run;
    try {
      run = await runCmd(args.cmd, args.timeout);
    } finally {
      restoreFailure = restore();
    }
    const result = run.timedOut ? "killed (timeout)" : run.code === 0 ? "SURVIVED" : "killed";
    rows.push({ index, m, result, exit: run.timedOut ? "timeout" : String(run.code ?? run.signal) });
    if (restoreFailure) break;
  }

  const cell = (text) => String(text).replace(/\|/g, "\\|").replace(/\n/g, " ");
  const lines = ["| # | file | note | result | exit |", "| --- | --- | --- | --- | --- |"];
  for (const r of rows) lines.push(`| ${r.index + 1} | ${cell(r.m.file)} | ${cell(r.m.note || `${r.m.find} -> ${r.m.replace}`)} | ${r.result} | ${r.exit} |`);
  const killed = rows.filter((r) => r.result.startsWith("killed")).length;
  const survived = rows.filter((r) => r.result === "SURVIVED").length;
  lines.push("", `MUTATE killed ${killed}/${mutations.length}, survived ${survived}, restore failures ${restoreFailure ? 1 : 0}`);
  if (restoreFailure) lines.push(restoreFailure);
  else rmSync(backups, { recursive: true, force: true });
  process.stdout.write(`${lines.join("\n")}\n`);
  process.exit(survived || restoreFailure || killed < mutations.length ? 1 : 0);
}

main().catch((error) => {
  killGroup();
  const failure = restore();
  process.stderr.write(`mutate: ${error.stack ?? error}\n${failure ? `${failure}\n` : ""}`);
  process.exit(1);
});
