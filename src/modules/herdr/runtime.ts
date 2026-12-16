import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.ts";
import { type ClientProbe, classifySample, clientSockets, type FreezeEvent, freezeSummary, keepsWindowOpen, parseNetstat, recoverClient, stuckHelpers } from "./freeze.ts";

const run = promisify(execFile);

export type FreezePolicy = "recover" | "notify" | "off";

export interface HerdrConfig {
	freeze: FreezePolicy;
}

export function herdrDir(dataDir: string): string {
	return join(dataDir, "herdr");
}

export function readHerdrConfig(dataDir: string): HerdrConfig {
	const raw = readJson<unknown>(join(herdrDir(dataDir), "config.json"), {});
	const freeze = isRecord(raw) && (raw.freeze === "notify" || raw.freeze === "off") ? raw.freeze : "recover";
	return { freeze };
}

export function writeHerdrConfig(dataDir: string, config: HerdrConfig): void {
	writeJsonAtomic(join(herdrDir(dataDir), "config.json"), config);
}

export function clientSocketPath(): string {
	const api = process.env.HERDR_SOCKET_PATH;
	return api ? api.replace(/herdr\.sock$/, "herdr-client.sock") : join(homedir(), ".config", "herdr", "herdr-client.sock");
}

export async function probeClients(socketPath = clientSocketPath()): Promise<ClientProbe[]> {
	if (process.platform !== "darwin") return [];
	const { stdout } = await run("netstat", ["-anv", "-f", "unix"], { timeout: 5_000, maxBuffer: 16 * 1024 * 1024 });
	const sockets = clientSockets(parseNetstat(stdout), socketPath);
	if (sockets.length === 0) return [];
	const pids = sockets.map((s) => s.pid as number);
	const { stdout: ps } = await run("ps", ["-o", "pid=,stat=,tty=", "-p", pids.join(",")], { timeout: 5_000 }).catch(() => ({ stdout: "" }));
	const info = new Map<number, { stat: string; tty?: string }>();
	for (const line of ps.split("\n")) {
		const [pid, stat, tty] = line.trim().split(/\s+/);
		if (pid && stat) info.set(Number(pid), { stat, ...(tty && tty !== "??" ? { tty } : {}) });
	}
	const { stdout: all } = await run("ps", ["-A", "-o", "pid=,ppid=,etime=,command="], { timeout: 5_000, maxBuffer: 16 * 1024 * 1024 }).catch(() => ({ stdout: "" }));
	const helpers = stuckHelpers(all, pids);
	return sockets.flatMap((socket) => {
		const proc = info.get(socket.pid as number);
		const waiting = helpers.get(socket.pid as number);
		return proc ? [{ pid: socket.pid as number, stat: proc.stat, ...(proc.tty ? { tty: proc.tty } : {}), recvQ: socket.recvQ, rxBytes: socket.rxBytes, ...(waiting ? { helpers: waiting } : {}) }] : [];
	});
}

