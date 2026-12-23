#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute, join, normalize, sep } from "node:path";
import { runnerConfigPath } from "./config.mjs";

const UNAVAILABLE = 75;
const PREFLIGHT_MS = 12000;
const RUN_LIMIT_SECONDS = 7200;
const MAX_LOAD_PER_CORE = 0.8;
const MIN_AVAILABLE_MB = 2048;
const MAX_INPUT_BYTES = 64 * 1024 * 1024;
const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const UBUNTU = /^Ubuntu(-\d+\.\d+)?$/;
const SECRET_PATH = /(^|\/)((\.env[^/]*|\.git|\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.?secrets?)(\/|$)|(\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)[^/]*|(auth|credentials?|secrets?|tokens?)(\.(json|ya?ml|toml|txt|ini|conf))?|[^/]*\.(pem|key|p12|pfx|jks|keystore|kdbx))$)/i;
const SECRET_TEXT = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{20,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}|\b(AKIA|ASIA)[A-Z0-9]{16}\b|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bAIza[A-Za-z0-9_-]{35}/;
const SSH_OPTIONS = ["-T", "-a", "-x", ...["BatchMode=yes", "StrictHostKeyChecking=yes", "ConnectTimeout=4", "ConnectionAttempts=1", "ServerAliveInterval=15", "ServerAliveCountMax=4", "ClearAllForwardings=yes"].flatMap((o) => ["-o", o])];

class Refusal extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const unavailable = (message) => new Refusal(UNAVAILABLE, `compute unavailable: ${message}`);
const invalid = (message) => new Refusal(2, message);
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

function computeRunner() {
  let runners;
  try {
    runners = JSON.parse(readFileSync(runnerConfigPath(), "utf8")).runners;
  } catch (error) {
    throw unavailable(`cannot read the runner config (${error.message})`);
  }
  const runner = Array.isArray(runners) ? runners.find((r) => r?.computeVia) : undefined;
  if (!runner) throw unavailable("no runner with computeVia is configured");
  for (const key of ["host", "user", "computeVia"]) if (typeof runner[key] !== "string" || !SAFE_NAME.test(runner[key])) throw unavailable(`runner ${key} is not a plain name`);
  if (runner.user === "root") throw unavailable("the runner user must not be root");
  return runner;
}

function openDesktop(runner, command) {
  const inner = ["ssh", ...SSH_OPTIONS, runner.host, quote(command)].join(" ");
  return spawn("ssh", [...SSH_OPTIONS, runner.computeVia, inner], { stdio: ["pipe", "pipe", "inherit"] });
}

function runningDistro(runner, deadline) {
  return new Promise((resolve, reject) => {
    const child = openDesktop(runner, "wsl.exe --list --running --quiet");
    child.stdin.on("error", () => {});
    child.stdin.end();
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    const timer = setTimeout(() => {
      child.kill();
      reject(unavailable("preflight timed out"));
    }, deadline - Date.now());
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(unavailable(error.message));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const names = Buffer.concat(chunks).toString("utf8").replaceAll("\0", "").split(/\r?\n/).map((n) => n.trim());
      const distro = names.find((n) => UBUNTU.test(n));
      if (code !== 0 || !distro) reject(unavailable(code === 0 ? "Ubuntu is not running in WSL" : `the desktop did not answer (exit ${code})`));
      else resolve(distro);
    });
  });
}

const preflightScript = (nonce) => `
[ "$(id -u)" -ne 0 ] || exit 1
exec 9<"$HOME" || exit 1
flock -n 9 || { echo ${nonce} busy; exit 1; }
echo ${nonce} ready "$(hostname)" "$(nproc)" "$(cat /proc/loadavg /proc/meminfo | awk 'NR==1 {l=$1} /^MemAvailable:/ {a=int($2/1024)} /^MemTotal:/ {t=int($2/1024)} END {print l, a, t}')"
`;

function runScript(argv, inputs) {
  const puts = inputs.map((f) => `  put ${quote(f.path)} ${f.data.length} ${f.sha256} ${f.mode}\n`).join("");
  return `
main() {
  work= pid=
  cleanup() {
    [ -z "$pid" ] || kill -KILL -- "-$pid" 2>/dev/null
    [ -z "$work" ] || { chmod -R u+rwX "$work" 2>/dev/null; rm -rf -- "$work"; }
  }
  trap cleanup EXIT
  trap 'exit 143' HUP INT TERM
  put() {
    mkdir -p -- "$(dirname -- "./$1")" && head -c "$2" >"./$1" && echo "$3  ./$1" | sha256sum -c --status && chmod "$4" "./$1" && return
    echo "compute: transfer of $1 failed; the command did not run" >&2
    exit 1
  }
  umask 077
  work=$(mktemp -d "\${TMPDIR:-/tmp}/omo-compute.XXXXXXXX") && mkdir "$work/home" "$work/tmp" "$work/cwd" && cd "$work/cwd" || exit 1
${puts}  setsid env -i PATH="$PATH" HOME="$work/home" TMPDIR="$work/tmp" USER="$(id -un)" LANG=C.UTF-8 timeout -k 10 ${RUN_LIMIT_SECONDS} ${argv.map(quote).join(" ")} </dev/null 9<&- &
  pid=$!
  { read -r _; kill -TERM $$; } <&0 >/dev/null 2>&1 9<&- &
  watch=$!
  wait "$pid"
  code=$?
  kill "$watch" 2>/dev/null
  if [ "$code" -eq ${UNAVAILABLE} ]; then
    echo "compute: the command exited ${UNAVAILABLE}; reported as 1 because it did run" >&2
    code=1
  fi
  exit "$code"
}
main
`;
}

