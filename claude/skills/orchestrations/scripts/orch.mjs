#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, cpus, freemem, loadavg, tmpdir, totalmem } from "node:os";
import { basename, join, resolve } from "node:path";
import { isSelf, runnerConfigPath, sshOptions } from "./config.mjs";
import { runnerArgs, runnerModel, workerArgs } from "./runner-policy.mjs";
import { finish } from "./worker.mjs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { SECRET_PATH, SECRET_TEXT } from "./secret-files.mjs";

// The models allowed to orchestrate. Matched on the model id after its provider prefix and before a
// ":<thinking>" suffix, as a whole word, so "claude-fable-5-1" and "cpa/gpt-6.3-astra:high" pass while
// "fabled-7b" and "astra-proxy/claude-haiku-4" do not.
const BIG = /(?:^|[-_.])(astra|fable|mythos)(?:$|[-_.])/i;
const JOB_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const STATES = ["done", "blocked", "failed"];
// Started from a git hook or alias, GIT_DIR and GIT_WORK_TREE may name another repository than --cwd's.
for (const key of Object.keys(process.env)) if (/^GIT_(?:DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE)$/.test(key)) delete process.env[key];

const fail = (code, message) => {
  process.stderr.write(`${message}\n`);
  process.exit(code);
};

function flags(args) {
  const out = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("--")) out._.push(a);
    else if (["--dry-run", "--wait", "--json", "--apply", "--release"].includes(a)) out[a.slice(2)] = true;
    else if (i + 1 < args.length) out[a.slice(2)] = args[++i];
    else fail(2, `${a} needs a value`);
  }
  return out;
}

const modelId = (model) => String(model ?? "").split("/").pop().split(":")[0].trim();
const isBig = (model) => BIG.test(modelId(model));

function gate(f) {
  const id = modelId(f.model ?? process.env.ANTHROPIC_MODEL);
  if (!id) fail(2, "DENY unknown model: set --model or ANTHROPIC_MODEL");
  if (!isBig(id)) fail(2, `DENY ${id}: orchestrations runs only on Astra, Fable or Mythos; switch model (/model) or do the task without this skill`);
  console.log(`ALLOW ${id}`);
}

function childModel(f) {
  const model = f.model ?? "haiku";
  if (isBig(model)) fail(2, `children run on a smaller model than the orchestrator; ${model} is a big model`);
  if (!/^(?:claude-)?(?:haiku|sonnet)(?:-[0-9]+)*$/.test(model)) fail(2, "use --model haiku or sonnet");
  return model;
}

function herdr(args) {
  const r = spawnSync("herdr-app", args, { encoding: "utf8", timeout: 30000 });
  if (r.error?.code === "ENOENT") fail(3, "Herdr is not available here: launch this job as a local child instead");
  if (r.status !== 0) fail(4, `herdr-app ${args.join(" ")} failed: ${(r.stderr || r.stdout || String(r.error)).trim()}`);
  return r.stdout;
}

// The orchestrator's own pane and space. Herdr's defaults follow what the window shows, which may be
// another project's space, so children are always placed relative to the orchestrator's own terminal.
function ownPlace() {
  const terminal = process.env.HC_TERMINAL_ID;
  if (!terminal) fail(3, "Herdr is not available here (no HC_TERMINAL_ID): launch this job as a local child instead");
  const ls = JSON.parse(herdr(["ls"]));
  for (const space of ls.spaces ?? []) for (const tab of space.tabs ?? []) for (const t of tab.terminals ?? []) if (t.terminal === terminal) return { pane: t.pane, space: space.id, spaceName: space.name };
  fail(3, `terminal ${terminal} is not in this Herdr window: launch this job as a local child instead`);
}

const RUN_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const plain = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/;
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
const sshTarget = (r) => `${r.user ? `${r.user}@` : ""}${r.host ?? r.ip ?? r.name}`;
const self = (r) => [r.name, r.host, r.ip].some(isSelf);

