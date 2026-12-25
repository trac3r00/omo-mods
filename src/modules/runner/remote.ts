import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { extensionDataDir, extensionPackageRoot, resolveAgentDir } from "../../shared/paths.ts";
import { quoteRemotePath, shellQuote } from "../../shared/shell.ts";
import { readJson, writeJsonAtomic } from "../../shared/data.ts";
import { configPath, type RunnerEntry, remoteHome, remoteOmo, sshTarget } from "./config.ts";

export interface Exec {
	(argv: string[], options?: { input?: string; timeoutMs?: number; env?: Readonly<Record<string, string>> }): Promise<{ code: number; stdout: string; stderr: string }>;
}

// Callback execFile, not promisify: Bun's promisified execFile has no `.child` to feed stdin through.
export const defaultExec: Exec = (argv, options = {}) => {
	const [file, ...args] = argv;
	if (!file) return Promise.resolve({ code: 1, stdout: "", stderr: "empty command" });
	return new Promise((resolve) => {
		const child = execFile(file, args, { timeout: options.timeoutMs ?? 120_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...options.env } }, (error, stdout, stderr) => {
			if (!error) return resolve({ code: 0, stdout, stderr });
			const code = (error as { code?: unknown }).code;
			resolve({ code: typeof code === "number" ? code : 1, stdout, stderr: stderr || error.message });
		});
		child.stdin?.end(options.input);
	});
};

export function sshArgv(runner: RunnerEntry, remote: string, extra: string[] = []): string[] {
	return ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", ...extra, sshTarget(runner), remote];
}

export async function ssh(runner: RunnerEntry, remote: string, exec: Exec = defaultExec, options: { input?: string; timeoutMs?: number } = {}) {
	return exec(sshArgv(runner, remote), options);
}

export interface RemoteSession {
	id: string;
	/** Session display name when OmO recorded one, else the first user ask. */
	title: string;
	cwd: string;
	/** Skill or workflow the session is running (mass-ulw, ulw-research, ...), when one was invoked. */
	workflow?: string;
	/** Last assistant text, trimmed. */
	last: string;
	/** The session's latest todo list: tasks finished (completed or dropped) of all, and the one in progress. */
	todo?: TodoCount;
	lastAt: number;
	pid?: number;
	file: string;
	live: boolean;
	error?: string;
	exitCode?: number;
	logTail?: string;
	lastHeartbeatAt?: number;
}

export interface TodoCount {
	done: number;
	total: number;
	current?: string;
}

/** The probe's absolute transcript path identifies the remote user's home without assuming /home/<user>. */
export function expandSessionPath(path: string, session: RemoteSession): string {
	const home = /^(.*)\/\.omo\/agent\/sessions\//.exec(session.file)?.[1];
	return home && path.startsWith("~/") ? `${home}/${path.slice(2)}` : path;
}

/** Claude Code on a runner: its version (absent when not installed) and the sessions open there now. */
export interface RemoteClaude {
	version?: string;
	sessions: { id: string; title: string; cwd: string; status?: string; lastAt: number; live: true }[];
}

export interface RunnerStatus {
	runner: RunnerEntry;
	up: boolean;
	error?: string;
	hostname?: string;
	cores?: number;
	load1?: number;
	availMb?: number;
	totalMb?: number;
	omoVersion?: string;
	/** Absent when the status was written by an omo-mods that did not look for Claude Code. */
	claude?: RemoteClaude;
	sessions: RemoteSession[];
	checkedAt: number;
	handoffs?: RemoteHandoff[];
}

export interface RemoteHandoff {
	id: string;
	cwd: string;
	sessionId?: string;
	state: "running" | "ended";
	alive: boolean;
	exitCode?: number;
	updatedAt: number;
}

/**
 * Runs on the runner under bun (which every runner has for omo) and prints one JSON document: host facts
 * plus every omo process with its cwd, and the newest session transcript per cwd with its title, workflow and last reply.
 * Kept as plain JS so the same text runs on Node-less hosts. Load, memory and process cwds come from
 * /proc on Linux; macOS has none, so there they come from os, sysctl and lsof. A standalone omo is also the program
 * of its own services, print runs and scripts, so `isSession` leaves those out.
 */
