import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { readJson, writeJsonAtomic } from "../../shared/data.ts";
import { configPath, readRunnerConfig } from "./config.ts";
import { jobDirectory } from "./jobs.ts";
import { listPanes, readSpaces, type HerdrPane, type SpaceRecord, spacesPath } from "./launch.ts";
import { expandSessionPath, probeAll, type RemoteSession, type RunnerStatus, type TodoCount } from "./remote.ts";

/** Work handed off to an omo-runner from this machine (`omo-mods runner run|resume`), as the Agents pane lists it. */
export interface RunnerHandoff {
	runner: string;
	repo: string;
	title: string;
	/** The runner answered the last probe. */
	up: boolean;
	/** An omo process still runs the session on the runner. */
	live: boolean;
	workflow?: string;
	todo?: TodoCount;
	lastAt: number;
	sessionId?: string;
	cwd?: string;
	terminal?: string;
	canResume?: boolean;
	state?: "failed" | "stalled";
	failed?: boolean;
	error?: string;
	logTail?: string;
	lastHeartbeatAt?: number;
}

const HANDOFF_WINDOW_MS = 48 * 3_600_000;
const MAX_HANDOFFS = 6;
const PROBE_EVERY_MS = 30_000;
export const RUNNER_STALE_MS = 3 * 60_000;

/** A process's parent: /proc on Linux runners, else ps. 0 when it is gone. */
export function parentPid(pid: number): number {
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
		return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) || 0;
	} catch {
		return Number(spawnSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8" }).stdout?.trim()) || 0;
	}
}

/**
 * On a runner, the handoff this OmO runs under: the launcher's shell records its pid in
 * ~/.omo/agent/runner-handoffs/<id>.json (see trackedRemoteCommand), and OmO is a descendant of that shell.
 */
export function ownHandoff(dir = join(homedir(), ".omo", "agent", "runner-handoffs"), pid = process.pid, parentOf = parentPid): string | undefined {
	if (!existsSync(dir)) return undefined;
	const byPid = new Map<number, string>();
	for (const name of readdirSync(dir)) {
		if (!name.endsWith(".json")) continue;
		const record = readJson<Record<string, unknown>>(join(dir, name), {});
		if (record.state === "running" && typeof record.pid === "number" && typeof record.id === "string") byPid.set(record.pid, record.id);
	}
	for (let p = pid, hops = 0; byPid.size && p > 1 && hops < 32; p = parentOf(p), hops++) {
		const id = byPid.get(p);
		if (id) return id;
	}
	return undefined;
}

export function statusCachePath(dataDir: string): string {
	return join(dataDir, "runner", "status.json");
}

export function writeStatusCache(dataDir: string, statuses: readonly RunnerStatus[], at = Date.now()): void {
	writeJsonAtomic(statusCachePath(dataDir), { at, statuses });
	// Herdr can read at most 1 MiB. A fleet's status.json includes transcripts and
	// log tails, so publish only the fields for jobs attached to this launcher's panes.
	const jobs = readSpaces(spacesPath(dataDir)).flatMap(({ runner, jobId, remoteDir }) => {
		if (!jobId) return [];
		const host = statuses.find(s => s.runner.name === runner);
		if (!host) return [];
		const session = host.sessions.find(s => s.id === jobId && s.cwd === remoteDir);
		const handoff = host.handoffs?.find(h => h.id === jobId && h.cwd === remoteDir);
		const exitCode = handoff?.exitCode ?? session?.exitCode;
		const state = !host.up ? "offline" : handoff?.state === "ended" ? (exitCode === 0 ? "completed" : "failed")
			: handoff ? (handoff.alive ? "running" : "interrupted") : session?.live ? "running" : "unknown";
		return [{ runner, jobId, state, exitCode, checkedAt: host.checkedAt, title: session?.title.slice(0, 160),
			last: session?.last.slice(0, 320), lastAt: session?.lastAt, todo: session?.todo }];
	});
	if (jobs.length) writeJsonAtomic(join(dataDir, "runner", "panel.json"), jobs);
}

export function readStatusCache(dataDir: string): { at: number; statuses: RunnerStatus[] } | undefined {
	const raw = readJson<{ at?: unknown; statuses?: unknown }>(statusCachePath(dataDir), {});
	return typeof raw.at === "number" && Array.isArray(raw.statuses) ? { at: raw.at, statuses: raw.statuses as RunnerStatus[] } : undefined;
}