function runnerConfig(f) {
  const path = runnerConfigPath(f.runners);
  if (!existsSync(path)) return { path, runners: [], computeOnly: new Set(), heavy: {} };
  try {
    const c = JSON.parse(readFileSync(path, "utf8"));
    const all = Array.isArray(c.runners) ? c.runners : [];
    const names = new Set();
    for (const r of all) {
      if (!r?.name || names.has(r.name) || r.user === "root" || [r.name, r.host, r.ip, r.user].some(x => x !== undefined && (typeof x !== "string" || !plain.test(x)))) fail(2, "unsafe or duplicate runner");
      names.add(r.name);
    }
    const computeOnly = new Set(all.filter((r) => r.computeVia || r.computeOnly).map((r) => r.name));
    return { path, runners: all.filter((r) => !computeOnly.has(r.name)), computeOnly, heavy: c.heavy ?? {} };
  } catch (error) {
    fail(2, `cannot read ${path}: ${error.message}`);
  }
}

function onMachine(target, argv, { input, timeout = 120, binary = false } = {}) {
  const r = spawnSync("ssh", [...sshOptions, target, argv.map(quote).join(" ")], {
    input, encoding: binary ? "buffer" : "utf8", timeout: (timeout + 30) * 1000, maxBuffer: 1 << 30,
  });
  return { code: r.status ?? 1, out: r.stdout ?? "", err: String(r.stderr || r.error || "").trim() };
}
const must = (r, what) => r.code === 0 ? r.out : fail(4, `${what} failed: ${r.err || `exit ${r.code}`}`);

// A git runner for the repository holding cwd, including a bare repository with a separate work tree.
function repo(cwd) {
  const q = (args) => spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).stdout?.trim() ?? "";
  const gitDir = q(["rev-parse", "--absolute-git-dir"]);
  if (!gitDir) fail(2, `${cwd} is not in a git repository: a runner job ships the repository with git`);
  const bare = q(["rev-parse", "--is-bare-repository"]) === "true";
  const root = bare ? cwd : q(["rev-parse", "--show-toplevel"]);
  const base = bare ? ["--git-dir", gitDir, "--work-tree", root] : ["-C", root];
  const git = (args, opts = {}) => {
    const r = spawnSync("git", [...base, ...args], { encoding: "utf8", maxBuffer: 1 << 30, ...opts });
    if (r.status !== 0) fail(4, `git ${args[0]} failed: ${(r.stderr || r.stdout).trim()}`);
    return r.stdout.trim();
  };
  return { root, git, base };
}

// One commit of the working tree as it is now (tracked and untracked files, minus ignored ones and the
// orchestrator's own state), written to a bundle. The person's index, branches and stash are untouched.
function snapshot(cwd, job, bundle) {
  const { git } = repo(cwd);
  const scratch = mkdtempSync(join(tmpdir(), "orch-index-"));
  const env = { ...process.env, GIT_INDEX_FILE: join(scratch, "index"), GIT_AUTHOR_NAME: "orchestrations", GIT_AUTHOR_EMAIL: "orchestrations@localhost", GIT_COMMITTER_NAME: "orchestrations", GIT_COMMITTER_EMAIL: "orchestrations@localhost" };
  const ref = `refs/orch/${job}-${process.pid}`;
  try {
    git(["read-tree", "HEAD"], { env });
    git(["add", "-A"], { env });
    git(["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", ".claude", ".agents", ".mcp.json"], { env });
    if (bundle) {
      const paths = git(["ls-files", "-z"], { env }).split("\0").filter(Boolean);
      if (paths.some(path => SECRET_PATH.test(path))) throw new Error("snapshot contains a potential secret file");
      const scan = spawnSync("git", [...repo(cwd).base, "grep", "--cached", "-l", "-E", "-e", SECRET_TEXT.source.replaceAll("(?:", "("), "--"], { env, encoding: "utf8" });
      if (scan.status !== 1) throw new Error("snapshot credential check failed; do not send");
    }
    const commit = git(["commit-tree", git(["write-tree"], { env }), "-m", `orchestrations snapshot for ${job}`], { env });
    if (!bundle) return { commit };
    git(["update-ref", ref, commit]);
    git(["bundle", "create", "-q", bundle, ref]);
    return { commit, ref };
  } finally {
    spawnSync("git", [...repo(cwd).base, "update-ref", "-d", ref]);
    rmSync(scratch, { recursive: true, force: true });
  }
}

const SANDBOX = `set -eu
umask 077
job="$1"; shift
cd "$job/work"
mkdir "$job/sandbox-home" "$job/tmp"
code=0
env -i PATH="$PATH" HOME="$job/sandbox-home" TMPDIR="$job/tmp" CLAUDE_CONFIG_DIR="$job/sandbox-home/.claude" ANTHROPIC_API_KEY="$ANTHROPIC_API_KEY" claude "$@" <"$job/brief.md" >"$job/result.json" || code=$?
echo "$code" >"$job/exit"
cat "$job/result.json"
exit "$code"`;