export const PROBE_SCRIPT = String.raw`
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), cp = require("node:child_process");
const home = os.homedir();
const sessionsRoot = path.join(home, ".omo", "agent", "sessions");
const sh = (c) => { try { return cp.execSync(c, { encoding: "utf8", timeout: 5000 }); } catch { return ""; } };
const mac = process.platform === "darwin";
// /proc/loadavg can include other guests on an LXC host. Sample this runner's busy cores instead.
const cpuUsec = () => {
  try { return Number(/^usage_usec (\d+)$/m.exec(fs.readFileSync("/sys/fs/cgroup/cpu.stat", "utf8"))?.[1]); }
  catch { return NaN; }
};
const busyCores = () => {
  const before = cpuUsec(), start = process.hrtime.bigint();
  if (!Number.isFinite(before)) return NaN;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  const delta = cpuUsec() - before;
  return delta < 0 ? NaN : delta / (Number(process.hrtime.bigint() - start) / 1000);
};
const busy = mac ? NaN : busyCores();
const load1 = Number.isFinite(busy) ? Math.round(busy * 10) / 10 : os.loadavg()[0];
const mem = mac ? "" : fs.readFileSync("/proc/meminfo", "utf8");
const memKb = (k) => Number((mem.match(new RegExp("^" + k + ":\\s+(\\d+)", "m")) || [0, 0])[1]);
const versionOf = (omo) => { try { return cp.execFileSync(omo, ["--version"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }); } catch { return ""; } };
const omoVersion = versionOf(process.env.OMO_MODS_RUNNER_OMO || home + "/.bun/bin/omo").trim().split("\n")[0] || undefined;
const totalMb = mac ? Math.round(os.totalmem() / 1048576) : Math.round(memKb("MemTotal") / 1024);
// macOS keeps almost no page free; kern.memorystatus_level is the percentage of memory it can still hand out.
const availMb = mac ? Math.round((totalMb * Number(sh("sysctl -n kern.memorystatus_level"))) / 100) : Math.round(memKb("MemAvailable") / 1024);
const everyProc = sh(mac ? "ps -eo pid,etime,args" : "ps -eo pid,etimes,args").split("\n").slice(1).map((l) => l.trim());
const isSession = (args) => !/\s(--print|--mode\s+rpc)\b/.test(args) && (/senpi\/dist\/bundle\/cli\.js/.test(args)
  || /^\S*\/binary-runtime\/[^\/\s]+\/omo(?:\s|$)/.test(args) && !/^\S+\s+(?:.*\s)?-p(?:\s|$)|^\S+\s+(?:--internal-|(?:host|daemon|app-server)(?:\s|$)|\S+\.[cm]?[jt]s(?:\s|$)|\/.*\/bin\/omo-mods\.[jt]s(?:\s|$))/.test(args));
const procs = everyProc.filter((l) => isSession(l.replace(/^\d+\s+\S+\s+/, "")));
const cwds = {};
if (mac && procs.length) {
  let owner = "";
  for (const l of sh("/usr/sbin/lsof -a -d cwd -Fpn -p " + procs.map((p) => p.split(" ")[0]).join(",") + " 2>/dev/null || true").split("\n")) {
    if (l[0] === "p") owner = l.slice(1);
    else if (l[0] === "n") cwds[owner] = l.slice(1);
  }
}
const live = [];
for (const line of procs) {
  const [pid, etimes] = line.split(/\s+/);
  let cwd = ""; try { cwd = mac ? cwds[pid] || "" : fs.readlinkSync("/proc/" + pid + "/cwd"); } catch {}
  live.push({ pid: Number(pid), etimes: Number(etimes), cwd });
}
const key = (cwd) => "--" + cwd.replace(/^\//, "").replace(/\//g, "-") + "--";
const parse = (file) => {
  let text; try { text = fs.readFileSync(file, "utf8"); } catch { return undefined; }
  const lines = text.split("\n").filter(Boolean);
  let id = "", cwd = "", title = "", workflow, last = "", lastAt = 0, todo, error, exitCode;
  const log = [];
  const count = (v) => {
    if (!v || typeof v !== "object") return;
    const list = Array.isArray(v.phases) ? v.phases.flatMap((p) => (p && Array.isArray(p.tasks) ? p.tasks : [])) : Array.isArray(v.todos) ? v.todos : undefined;
    if (!list) return;
    const current = list.find((t) => t && t.status === "in_progress");
    todo = { done: list.filter((t) => t && (t.status === "completed" || t.status === "abandoned" || t.status === "cancelled")).length, total: list.length, ...(current && typeof current.content === "string" ? { current: current.content.slice(0, 80) } : {}) };
  };
  for (const raw of lines) {
    let e; try { e = JSON.parse(raw); } catch { continue; }
    if (e.type === "session") { id = e.id; cwd = e.cwd; continue; }
    if (e.type === "session_name" && typeof e.name === "string") title = e.name;
    if (e.type === "custom" && e.customType === "senpi.todo-state") { count(e.data); continue; }
    if (e.type !== "message" || !e.message) continue;
    if (e.message.role === "assistant") {
      error = e.message.errorMessage || (e.message.stopReason === "error" ? "Assistant request failed" : undefined);
      if (typeof e.message.exitCode === "number") exitCode = e.message.exitCode;
      if (error) log.push(String(error));
    }
    if (e.message.role === "toolResult") { if (e.message.toolName === "todo" || e.message.toolName === "todowrite") count(e.message.details); continue; }
    const content = e.message.content;
    const text = typeof content === "string" ? content : Array.isArray(content) ? content.filter((p) => p && p.type === "text").map((p) => p.text).join(" ") : "";
    if (text) { log.push(...text.split("\n").slice(-40)); if (log.length > 40) log.splice(0, log.length - 40); }
    if (e.message.role === "user") {
      const skill = text.match(/invoked the "([^"]+)" skill/);
      if (skill) workflow = skill[1];
      if (!title && text && !/^\[Answer to question|^<omo-senpi-task>|^Continue working toward/.test(text)) title = text.replace(/\s+/g, " ").slice(0, 80);
    } else if (e.message.role === "assistant" && text.trim()) {
      last = text.replace(/\s+/g, " ").trim().slice(0, 160);
      lastAt = typeof e.timestamp === "number" ? e.timestamp : Date.parse(e.timestamp) || lastAt;
    }
  }
  return id ? { id, cwd, title, workflow, last, lastAt: lastAt || fs.statSync(file).mtimeMs, file, todo, error, exitCode, logTail: log.slice(-40).join("\n").slice(-16000) } : undefined;
};
const sessions = [];
const seen = new Set();
for (const p of live) {
  if (!p.cwd) continue;
  const dir = path.join(sessionsRoot, key(p.cwd));
  let files = []; try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(dir, f)); } catch {}
  files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  const s = files.length ? parse(files[0]) : undefined;
  if (s && !seen.has(s.id)) { seen.add(s.id); sessions.push({ ...s, pid: p.pid, live: true }); }
}
let recent = []; try { recent = fs.readdirSync(sessionsRoot).flatMap((d) => { const dir = path.join(sessionsRoot, d); try { return fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(dir, f)); } catch { return []; } }); } catch {}
recent.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
for (const file of recent.slice(0, 12)) { const s = parse(file); if (s && !seen.has(s.id)) { seen.add(s.id); sessions.push({ ...s, live: false }); } }
const handoffs = [];
const handoffDir = path.join(home, ".omo", "agent", "runner-handoffs");
try {
  for (const name of fs.readdirSync(handoffDir).filter((name) => name.endsWith(".json"))) {
    try {
      const value = JSON.parse(fs.readFileSync(path.join(handoffDir, name), "utf8"));
      let alive = false; if (typeof value.pid === "number") { try { process.kill(value.pid, 0); alive = true; } catch {} }
      handoffs.push({ ...value, alive });
      // Print jobs have their own session root and never appear in the interactive process scan.
      const job = path.dirname(path.dirname(value.cwd));
      if (path.basename(job) !== value.id || path.basename(path.dirname(job)) !== ".omo-jobs") continue;
      const dir = path.join(job, "sessions");
      const file = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")).sort().at(-1);
      const session = file && parse(path.join(dir, file));
      sessions.push({ ...(session || { title: path.basename(value.cwd), last: "", file: "", lastAt: value.updatedAt }),
        id: value.id, cwd: value.cwd, live: value.state === "running" && alive, exitCode: value.exitCode });
    } catch {}
  }
} catch {}
const claudeRoot = process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
const claudeBin = [home + "/.local/bin/claude", home + "/.bun/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude", "/usr/bin/claude"].find((f) => fs.existsSync(f));
const claudeTitle = (cwd, id) => {
  const file = path.join(claudeRoot, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"), id + ".jsonl");
  let fd; try { fd = fs.openSync(file, "r"); } catch { return ""; }
  try {
    const size = fs.fstatSync(fd).size, tail = Buffer.alloc(Math.min(size, 262144));
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    const line = tail.toString("utf8").split("\n").filter((l) => l.startsWith('{"type":"ai-title"')).at(-1);
    return line ? String(JSON.parse(line).aiTitle || "") : "";
  } catch { return ""; } finally { fs.closeSync(fd); }
};
const claudeSessions = [];
const unlessGone = (error) => { if (error.code !== "ENOENT") process.stderr.write("claude sessions: " + error.message + "\n"); };
let claudeFiles = []; try { claudeFiles = fs.readdirSync(path.join(claudeRoot, "sessions")).filter((f) => /^\d+\.json$/.test(f)); } catch (error) { unlessGone(error); }
for (const name of claudeFiles) {
  if (!everyProc.some((l) => l.startsWith(name.slice(0, -5) + " ") && /(^|[\/\s])claude(\s|$)|\/claude-code\//.test(l))) continue;
  try {
    const s = JSON.parse(fs.readFileSync(path.join(claudeRoot, "sessions", name), "utf8"));
    claudeSessions.push({ id: s.sessionId, cwd: s.cwd, title: (claudeTitle(s.cwd, s.sessionId) || s.name || "").slice(0, 120), status: s.status, lastAt: s.statusUpdatedAt || s.updatedAt || s.startedAt });
  } catch (error) { unlessGone(error); }
}
const claude = { version: claudeBin && versionOf(claudeBin).trim().split(/\s/)[0] || undefined, sessions: claudeSessions };
process.stdout.write(JSON.stringify({ hostname: os.hostname(), cores: os.cpus().length, load1, availMb, totalMb, omoVersion, claude, sessions, handoffs }));
`;