function capacity(fields) {
  const [hostname, ...numbers] = fields;
  const [cores, load1, availMb, totalMb] = numbers.map(Number);
  if (numbers.length !== 4 || !SAFE_NAME.test(hostname) || ![cores, load1, availMb, totalMb].every(Number.isFinite) || !Number.isInteger(cores) || cores < 1 || load1 < 0 || availMb < 0 || totalMb < 1 || availMb > totalMb) throw unavailable("the desktop reported an invalid capacity");
  if (load1 > cores * MAX_LOAD_PER_CORE) throw unavailable(`load ${load1} on ${cores} cores`);
  if (availMb < MIN_AVAILABLE_MB) throw unavailable(`${availMb} MiB free`);
  return { hostname, cores, load1, availMb, totalMb };
}

async function reserve(runner) {
  const deadline = Date.now() + PREFLIGHT_MS;
  const distro = await runningDistro(runner, deadline);
  const nonce = randomUUID();
  const child = openDesktop(runner, `wsl.exe -d ${distro} -u ${runner.user} --cd ~ -- bash --noprofile --norc -s`);
  child.stdin.on("error", () => {});
  const closed = new Promise((resolve) => child.on("close", (code) => resolve(code ?? 1)));
  child.stdin.write(preflightScript(nonce));
  try {
    const metrics = await new Promise((resolve, reject) => {
      let seen = Buffer.alloc(0);
      const timer = setTimeout(() => reject(unavailable("preflight timed out")), deadline - Date.now());
      const settle = (finish, value) => {
        clearTimeout(timer);
        child.stdout.off("data", read);
        child.stdout.pause();
        finish(value);
      };
      const read = (chunk) => {
        seen = Buffer.concat([seen, chunk]);
        const line = seen.toString("utf8").split("\n").slice(0, -1).find((l) => l.startsWith(`${nonce} `));
        if (!line) return;
        const [, state, ...fields] = line.trim().split(/\s+/);
        if (state !== "ready") return settle(reject, unavailable("its one slot is busy"));
        try {
          settle(resolve, capacity(fields));
        } catch (error) {
          settle(reject, error);
        }
      };
      child.stdout.on("data", read);
      child.on("error", (error) => settle(reject, unavailable(error.message)));
      child.on("close", (code) => settle(reject, unavailable(`preflight ended with exit ${code}`)));
    });
    return { child, closed, metrics };
  } catch (error) {
    child.kill();
    throw error;
  }
}

function readInput(path) {
  if (!path || isAbsolute(path) || /[\\\p{Cc}]/u.test(path) || normalize(path) !== path || path.split(sep).includes("..")) throw invalid(`--input ${JSON.stringify(path)} must be a plain relative file path`);
  if (SECRET_PATH.test(path)) throw invalid(`--input ${path} looks like a secret; not sent`);
  const parts = path.split(sep);
  let fd;
  try {
    for (let i = 1; i <= parts.length; i++) if (lstatSync(join(...parts.slice(0, i))).isSymbolicLink()) throw invalid(`--input ${path} goes through a symlink`);
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw invalid(`--input ${path} is not a regular file`);
    if (stat.size > MAX_INPUT_BYTES) throw invalid(`--input ${path} is over 64 MiB`);
    const data = readFileSync(fd);
    if (SECRET_TEXT.test(data.toString("latin1"))) throw invalid(`--input ${path} contains what looks like a credential; not sent`);
    return { path, data, sha256: createHash("sha256").update(data).digest("hex"), mode: stat.mode & 0o100 ? "700" : "600" };
  } catch (error) {
    throw error instanceof Refusal ? error : invalid(`--input ${path}: ${error.message}`);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function parseRun(args) {
  const split = args.indexOf("--");
  const argv = split < 0 ? [] : args.slice(split + 1);
  if (!argv[0]) throw invalid("usage: compute.mjs run [--input <relative-file>]... -- <argv...>");
  const paths = new Set();
  for (let i = 0; i < split; i += 2) {
    if (args[i] !== "--input" || i + 1 >= split) throw invalid(`unexpected ${args[i]}: only --input <relative-file> goes before --`);
    paths.add(args[i + 1]);
  }
  const inputs = [...paths].map(readInput);
  if (inputs.reduce((sum, f) => sum + f.data.length, 0) > MAX_INPUT_BYTES) throw invalid("inputs total over 64 MiB");
  return { argv, inputs };
}

async function probe() {
  const { child, closed, metrics } = await reserve(computeRunner());
  child.stdin.end();
  child.stdout.resume();
  const timer = setTimeout(() => child.kill(), PREFLIGHT_MS);
  await closed;
  clearTimeout(timer);
  console.log(JSON.stringify(metrics));
  return 0;
}

async function run(args) {
  const { argv, inputs } = parseRun(args);
  const { child, closed } = await reserve(computeRunner());
  for (const [signal, code] of [["SIGHUP", 129], ["SIGINT", 130], ["SIGTERM", 143]]) {
    process.once(signal, () => {
      child.kill();
      process.exit(code);
    });
  }
  child.stdout.pipe(process.stdout);
  child.stdin.write(runScript(argv, inputs));
  for (const input of inputs) child.stdin.write(input.data);
  const code = await closed;
  if (code === 255) process.stderr.write("compute: exit 255 can mean a lost connection; the command may have run, so do not replay it\n");
  return code === UNAVAILABLE ? 1 : code;
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "probe" && args.length === 0) process.exitCode = await probe();
  else if (command === "run") process.exitCode = await run(args);
  else throw invalid("usage: compute.mjs probe | compute.mjs run [--input <relative-file>]... -- <argv...>");
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  process.stderr.write(`${error.message}\n`);
  process.exitCode = error.code;
}