/** The newest handoffs of the last two days, each matched to its runner session by id, else by its repository folder. */
export function handoffRows(spaces: readonly SpaceRecord[], statuses: readonly RunnerStatus[], now: number, panes: readonly HerdrPane[] = [], dataDir?: string): RunnerHandoff[] {
	const rows: RunnerHandoff[] = [];
	const seen = new Set<string>();
	for (const space of [...spaces].sort((a, b) => b.openedAt - a.openedAt)) {
		if (now - space.openedAt > HANDOFF_WINDOW_MS || rows.length >= MAX_HANDOFFS) break;
		const status = statuses.find((s) => s.runner.name === space.runner);
		const sessions = status?.sessions ?? [];
		const session: RemoteSession | undefined = space.sessionId
			? sessions.find((s) => s.id === space.sessionId)
			: sessions.filter((s) => s.cwd === expandSessionPath(space.remoteDir, s)).sort((a, b) => b.lastAt - a.lastAt)[0];
		const key = session ? `${space.runner}:${session.id}` : `${space.runner}:${space.remoteDir}`;
		if (seen.has(key)) continue;
		seen.add(key);
		const heartbeat = session?.lastHeartbeatAt ?? status?.checkedAt;
		const receipt = space.jobId && dataDir ? readJson<{ exitCode: number } | undefined>(join(jobDirectory(dataDir, space.jobId), "result", "handoff.json"), undefined) : undefined;
		const handoff = receipt ? { ...receipt, state: "ended", alive: false } : space.handoffId ? status?.handoffs?.find((handoff) => handoff.id === space.handoffId) : undefined;
		const error = status?.error || (status && !status.up ? "Runner host is unreachable" : undefined)
			|| (handoff?.exitCode !== undefined && handoff.exitCode !== 0 ? `Runner exited with code ${handoff.exitCode}` : undefined)
			|| (handoff?.state === "running" && !handoff.alive ? "Runner process disappeared without an exit status" : undefined)
			|| (handoff?.state !== "ended" ? session?.error || (session?.exitCode !== undefined && session.exitCode !== 0 ? `Runner exited with code ${session.exitCode}` : undefined) : undefined);
		// Transcript activity is not a heartbeat: an idle, reachable session is healthy.
		const stalled = !error && status !== undefined && heartbeat !== undefined && now - heartbeat > RUNNER_STALE_MS;
		rows.push({
			runner: space.runner,
			repo: basename(space.remoteDir),
			title: session?.title ?? "",
			up: status?.up ?? false,
			live: handoff ? handoff.state === "running" && handoff.alive : session?.live ?? false,
			...(session?.workflow ? { workflow: session.workflow } : {}),
			...(session?.todo ? { todo: session.todo } : {}),
			lastAt: session?.lastAt ?? space.openedAt,
			...(space.jobId || session?.id || space.sessionId ? { sessionId: space.jobId ?? session?.id ?? space.sessionId } : {}),
			cwd: session?.cwd ?? space.remoteDir,
			canResume: !space.jobId && !!session && !!status?.up && !session.live,
			...(error || stalled ? { state: stalled ? "stalled" : "failed", failed: true, error: error ?? "Runner heartbeat is stale; refresh the log and check the host" } : {}),
			...(heartbeat !== undefined ? { lastHeartbeatAt: heartbeat } : {}),
			...(session?.logTail ? { logTail: session.logTail } : {}),
			...(panes.some((pane) => pane.pane_id === space.paneId) ? { terminal: space.paneId } : {}),
		});
	}
	return rows;
}

/**
 * Keeps the handoff rows current for a pane: the probe runs over ssh in the background, at most every
 * PROBE_EVERY_MS using the shared status cache, and only while there are handoffs.
 * Dashboard mode includes every configured host, even without handoffs, with a 60-second cache.
 */
export class HandoffWatch {
	private refreshing: Promise<void> | undefined;
	private readonly dataDir: string;
	private readonly probe: (names: readonly string[]) => Promise<RunnerStatus[]>;
	private panes: HerdrPane[] = [];
	private readonly dashboard: boolean;
	private readonly paneList: typeof listPanes;

	constructor(dataDir: string, probe?: (names: readonly string[]) => Promise<RunnerStatus[]>, dashboard = false, paneList = listPanes) {
		this.dataDir = dataDir;
		this.dashboard = dashboard;
		this.paneList = paneList;
		this.probe = probe ?? ((names) => probeAll(readRunnerConfig(configPath(dataDir)).runners.filter((runner) => names.includes(runner.name)), undefined, undefined, configPath(dataDir)));
	}

	rows(now: number): RunnerHandoff[] {
		const spaces = readSpaces(spacesPath(this.dataDir)).filter((space) => now - space.openedAt <= HANDOFF_WINDOW_MS);
		if (spaces.length === 0 && !this.dashboard) return [];
		const cache = readStatusCache(this.dataDir);
		if (!this.refreshing && (!cache || now - cache.at >= (this.dashboard ? 60_000 : PROBE_EVERY_MS))) {
			const names = this.dashboard ? readRunnerConfig(configPath(this.dataDir)).runners.map((runner) => runner.name) : [...new Set(spaces.map((space) => space.runner))];
			this.refreshing = this.probe(names)
				.then((statuses) => writeStatusCache(this.dataDir, statuses.map((status) => !status.up || status.error
					? { ...status, sessions: cache?.statuses.find((old) => old.runner.name === status.runner.name)?.sessions ?? status.sessions }
					: status), now))
				.catch((error: unknown) => {
					const config = readRunnerConfig(configPath(this.dataDir));
					writeStatusCache(this.dataDir, config.runners.filter((runner) => names.includes(runner.name)).map((runner) => ({
						runner, up: false, error: error instanceof Error ? error.message : String(error),
						sessions: cache?.statuses.find((status) => status.runner.name === runner.name)?.sessions ?? [], checkedAt: now,
					})), now);
				})
				.then(async () => {
					if (this.dashboard && spaces.length > 0) this.panes = await this.paneList();
				})
				.catch(() => { this.panes = []; })
				.finally(() => {
					this.refreshing = undefined;
				});
		}
		return handoffRows(spaces, cache?.statuses ?? [], now, this.panes, this.dataDir);
	}

	hosts(): Array<{ host: string; reachable: boolean; detail?: string; sessions: number }> {
		const statuses = readStatusCache(this.dataDir)?.statuses ?? [];
		return readRunnerConfig(configPath(this.dataDir)).runners.map((runner) => {
			const status = statuses.find((status) => status.runner.name === runner.name);
			return { host: runner.name, reachable: status?.up ?? false, sessions: status?.sessions.length ?? 0,
				...(!status ? { detail: "Not checked yet" } : status.error ? { detail: status.error } : {}) };
		});
	}

	settled(): Promise<void> {
		return this.refreshing ?? Promise.resolve();
	}
}