const inFlight = new WeakMap<Exec, Map<string, Promise<RunnerStatus>>>();
export const PROBE_INTERVAL_MS = 30_000;

/** All panes and CLI status readers share one runner lease and result, independent of owner/tab. */
export function probeRunner(runner: RunnerEntry, exec: Exec = defaultExec, now = Date.now, cacheDir = exec === defaultExec ? join(extensionDataDir(resolveAgentDir()), "runner", "probes") : undefined, configFile = configPath(extensionDataDir(resolveAgentDir()))): Promise<RunnerStatus> {
	const key = JSON.stringify([sshTarget(runner), remoteHome(runner), remoteOmo(runner), ...(runner.computeVia ? [runner.computeVia, configFile] : [])]);
	let pending = inFlight.get(exec);
	if (!pending) {
		pending = new Map();
		inFlight.set(exec, pending);
	}
	const id = `${cacheDir ?? ""}:${key}`;
	const previous = pending.get(id);
	if (previous) return previous.then((status) => ({ ...status, runner }));
	const probe = () => runner.computeVia ? runComputeProbe(runner, exec, now, configFile) : runProbe(runner, exec, now);
	const work = cachedProbe(runner, probe, now, cacheDir, key).finally(() => pending.delete(id));
	pending.set(id, work);
	return work;
}