async function launchRunner(f, { dir, brief }) {
  if (f.model !== undefined || (f.category !== undefined && f.category !== "runner")) fail(2, "--where runner uses only --category runner; omit --model and other categories");
  const runId = basename(resolve(f.run));
  if (!RUN_ID.test(runId)) fail(2, "run folder name must be 1-48 of a-z 0-9 -");
  if (!f.to) fail(2, "--to <runner> is required with --where runner");
  const config = runnerConfig(f);
  if (config.computeOnly.has(f.to)) fail(2, `${f.to} is compute-only`);
  const runner = config.runners.find(r => r.name === f.to);
  if (!runner) fail(2, `no runner ${f.to} in ${config.path}; known: ${config.runners.map(r => r.name).join(", ") || "none"}`);
  if (self(runner)) fail(2, "cannot dispatch to self");
  const target = sshTarget(runner);
  const path = join(dir, "launch.json");
  if (existsSync(path) && !JSON.parse(readFileSync(path, "utf8")).released) fail(2, `${f.job} is already running on a runner; prove it stopped before release`);
  if (f["dry-run"]) return console.log(JSON.stringify({ target, argv: ["claude", ...runnerArgs] }));
  if (SECRET_TEXT.test(readFileSync(brief, "utf8"))) fail(2, "brief may contain a secret");
  const metrics = await probeRunner(runner);
  if (!metrics.up || metrics.live || metrics.busy > metrics.cores * 0.8 || metrics.availMb < 2048) fail(4, "runner unavailable or busy; hold this job");
  const preflight = `set -eu
[ "$(id -u)" -ne 0 ] && [ "$(hostname | cut -d. -f1)" != "$1" ] || exit 1
command -v claude >/dev/null
command -v git >/dev/null
[ -n "$ANTHROPIC_API_KEY" ]
printf %s "$HOME"`;
  const home = must(onMachine(target, ["sh", "-c", preflight, "check", hostname().split(".")[0]]), "runner preflight");
  if (!/^\/(?:[\w.-]+\/)*[\w.-]+$/.test(home) || home.split("/").includes("..")) fail(4, "invalid runner home");
  const remote = `${home}/orch/${runId}/${f.job}`;
  const cwd = resolve(f.cwd ?? process.cwd());
  const scratch = mkdtempSync(join(tmpdir(), "orch-bundle-"));
  try {
    const bundle = join(scratch, "src.bundle");
    const { commit, ref } = snapshot(cwd, f.job, bundle);
    const data = readFileSync(bundle);
    const digest = createHash("sha256").update(data).digest("hex");
    const setup = `set -eu
umask 077
mkdir "$HOME/.mods-worker-slot"
mkdir -p "$(dirname "$1")"
mkdir "$1"
cd "$1"
cat >src.bundle
printf '%s  src.bundle\\n' "$3" | sha256sum -c - >/dev/null
git init -q work
git -C work fetch -q ../src.bundle "$2:refs/heads/orch"
git -C work checkout -q orch
rm src.bundle`;
    must(onMachine(target, ["sh", "-c", setup, "setup", remote, ref, digest], { input: data }), "reserve and unpack (check slot before any retry)");
    const record = { where: "runner", target, machine: runner.name, remoteDir: remote, base: commit, model: runnerModel, category: "runner", cwd, startedAt: new Date().toISOString() };
    writeFileSync(path, JSON.stringify(record, null, 2));
    rmSync(join(dir, "report.md"), { force: true });
    must(onMachine(target, ["sh", "-c", 'umask 077; cat > "$1/brief.md"', "brief", remote], { input: readFileSync(brief) }), "send the brief");
    console.log(`LAUNCHED ${f.job} on ${runner.name} as orch-${f.job} on ${runnerModel}`);
    const result = onMachine(target, ["sh", "-c", SANDBOX, "orch", remote, ...runnerArgs], { timeout: 7200 });
    finish(dir, { status: result.code, stdout: result.out, stderr: result.err });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function readLaunch(run, job) {
  const path = join(resolve(run), job, "launch.json");
  if (!existsSync(path)) fail(2, `no launch record at ${path}`);
  return { path, launch: JSON.parse(readFileSync(path, "utf8")) };
}

function collect(f) {
  if (!f.run || !JOB_ID.test(f.job ?? "")) fail(2, "--run and --job are required");
  const { path, launch: l } = readLaunch(f.run, f.job);
  const dir = join(resolve(f.run), f.job);
  const patchPath = join(dir, "changes.patch");
  if (!existsSync(join(dir, "report.md"))) fail(2, "no report yet; hold");
  if (!/^[a-f0-9]{40,64}$/.test(l.base)) fail(2, "invalid base");
  const reviewed = existsSync(patchPath) ? readFileSync(patchPath) : null;
  if (!l.released && l.where === "runner") {
    const runner = runnerConfig(f).runners.find(r => r.name === l.machine);
    if (!runner || self(runner) || sshTarget(runner) !== l.target) fail(2, "runner changed; hold");
    const suffix = `/orch/${basename(resolve(f.run))}/${f.job}`;
    if (!RUN_ID.test(basename(resolve(f.run))) || !l.remoteDir.endsWith(suffix)) fail(4, "unexpected path");
    const script = `set -eu
[ "$1" = "$HOME$3" ] && [ -s "$1/exit" ] || exit 1
cd "$1/work"
git add -A
git diff --cached --binary "$2" >../changes.patch
sha256sum ../changes.patch
cat ../changes.patch`;
    const out = must(onMachine(l.target, ["sh", "-c", script, "collect", l.remoteDir, l.base, suffix], { binary: true }), "read completed changes");
    const bytes = out.subarray(out.indexOf(10) + 1);
    if (createHash("sha256").update(bytes).digest("hex") !== out.subarray(0, 64).toString()) fail(4, "patch checksum mismatch");
    writeFileSync(patchPath, bytes);
  } else if (!l.released) {
    const { git } = repo(l.worktree);
    git(["add", "-A"]);
    git(["diff", "--cached", "--binary", `--output=${patchPath}`, l.base]);
  }
  if (!existsSync(patchPath)) fail(2, `${f.job} was released without a collected patch`);
  const data = readFileSync(patchPath);
  if ((f.apply || f.release) && !reviewed?.equals(data)) fail(5, "collect and review the current patch first");
  const patch = data.toString("utf8");
  const files = [...patch.matchAll(/^diff --git (.+)$/gm)].map(m => m[1].split(" b/")[0].replace(/^a\//, ""));
  if (files.length === 0) console.log(`EMPTY ${f.job}: the job changed no files`);
  else if (!f.release || f.apply) {
    // git apply resolves the patch's paths against the process's directory, even with --work-tree.
    const { base, root } = repo(l.cwd);
    const check = spawnSync("git", [...base, "apply", "--check", patchPath], { cwd: root, encoding: "utf8" });
    if (check.status !== 0) fail(5, `PATCH ${patchPath} (${files.join(", ")}) does not apply to ${l.cwd}: ${check.stderr.trim()}`);
    if (f.apply) {
      const applied = spawnSync("git", [...base, "apply", patchPath], { cwd: root, encoding: "utf8" });
      if (applied.status !== 0) fail(5, `git apply ${patchPath} failed: ${applied.stderr.trim()}`);
      console.log(`APPLIED ${f.job}: ${files.join(", ")}`);
    } else console.log(`PATCH ${patchPath} applies cleanly: ${files.join(", ")}`);
  }
  if (f.release && !l.released) {
    if (l.where !== "runner") fail(2, "retain local worktree for review; remove manually with permission");
    const release = 'set -eu; [ "$1" = "$HOME/orch/$2/$3" ] && [ -s "$1/exit" ] || exit 1; rm -rf -- "$1"; rmdir "$HOME/.mods-worker-slot"; rmdir "${1%/*}" "${1%/*/*}" 2>/dev/null || true';
    must(onMachine(l.target, ["sh", "-c", release, "release", l.remoteDir, basename(resolve(f.run)), f.job]), "release");
    writeFileSync(path, `${JSON.stringify({ ...l, released: new Date().toISOString() }, null, 2)}\n`);
    console.log(`RELEASED ${f.job}: deleted its sandbox on ${l.machine}`);
  }
}

// ---- Placement: this computer while it has room, else the runner with the most room.

function localMetrics() {
  let freePct;
  if (process.platform === "darwin") {
    const m = /free percentage:\s*(\d+)%/.exec(spawnSync("memory_pressure", ["-Q"], { encoding: "utf8", timeout: 10000 }).stdout ?? "");
    if (m) freePct = Number(m[1]);
  } else if (existsSync("/proc/meminfo")) {
    const info = readFileSync("/proc/meminfo", "utf8");
    const kb = (k) => Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(info)?.[1]);
    if (kb("MemTotal")) freePct = Math.round((100 * kb("MemAvailable")) / kb("MemTotal"));
  } else freePct = Math.round((100 * freemem()) / totalmem());
  let working = 0;
  const ls = spawnSync("claude", ["agents", "--json"], { encoding: "utf8", timeout: 20000 });
  try { working = JSON.parse(ls.stdout).filter(t => t.status === "busy" || t.state === "working").length; } catch { /* older CLI */ }
  return { cores: cpus().length, load: loadavg()[0], ...(freePct !== undefined ? { freePct } : {}), working };
}

// Runners are often containers (Proxmox LXC), where /proc/loadavg is the whole host's load. The CPU the runner
// itself uses comes from its cgroup: CPU-microseconds spent over one second = cores busy. Without a cgroup
// counter, fall back to the load average.
const PROBE = `nproc; cut -d' ' -f1 /proc/loadavg; awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo; if [ -d "$HOME/.mods-worker-slot" ]; then echo 1; else pgrep -xc claude || true; fi
u() { awk '/^usage_usec/{print $2}' /sys/fs/cgroup/cpu.stat 2>/dev/null; }
a=$(u); if [ -n "$a" ]; then sleep 1; b=$(u); awk -v a="$a" -v b="$b" 'BEGIN{printf "%.2f\\n", (b-a)/1000000}'; fi`;

function probeRunner(r) {
  return new Promise((done) => {
    const p = spawn("ssh", [...sshOptions, sshTarget(r), PROBE], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.on("error", e => { err = e.message; });
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => p.kill(), 12000);
    p.on("close", (code) => {
      clearTimeout(timer);
      const [cores, load, availMb, live, cpu] = out.trim().split("\n").map(Number);
      if (code !== 0 || ![cores, load, availMb, live].every(n => Number.isFinite(n) && n >= 0) || !cores) done({ name: r.name, up: false, error: err.trim().split("\n").pop() || `exit ${code}` });
      else done({ name: r.name, up: true, cores, busy: Number.isFinite(cpu) ? cpu : load, availMb, live: live || 0 });
    });
  });
}

async function place(f) {
  const config = runnerConfig(f);
  const metrics = f.metrics ? JSON.parse(readFileSync(resolve(f.metrics), "utf8")) : { local: localMetrics(), runners: await Promise.all(config.runners.filter(r => !self(r)).map(probeRunner)) };
  const limit = Number(config.heavy.maxParallelLocal ?? 3);
  metrics.runners = metrics.runners.filter((r) => config.runners.some(x => x.name === r.name && !self(x)));
  const l = metrics.local;
  const busy = [];
  if (l.load / l.cores > 1) busy.push(`load ${l.load.toFixed(1)} on ${l.cores} cores`);
  if (l.freePct !== undefined && l.freePct < 20) busy.push(`${l.freePct}% memory free`);
  if (l.working >= limit) busy.push(`${l.working} Claude sessions working (limit ${limit})`);
  const exclude = new Set(String(f.exclude ?? "").split(",").filter(Boolean));
  const why = (r) => (!r.up ? `down: ${r.error}` : exclude.has(r.name) ? "already has a job this wave" : r.live ? "worker occupied" : r.busy > r.cores * 0.8 ? "CPU over 80% busy" : r.availMb < 2048 ? "under 2048 MiB free" : "");
  const fit = metrics.runners.filter((r) => !why(r)).sort((a, b) => a.live - b.live || a.busy / a.cores - b.busy / b.cores || b.availMb - a.availMb);
  const choice = !metrics.runners.length ? { where: "host", note: "no runners configured" } : busy.length === 0 ? { where: "host" } : fit[0] ? { where: "runner", runner: fit[0].name } : { where: "host", note: metrics.runners.length ? "no runner has room" : "no runners configured" };
  if (f.json) return console.log(JSON.stringify({ ...metrics, busy, choice }));
  console.log(`local: load ${l.load.toFixed(1)} on ${l.cores} cores, ${l.freePct ?? "?"}% memory free, ${l.working} Claude working -> ${busy.length ? `busy (${busy.join(", ")})` : "has room"}`);
  for (const r of metrics.runners) console.log(`runner ${r.name}: ${r.up ? `${r.busy} of ${r.cores} cores busy, ${r.availMb} MiB free, ${r.live} Claude running` : "unreachable"}${why(r) ? ` -> skipped (${why(r)})` : ""}`);
  console.log(choice.where === "runner" ? `PLACE runner ${choice.runner}` : `PLACE host${choice.note ? ` (${choice.note})` : ""}`);
}

export function powershellIn(cwd, child) {
  const quote = (text) => `'${text.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
  const script = `Set-Location -LiteralPath ${quote(cwd)} -ErrorAction Stop; & ${child.map(quote).join(" ")}; exit $LASTEXITCODE`;
  return ["powershell.exe", "-NoLogo", "-NoProfile", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")];
}

function launch(f) {
  if (!f.run) fail(2, "--run is required");
  if (!JOB_ID.test(f.job ?? "")) fail(2, "job id must be 1-32 of a-z 0-9 - and start with a letter or digit");
  f.where ??= "local";
  if (!["local", "pane", "tab", "runner"].includes(f.where)) fail(2, "--where must be local, pane, tab or runner");
  if (f.where !== "runner" && f.category) fail(2, "use --model, not --category");
  const dir = join(resolve(f.run), f.job);
  const brief = join(dir, "brief.md");
  if (!existsSync(brief)) fail(2, `no brief at ${brief}: write it before launching`);
  if (f.where === "runner") return launchRunner(f, { dir, brief });
  const model = childModel(f);
  const name = `orch-${f.job}`;
  const cwd = resolve(f.cwd ?? process.cwd());
  const known = f.where === "tab" ? f.space : f.pane;
  const place = known || f["dry-run"] || f.where === "local" ? { pane: f.pane ?? "<own pane>", space: f.space ?? "<own space>" } : ownPlace();
  const record = join(dir, "launch.json");
  if (existsSync(record) || existsSync(join(dir, "report.md"))) fail(2, "use a fresh job id");
  const child = [process.execPath, fileURLToPath(new URL("./worker.mjs", import.meta.url)), dir, model];
  let worktree = "<new worktree>";
  let base;
  if (!f["dry-run"]) {
    base = snapshot(cwd, f.job).commit;
    worktree = join(mkdtempSync(join(tmpdir(), `${name}-`)), "work");
    repo(cwd).git(["worktree", "add", "--detach", worktree, base]);
  }
  const launch = { where: f.where, model, name, cwd, worktree, base, startedAt: new Date().toISOString() };
  if (f.where === "local") {
    if (f["dry-run"]) return console.log(JSON.stringify({ cwd, worktree, argv: ["claude", ...workerArgs(model)], input: brief }));
    writeFileSync(record, JSON.stringify(launch), { flag: "wx" });
    const result = spawnSync(child[0], child.slice(1), { cwd: worktree, stdio: "inherit" });
    process.exitCode = result.status ?? 1;
    return;
  }
  const argv = process.platform === "win32" ? powershellIn(worktree, child) : ["/bin/sh", "-c", 'cd "$0" && exec "$@"', worktree, ...child];
  let call;
  if (f.where === "tab") {
    call = { argv: ["herdr-app", "do", "tab.new", JSON.stringify({ name, space: place.space, folder: worktree, argv, focus: false })] };
  } else {
    const pane = place.pane;
    // Herdr moves focus to a new split. Hand it back to the pane the person was looking at, which may be in
    // another space, not to the orchestrator's pane.
    const focused = f["dry-run"] ? "<focused pane>" : JSON.parse(herdr(["status"])).focused_pane;
    call = { argv: ["herdr-app", "do", "pane.split", JSON.stringify({ direction: "right", pane, argv })], ...(focused ? { restoreFocus: ["herdr-app", "do", "pane.focus", JSON.stringify({ pane: focused })] } : {}) };
  }
  if (f["dry-run"]) return console.log(JSON.stringify(call));
  writeFileSync(record, JSON.stringify(launch), { flag: "wx" });
  const result = herdr(call.argv.slice(1)).trim();
  if (call.restoreFocus) herdr(call.restoreFocus.slice(1));
  const keep = place.spaceName ? { space: place.space, spaceName: place.spaceName } : {};
  writeFileSync(join(dir, "launch.json"), `${JSON.stringify({ ...launch, ...keep, herdr: result }, null, 2)}\n`);
  console.log(`LAUNCHED ${f.job} in a ${f.where} as ${name} on ${model}`);
}

function readJobs(run) {
  const jobs = readdirSync(run, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(run, e.name, "brief.md"))).map((e) => e.name).sort();
  if (jobs.length === 0) fail(2, `no jobs in ${run}: each job is a folder holding brief.md`);
  return jobs.map((job) => {
    const path = join(run, job, "report.md");
    if (!existsSync(path)) return { job, state: "pending" };
    const text = readFileSync(path, "utf8");
    const m = /^STATUS:\s*(\w+)$/.exec(text.split("\n", 1)[0].trim());
    return { job, text, state: m && STATES.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : "malformed: first line must be STATUS: done|blocked|failed" };
  });
}

// Herdr renames a space after the folders of the terminals in it, so a child started in the orchestrator's
// space renames it. Put back the name each launch recorded. Best effort: no Herdr, no change.
function keepSpaceNames(run) {
  const want = new Map();
  for (const e of readdirSync(run, { withFileTypes: true })) {
    const path = join(run, e.name, "launch.json");
    if (!e.isDirectory() || !existsSync(path)) continue;
    try {
      const l = JSON.parse(readFileSync(path, "utf8"));
      if (l.space && l.spaceName && !want.has(l.space)) want.set(l.space, l.spaceName);
    } catch { continue; }
  }
  if (want.size === 0) return;
  const ls = spawnSync("herdr-app", ["ls"], { encoding: "utf8", timeout: 10000 });
  if (ls.status !== 0) return;
  let spaces;
  try { spaces = JSON.parse(ls.stdout).spaces ?? []; } catch { return; }
  for (const s of spaces) {
    const name = want.get(s.id);
    if (name && s.name !== name) spawnSync("herdr-app", ["do", "space.rename", JSON.stringify({ id: s.id, name })], { timeout: 10000 });
  }
}

async function status(f) {
  if (!f.run) fail(2, "--run is required");
  const run = resolve(f.run);
  if (!existsSync(run)) fail(2, `no run folder at ${run}`);
  keepSpaceNames(run);
  if (!f.wait) {
    const jobs = readJobs(run);
    for (const j of jobs) console.log(`${j.job}\t${j.state}`);
    const open = jobs.filter((j) => j.state === "pending").length;
    console.log(open ? `PENDING ${open}/${jobs.length}` : `ALL_REPORTED ${jobs.length}/${jobs.length}`);
    process.exit(open ? 1 : 0);
  }
  // For Monitor: one line per new or changed report, then a final line. A malformed report counts as
  // reported once it reads the same on two polls (a child may still be writing it), so the orchestrator wakes
  // and sends that job back instead of waiting forever; if the child then fixes it, the new state is reported.
  const deadline = Date.now() + Number(f.timeout ?? 7200) * 1000;
  const said = new Map();
  let lastText = new Map();
  for (;;) {
    const read = readJobs(run);
    const jobs = read.map((j) => (j.state.startsWith("malformed") && lastText.get(j.job) !== j.text ? { ...j, state: "pending" } : j));
    lastText = new Map(read.map((j) => [j.job, j.text]));
    for (const j of jobs) if (j.state !== "pending" && said.get(j.job) !== j.state) { said.set(j.job, j.state); console.log(`REPORTED ${j.job} ${j.state}`); }
    const open = jobs.filter((j) => j.state === "pending");
    if (open.length === 0) return console.log(`ALL_REPORTED ${jobs.length}/${jobs.length}`);
    if (Date.now() >= deadline) { console.log(`TIMEOUT pending: ${open.map((j) => j.job).join(", ")}`); process.exit(124); }
    await new Promise((r) => setTimeout(r, 2000));
    keepSpaceNames(run);
  }
}

const [command, ...rest] = process.argv.slice(2);
const f = flags(rest);
if (command === "gate") gate(f);
else if (command === "place") await place(f);
else if (command === "launch") await launch(f);
else if (command === "status") await status(f);
else if (command === "collect") collect(f);
else fail(2, "usage: orch.mjs gate|place|launch|status|collect (see the header of this file)");