export async function sampleProcess(pid: number, seconds = 1): Promise<string> {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-sample-"));
	try {
		const file = join(dir, "sample.txt");
		await run("/usr/bin/sample", [String(pid), String(seconds), "-mayDie", "-file", file], { timeout: (seconds + 10) * 1_000 });
		return readFileSync(file, "utf8");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

export async function terminalOf(pid: number): Promise<string | undefined> {
	const { stdout } = await run("ps", ["-wwE", "-o", "command=", "-p", String(pid)], { timeout: 5_000 }).catch(() => ({ stdout: "" }));
	return /\bTERM_PROGRAM=(\S+)/.exec(stdout)?.[1];
}

function appleScriptString(text: string): string {
	return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function reattachScript(terminal: string | undefined, tty: string): string | undefined {
	const device = appleScriptString(`/dev/${tty.replace(/^\/dev\//, "")}`);
	if (terminal === "Apple_Terminal") {
		return `tell application "Terminal"\nrepeat with w in windows\nrepeat with t in tabs of w\nif tty of t is ${device} then\ndo script "herdr" in t\nreturn "ok"\nend if\nend repeat\nend repeat\nend tell\nreturn "missing"`;
	}
	if (terminal === "iTerm.app") {
		return `tell application "iTerm2"\nrepeat with w in windows\nrepeat with t in tabs of w\nrepeat with s in sessions of t\nif tty of s is ${device} then\ntell s to write text "herdr"\nreturn "ok"\nend if\nend repeat\nend repeat\nend repeat\nend tell\nreturn "missing"`;
	}
	return undefined;
}

export async function reattach(terminal: string | undefined, tty: string): Promise<boolean> {
	const script = reattachScript(terminal, tty);
	if (!script) return false;
	const { stdout } = await run("osascript", ["-e", script], { timeout: 10_000 });
	return stdout.trim() === "ok";
}

export async function desktopNotify(title: string, body: string): Promise<void> {
	if (process.platform !== "darwin") return;
	await run("osascript", ["-e", `display notification ${appleScriptString(body)} with title ${appleScriptString(title)}`], { timeout: 5_000 }).catch(() => undefined);
}

export function saveEvidence(dataDir: string, event: FreezeEvent, action: string, now = Date.now()): string {
	const dir = join(herdrDir(dataDir), "freezes");
	mkdirSync(dir, { recursive: true });
	const path = join(dir, `${new Date(now).toISOString().replace(/[:.]/g, "-")}-pid${event.pid}.txt`);
	const head = [`${freezeSummary(event)}`, `cause: ${event.cause}`, `blocked since: ${new Date(event.since).toISOString()}`, `action: ${action}`, "", "main thread:", ...event.verdict.frames.map((f) => `  ${f}`), "", "sample report:", event.report];
	writeFileSync(path, head.join("\n"));
	return path;
}

export interface HandledFreeze {
	event: FreezeEvent;
	evidence: string;
	freed: boolean;
	ended: boolean;
	reattached: boolean;
}

export async function handleFreeze(dataDir: string, event: FreezeEvent, policy: FreezePolicy, manual = false): Promise<HandledFreeze> {
	if (policy === "off") return { event, evidence: "", freed: false, ended: false, reattached: false };
	const terminal = await terminalOf(event.pid);
	let freed = false;
	let ended = false;
	let reattached = false;
	const kept = policy === "recover" && keepsWindowOpen(event, manual);
	if (policy === "recover" && !kept) {
		({ freed, ended, reattached } = await recoverClient(event, {
			responsive: async (pid) => {
				const verdict = classifySample(await sampleProcess(pid));
				return verdict.mainSamples > 0 && !verdict.blocked;
			},
			kill: (pid, signal) => {
				try {
					process.kill(pid, signal);
				} catch {
					// Already gone.
				}
			},
			alive: clientRunning,
			wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
			reattach: (tty) => reattach(terminal, tty),
		}));
	}
	const action = policy === "notify" ? "notified" : kept ? "notified; left the window open while its terminal catches up" : freed ? "ended the stuck notification helper; the window kept running" : reattached ? "ended the frozen window and re-attached" : ended ? "ended the frozen window" : "could not end the frozen window";
	const evidence = saveEvidence(dataDir, event, action);
	const next = kept ? "Bring that terminal window forward; it resumes once the terminal reads again. If it stays frozen: omo-mods herdr recover" : freed ? "Ended the stuck notification helper; the window is responsive again." : reattached ? "It re-attached in the same tab." : ended ? "Type herdr in that terminal to re-attach." : policy === "notify" ? "Close that window and run herdr to re-attach, or: omo-mods herdr recover" : "Close that window and run herdr again.";
	await desktopNotify("Herdr window froze", `${freezeSummary(event)} ${next}`);
	return { event, evidence, freed, ended, reattached };
}

export interface LeaderLock {
	pid: number;
	beat: number;
}

/** One watchdog per machine: the first live process keeps the lease by heartbeating; a stale lease is taken over. */
export function takeLease(path: string, pid: number, now: number, staleMs = 30_000, isAlive: (pid: number) => boolean = processAlive): boolean {
	const lock = readJson<Partial<LeaderLock>>(path, {});
	if (typeof lock.pid === "number" && lock.pid !== pid && typeof lock.beat === "number" && now - lock.beat < staleMs && isAlive(lock.pid)) return false;
	writeJsonAtomic(path, { pid, beat: now });
	return true;
}

/** Running and not a zombie: an exited process still answers `kill 0` until its parent reaps it. */
export function clientRunning(pid: number): boolean {
	if (!processAlive(pid)) return false;
	try {
		const stat = execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8", timeout: 3_000 }).trim();
		return stat !== "" && !stat.startsWith("Z");
	} catch {
		return false;
	}
}

export function processAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return isRecord(error) && error.code === "EPERM";
	}
}