async function cachedProbe(runner: RunnerEntry, probe: () => Promise<RunnerStatus>, now: () => number, cacheDir: string | undefined, key: string): Promise<RunnerStatus> {
	if (!cacheDir) return probe();
	mkdirSync(cacheDir, { recursive: true });
	const file = join(cacheDir, `${createHash("sha256").update(key).digest("hex")}.json`);
	const lock = `${file}.lock`;
	const cached = readJson<RunnerStatus | undefined>(file, undefined);
	if (cached && now() - cached.checkedAt < PROBE_INTERVAL_MS) return { ...cached, runner };
	// Remote TERM+KILL finishes in 50s, local SSH in 55s. A crashed reader's lease expires
	// after 90s, leaving room for connection setup as well as the remote kill grace.
	const token = randomUUID();
	try {
		writeFileSync(lock, JSON.stringify(token), { flag: "wx", mode: 0o600 });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		if (Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 90_000) rmSync(lock, { force: true });
		return cached ? { ...cached, runner } : { runner, up: false, error: "probe in progress", sessions: [], checkedAt: now() };
	}
	try {
		const latest = readJson<RunnerStatus | undefined>(file, undefined);
		if (latest && now() - latest.checkedAt < PROBE_INTERVAL_MS) return { ...latest, runner };
		const status = await probe();
		writeJsonAtomic(file, status);
		return status;
	} finally {
		if (readJson<string | undefined>(lock, undefined) === token) rmSync(lock);
	}
}

