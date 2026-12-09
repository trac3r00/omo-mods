#!/usr/bin/env node
// Proof gate for max-fast. Zero dependencies, Node >= 22.
//   measure.mjs --cmd "<benchmark>" --runs N [--metric <regex>] [--out file.json]
//   measure.mjs loc --root <dir> --glob <pattern> [--glob ...] [--out file.json]
//   measure.mjs compare before.json after.json --min-gain <x> [--invariant "<cmd>"] [--higher]
// compare prints a JSON verdict and exits 0 only when the gain is >= x, exceeds 3x the larger MAD,
// both sides were measured the same way, and the invariant command exits 0. Usage errors exit 2.
import { spawnSync } from "node:child_process";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const MIN_SAMPLES = 3;
const NOISE_MADS = 3;

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function mad(values) {
  const center = median(values);
  return median(values.map((v) => Math.abs(v - center)));
}

const summary = (samples) => ({ samples, median: median(samples), mad: mad(samples) });

function machine() {
  const cores = cpus();
  return `${process.platform}-${process.arch} ${cores[0]?.model ?? "unknown"} x${cores.length}`;
}

export function run(cmd, runs, metric) {
  const pattern = metric === undefined ? undefined : new RegExp(metric);
  const wall = [];
  const parsed = [];
  for (let i = 0; i < runs; i++) {
    const started = performance.now();
    const res = spawnSync(cmd, { shell: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 });
    wall.push(Math.round((performance.now() - started) * 1000) / 1000);
    if (res.status !== 0) throw new Error(`run ${i + 1} exited ${res.status ?? res.signal}: ${res.stderr.trim().split("\n").slice(-3).join(" | ")}`);
    if (pattern) {
      const match = pattern.exec(res.stdout);
      const value = match ? Number.parseFloat(match[1] ?? match[0]) : Number.NaN;
      if (!Number.isFinite(value)) throw new Error(`run ${i + 1}: --metric ${metric} found no number in stdout`);
      parsed.push(value);
    }
  }
  return { kind: "time", cmd, machine: machine(), ...summary(wall), ...(pattern ? { metric: { pattern: metric, ...summary(parsed) } } : {}) };
}

export function countLines(root, globs) {
  const files = globSync(globs, { cwd: root, exclude: (path) => /(^|[\\/])(node_modules|\.git)$/.test(path) });
  let lines = 0;
  let counted = 0;
  for (const file of new Set(files)) {
    let text;
    try {
      text = readFileSync(join(root, file), "utf8");
    } catch (error) {
      if (error.code === "EISDIR") continue;
      throw error;
    }
    counted++;
    lines += text.split("\n").filter((line) => line.trim()).length;
  }
  return { files: counted, lines };
}

export function loc(root, globs) {
  const { files, lines } = countLines(root, globs);
  return { kind: "loc", root, glob: globs, files, ...summary([lines]) };
}

// Fields that must match before a gain counts: a different command, machine or file set proves nothing.
function mismatches(before, after) {
  if (before.kind !== after.kind) return ["different-kind"];
  const reasons = [];
  if (before.kind === "time") {
    if (before.samples.length < MIN_SAMPLES || after.samples.length < MIN_SAMPLES) reasons.push("too-few-samples");
    if (before.cmd !== after.cmd) reasons.push("different-command");
    if (before.machine !== after.machine) reasons.push("different-machine");
    if (Boolean(before.metric) !== Boolean(after.metric) || before.metric?.pattern !== after.metric?.pattern) reasons.push("different-metric");
  } else if (JSON.stringify(before.glob) !== JSON.stringify(after.glob)) reasons.push("different-glob");
  return reasons;
}

export function compare(before, after, { minGain, invariant, higher = false }) {
  const reasons = mismatches(before, after);
  if (reasons[0] === "different-kind") return { pass: false, reasons };
  const b = before.metric ?? before;
  const a = after.metric ?? after;
  const factor = higher ? a.median / b.median : b.median / a.median;
  const noise = NOISE_MADS * Math.max(b.mad, a.mad);
  if (!(factor >= minGain)) reasons.push("gain-below-min");
  if (!(Math.abs(b.median - a.median) > noise)) reasons.push("within-noise");
  let invariantStatus = "not-run";
  if (invariant !== undefined) {
    const res = spawnSync(invariant, { shell: true, stdio: ["ignore", 2, 2] });
    invariantStatus = res.status === 0 ? "ok" : "failed";
    if (invariantStatus === "failed") reasons.push("invariant-failed");
  }
  return { pass: reasons.length === 0, basis: before.metric ? "metric" : before.kind, before: b.median, after: a.median, factor, minGain, noise, invariant: invariantStatus, reasons };
}

class UsageError extends Error {}

function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { cmd: { type: "string" }, runs: { type: "string" }, metric: { type: "string" }, out: { type: "string" }, root: { type: "string" }, glob: { type: "string", multiple: true }, "min-gain": { type: "string" }, invariant: { type: "string" }, higher: { type: "boolean" } },
    });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const { values: o, positionals: [command, ...files] } = parsed;
  const emit = (result) => {
    const text = `${JSON.stringify(result, null, 2)}\n`;
    if (o.out) writeFileSync(o.out, text);
    else process.stdout.write(text);
  };
  if (command === "compare") {
    const minGain = Number(o["min-gain"]);
    if (files.length !== 2 || !(minGain >= 1)) throw new UsageError("compare needs before.json after.json --min-gain <x >= 1>");
    const [before, after] = files.map((file) => {
      try {
        return JSON.parse(readFileSync(file, "utf8"));
      } catch (error) {
        throw new UsageError(`cannot read ${file}: ${error.message}`);
      }
    });
    const verdict = compare(before, after, { minGain, invariant: o.invariant, higher: o.higher });
    process.stdout.write(`${JSON.stringify(verdict, null, 2)}\n`);
    return verdict.pass ? 0 : 1;
  }
  if (command === "loc") {
    if (!o.root || !o.glob) throw new UsageError("loc needs --root <dir> --glob <pattern>");
    emit(loc(o.root, o.glob));
    return 0;
  }
  const runs = Number(o.runs);
  if (command !== undefined || !o.cmd || !Number.isInteger(runs) || runs < 1) throw new UsageError("run needs --cmd \"<benchmark>\" --runs <N >= 1>");
  emit(run(o.cmd, runs, o.metric));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`measure: ${error.message}\n`);
    process.exitCode = error instanceof UsageError ? 2 : 1;
  }
}