async function runProbe(runner: RunnerEntry, exec: Exec, now: () => number): Promise<RunnerStatus> {
	const home = remoteHome(runner);
	// Runners share one PVE host; under its load the scan of large transcripts takes 10-20s, so a
	// 15s cap reported busy runners as down (ssh exit 124) and failed every handoff on them.
	const remote = `timeout -k 5s 45s env OMO_MODS_RUNNER_OMO=${quoteRemotePath(remoteOmo(runner))} ${home}/.bun/bin/bun -e ${shellQuote(PROBE_SCRIPT)}`;
	const result = await ssh(runner, remote, exec, { timeoutMs: 55_000 });
	if (result.code !== 0) return { runner, up: false, error: firstLine(result.stderr) || `ssh exit ${result.code}`, sessions: [], checkedAt: now() };
	try {
		return { runner, up: true, ...parseProbe(result.stdout), checkedAt: now() };
	} catch (error) {
		return { runner, up: true, error: `probe output unreadable: ${firstLine(String(error))}`, sessions: [], checkedAt: now() };
	}
}

/** A compute-only host is reachable only through compute.mjs; anything short of full capacity facts counts as down. */
async function runComputeProbe(runner: RunnerEntry, exec: Exec, now: () => number, configFile: string): Promise<RunnerStatus> {
	const script = join(extensionPackageRoot(), "skills", "orchestrations", "scripts", "compute.mjs");
	const result = await exec(["node", script, "probe"], { timeoutMs: 55_000, env: { OMO_RUNNER_CONFIG: configFile } });
	const down = (error: string): RunnerStatus => ({ runner, up: false, error, sessions: [], checkedAt: now() });
	if (result.code !== 0) return down(firstLine(result.stderr) || (result.code === 75 ? "compute host unavailable" : `compute probe exit ${result.code}`));
	try {
		const { hostname, cores, load1, availMb, totalMb } = parseProbe(result.stdout);
		if (!hostname || cores === undefined || load1 === undefined || availMb === undefined || totalMb === undefined) return down("compute probe output is incomplete");
		return { runner, up: true, hostname, cores, load1, availMb, totalMb, sessions: [], checkedAt: now() };
	} catch (error) {
		return down(`compute probe output unreadable: ${firstLine(String(error))}`);
	}
}

export function parseProbe(stdout: string): Omit<RunnerStatus, "runner" | "up" | "checkedAt"> {
	const parsed = JSON.parse(stdout.trim().split("\n").at(-1) ?? "{}") as Record<string, unknown>;
	const sessions = Array.isArray(parsed.sessions) ? (parsed.sessions as Record<string, unknown>[]) : [];
	return {
		hostname: str(parsed.hostname),
		cores: num(parsed.cores),
		load1: num(parsed.load1),
		availMb: num(parsed.availMb),
		totalMb: num(parsed.totalMb),
		omoVersion: str(parsed.omoVersion),
		...(typeof parsed.claude === "object" && parsed.claude !== null ? { claude: remoteClaude(parsed.claude as Record<string, unknown>) } : {}),
		...(Array.isArray(parsed.handoffs) ? { handoffs: parsed.handoffs.flatMap((raw): RemoteHandoff[] => {
			if (typeof raw !== "object" || raw === null) return [];
			const handoff = raw as Record<string, unknown>;
			if (typeof handoff.id !== "string" || typeof handoff.cwd !== "string" || (handoff.state !== "running" && handoff.state !== "ended") || num(handoff.updatedAt) === undefined) return [];
			return [{ id: handoff.id, cwd: handoff.cwd, state: handoff.state, alive: handoff.alive === true, updatedAt: Number(handoff.updatedAt),
				...(str(handoff.sessionId) ? { sessionId: str(handoff.sessionId) } : {}),
				...(num(handoff.exitCode) !== undefined ? { exitCode: num(handoff.exitCode) } : {}) }];
		}) } : {}),
		sessions: sessions
			.filter((s) => typeof s.id === "string")
			.map((s) => ({
				id: s.id as string,
				title: str(s.title) ?? "",
				cwd: str(s.cwd) ?? "",
				...(str(s.workflow) ? { workflow: str(s.workflow) } : {}),
				last: str(s.last) ?? "",
				...(todoCount(s.todo) ? { todo: todoCount(s.todo) } : {}),
				lastAt: num(s.lastAt) ?? 0,
				...(num(s.pid) !== undefined ? { pid: num(s.pid) } : {}),
				file: str(s.file) ?? "",
				live: s.live === true,
				...(str(s.error) ? { error: str(s.error) } : {}),
				...(num(s.exitCode) !== undefined ? { exitCode: num(s.exitCode) } : {}),
				...(str(s.logTail) ? { logTail: str(s.logTail)?.split("\n").slice(-40).join("\n").slice(-16000) } : {}),
				...(num(s.lastHeartbeatAt) !== undefined ? { lastHeartbeatAt: num(s.lastHeartbeatAt) } : {}),
			})),
	};
}

function remoteClaude(raw: Record<string, unknown>): RemoteClaude {
	const sessions = Array.isArray(raw.sessions) ? (raw.sessions as Record<string, unknown>[]) : [];
	return {
		...(str(raw.version) ? { version: str(raw.version) } : {}),
		sessions: sessions.flatMap((s) => {
			const id = str(s?.id), cwd = str(s?.cwd);
			if (id === undefined || cwd === undefined) return [];
			return [{ id, cwd, title: str(s.title) ?? "", ...(str(s.status) ? { status: str(s.status) } : {}), lastAt: num(s.lastAt) ?? 0, live: true as const }];
		}),
	};
}

export async function probeAll(runners: readonly RunnerEntry[], exec: Exec = defaultExec, now = Date.now, configFile?: string): Promise<RunnerStatus[]> {
	return Promise.all(runners.map((runner) => probeRunner(runner, exec, now, undefined, configFile)));
}

/** Least busy first: fewest live sessions, then load per core, then free memory. Down runners sort last. */
export function rankRunners(statuses: readonly RunnerStatus[]): RunnerStatus[] {
	const live = (s: RunnerStatus) => s.sessions.filter((x) => x.live).length;
	return [...statuses].sort((a, b) => {
		if (a.up !== b.up) return a.up ? -1 : 1;
		return live(a) - live(b) || (a.load1 ?? 0) / (a.cores ?? 1) - (b.load1 ?? 0) / (b.cores ?? 1) || (b.availMb ?? 0) - (a.availMb ?? 0);
	});
}

/** First meaningful line; skips the source frame (`1 | code`, `   ^`) bun prints before a script's error. */
function firstLine(text: string): string {
	return text.split("\n").map((line) => line.trim()).find((line) => line && !/^\d+ \|/.test(line) && !/^\^+$/.test(line)) ?? "";
}

function todoCount(value: unknown): TodoCount | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const { done, total, current } = value as Record<string, unknown>;
	if (typeof done !== "number" || typeof total !== "number" || total <= 0 || done < 0 || done > total) return undefined;
	return { done, total, ...(typeof current === "string" && current ? { current } : {}) };
}

function str(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function num(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
