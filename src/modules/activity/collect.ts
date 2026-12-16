import { createHash } from "node:crypto";
import { closeSync, type Dirent, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { defaultRunner, inHerdr } from "../../shared/herdr.ts";
import { isRecord, readJson } from "../../shared/data.ts";
import { type SessionLocator, statsFromRecord, type TaskLive, type TaskStats } from "./detail.ts";
import { addWorkflowTasks } from "./workflows.ts";


export type TaskState = "running" | "queued" | "done" | "failed" | "cancelled" | "interrupted" | "stale";

export interface TaskActivity {
	id: string;
	name: string;
	summary: string;
	state: TaskState;
	category?: string;
	agentType?: string;
	model?: string;
	startedAt?: number;
	endedAt?: number;
	updatedAt: number;
	depth: number;
	sessions: string[];
	stats?: TaskStats;
	hostPid?: number;
	childSessionId?: string;
	modelKey?: string;
	live?: TaskLive;
	teamRunId?: string;
	teamName?: string;
	teamMemberName?: string;
	dagRunId?: string;
	dagNodeId?: string;
	dagName?: string;
	output?: string;
}

export interface AgentActivity {
	paneId: string;
	agent: string;
	status: string;
	title: string;
	cwd?: string;
	focused: boolean;
	workspace?: string;
}

export interface ActivitySnapshot {
	at: number;
	tasks: TaskActivity[];
	agents: AgentActivity[];
	herdr: boolean;
	herdrError?: string;
}

const STALE_AFTER_MS = 6 * 3_600_000;
const RECENT_DONE_MS = 2 * 3_600_000;

function ms(value: unknown): number | undefined {
	if (typeof value !== "string") return undefined;
	const parsed = Date.parse(value);
	return Number.isFinite(parsed) ? parsed : undefined;
}

export function taskFromRecord(raw: unknown, fileMtime: number, now: number): TaskActivity | undefined {
	if (!isRecord(raw) || typeof raw.task_id !== "string") return undefined;
	const status = raw.status;
	const updatedAt = ms(raw.updated_at) ?? fileMtime;
	const socket = isRecord(raw.host_session) && typeof raw.host_session.socket === "string" ? raw.host_session.socket : undefined;
	const hostGone = socket !== undefined && !existsSync(socket);
	let state: TaskState;
	if (status === "running" || status === "starting") state = hostGone || now - updatedAt > STALE_AFTER_MS ? "stale" : "running";
	else if (status === "queued" || status === "pending") state = "queued";
	else if (status === "completed" || status === "succeeded") state = "done";
	else if (status === "cancelled" || status === "canceled") state = "cancelled";
	else if (status === "interrupted") state = "interrupted";
	// OmO marks a task whose host vanished `lost`: the same situation this reader calls stale.
	else if (status === "lost") state = "stale";
	else state = "failed";
	const model = isRecord(raw.resolved_model) ? `${raw.resolved_model.display ?? raw.resolved_model.model_id ?? ""}`.trim() : undefined;
	const modelKey = isRecord(raw.resolved_model) && typeof raw.resolved_model.provider === "string" && typeof raw.resolved_model.model_id === "string" ? `${raw.resolved_model.provider}/${raw.resolved_model.model_id}` : undefined;
	const stats = statsFromRecord(raw.run_stats);
	const startedAt = ms(raw.started_at) ?? ms(raw.created_at);
	const endedAt = ms(raw.completed_at) ?? ms(raw.ended_at);
	const owner = isRecord(raw.owner) && raw.owner.kind === "dag" ? raw.owner : undefined;
	return {
		id: raw.task_id,
		name: typeof raw.name === "string" ? raw.name : raw.task_id,
		summary: typeof raw.task_summary === "string" ? raw.task_summary : "",
		state,
		...(typeof raw.category === "string" ? { category: raw.category } : {}),
		...(typeof raw.agent_type === "string" && raw.agent_type ? { agentType: raw.agent_type } : {}),
		...(model ? { model } : {}),
		...(startedAt === undefined ? {} : { startedAt }),
		...(endedAt === undefined ? {} : { endedAt }),
		updatedAt,
		depth: typeof raw.depth === "number" ? raw.depth : 1,
		sessions: [raw.parent_session_id, raw.root_session_id].filter((id): id is string => typeof id === "string"),
		...(stats ? { stats } : {}),
		...(typeof raw.host_pid === "number" ? { hostPid: raw.host_pid } : {}),
		...(typeof raw.child_session_id === "string" ? { childSessionId: raw.child_session_id } : {}),
		...(modelKey ? { modelKey } : {}),
		...(typeof raw.team_run_id === "string" ? { teamRunId: raw.team_run_id } : {}),
		...(typeof raw.team_name === "string" ? { teamName: raw.team_name } : {}),
		...(typeof raw.team_member_name === "string" ? { teamMemberName: raw.team_member_name } : {}),
		...(owner && typeof owner.runId === "string" ? { dagRunId: owner.runId } : {}),
		...(owner && typeof owner.nodeId === "string" ? { dagNodeId: owner.nodeId } : {}),
	};
}

/** The native goal store is independent of Todo and timestamps creation in Unix seconds. */
export function goalScope(sessionDir: string | undefined, sessionId: string): { id: string; startedAt: number } | undefined {
	if (!sessionDir) return undefined;
	const raw = readJson<unknown>(join(sessionDir, "extensions", "goal", `${encodeURIComponent(sessionId)}.json`), undefined);
	const goal = isRecord(raw) && isRecord(raw.goal) ? raw.goal : undefined;
	return goal && typeof goal.id === "string" && typeof goal.createdAt === "number"
		? { id: goal.id, startedAt: goal.createdAt * 1_000 }
		: undefined;
}

export interface LiveSource {
	locator: SessionLocator;
	contextWindow(modelKey: string | undefined): number | undefined;
}

/** Running tasks get what they are doing right now; finished ones keep only their recorded stats. */
export function withLive(tasks: TaskActivity[], source: LiveSource | undefined): TaskActivity[] {
	if (!source) return tasks;
	return tasks.map((task) => {
		if (task.state !== "running" || !task.childSessionId) return task;
		const live = source.locator.live(task.childSessionId, source.contextWindow(task.modelKey));
		return live ? { ...task, live } : task;
	});
}

/** JSON with comments and trailing commas, as OmO's config files allow. */
function parseJsonc(text: string): unknown {
	let out = "";
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (ch === '"') {
			const start = i;
			for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
			out += text.slice(start, i + 1);
		} else if (ch === "/" && text[i + 1] === "/") {
			while (i < text.length && text[i] !== "\n") i++;
			out += "\n";
		} else if (ch === "/" && text[i + 1] === "*") {
			const end = text.indexOf("*/", i + 2);
			i = end < 0 ? text.length : end + 1;
		} else out += ch;
	}
	return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

function configStateDir(path: string): string | undefined {
	try {
		const config = parseJsonc(readFileSync(path, "utf8"));
		const dir = isRecord(config) && isRecord(config.task) ? config.task.state_dir : undefined;
		return typeof dir === "string" && dir ? dir : undefined;
	} catch {
		return undefined;
	}
}

/**
 * `task.state_dir` as OmO reads it: from `~/.omo/omo.jsonc` (or `omo.json`), then from each project's
 * `.omo/omo.jsonc` found walking up from `cwd` to the home folder, the innermost winning. Profiles and
 * per-edition sections of the config are not followed.
 */
function configuredTaskRoot(cwd: string, home: string): string | undefined {
	const configIn = (dir: string): string | undefined => [join(dir, ".omo", "omo.jsonc"), join(dir, ".omo", "omo.json")].find((path) => existsSync(path));
	const projectDirs: string[] = [];
	for (let dir = resolve(cwd); dir !== resolve(home); ) {
		projectDirs.push(dir);
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	let found: string | undefined;
	for (const dir of [home, ...projectDirs.reverse()]) {
		const path = configIn(dir);
		const value = path ? configStateDir(path) : undefined;
		if (value) found = resolve(cwd, value);
	}
	return found;
}

/**
 * The default store of current OmO: `<agentDir>/projects/<projectKey>/senpi-task`, where the key is the
 * sanitized basename of the real cwd plus 12 hex digits of its SHA-256. Read-only: nothing is created.
 */
function nativeTaskRoot(cwd: string, home: string): string {
	const agentDir =
		process.env.OMO_CODING_AGENT_DIR ||
		process.env.SENPI_CODING_AGENT_DIR ||
		process.env.PI_CODING_AGENT_DIR ||
		join(home, ".omo", "agent");
	let canonical = resolve(cwd);
	try {
		canonical = realpathSync(canonical);
	} catch {
		// A missing cwd keeps its resolved path.
	}
	const name = basename(canonical).replace(/[^\p{L}\p{N}._-]/gu, "_");
	const key = `${name}-${createHash("sha256").update(canonical).digest("hex").slice(0, 12)}`;
	return join(agentDir, "projects", key, "senpi-task");
}

/** OmO's own test: a store counts as populated when anything under it is a file (or a dotted directory). */
function hasRecords(dir: string, depth = 0): boolean {
	let entries: Dirent[];
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return false;
	}
	return entries.some((entry) => !entry.isDirectory() || entry.name.includes(".") || (depth < 4 && hasRecords(join(dir, entry.name), depth + 1)));
}

/**
 * Where OmO keeps this project's task records: `task.state_dir` when configured, else a populated
 * `<cwd>/.omo/senpi-task` (OmO keeps using one it finds), else the native per-project store, plus the one
 * global store older engines used. `OMO_TASK_DIR` overrides all.
 */
export function taskDirs(cwd: string = process.cwd()): string[] {
	if (process.env.OMO_TASK_DIR) return [process.env.OMO_TASK_DIR];
	// OmO takes its home folder from HOME (then USERPROFILE), as its config loader does.
	const home = process.env.HOME || process.env.USERPROFILE || homedir();
	const configured = configuredTaskRoot(cwd, home);
	const legacy = join(cwd, ".omo", "senpi-task");
	const roots = configured ? [configured] : hasRecords(legacy) ? [legacy, nativeTaskRoot(cwd, home)] : [nativeTaskRoot(cwd, home), legacy];
	roots.push(join(home, ".omo", "senpi-task"));
	return [...new Set(roots.map((root) => join(root, "tasks")))];
}

const taskRecords = new Map<string, { stamp: string; raw: unknown }>();

export function collectTasks(now: number, dirs: string | readonly string[] = taskDirs()): TaskActivity[] {
	const tasks = new Map<string, TaskActivity>();
	const roots = typeof dirs === "string" ? [dirs] : dirs;
	const seen = new Set<string>();
	for (const dir of roots) {
		if (!existsSync(dir)) {
			addWorkflowTasks(tasks, dir, now);
			continue;
		}
		for (const name of readdirSync(dir)) {
			if (!name.endsWith(".json")) continue;
			const path = join(dir, name);
			seen.add(path);
			try {
				const stat = statSync(path);
				const stamp = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
				let record = taskRecords.get(path);
				if (record?.stamp !== stamp) {
					record = { stamp, raw: JSON.parse(readFileSync(path, "utf8")) };
					taskRecords.set(path, record);
				}
				const task = taskFromRecord(record.raw, stat.mtimeMs, now);
				if (!task || tasks.has(task.id)) continue;
				const finished = task.state === "done" || task.state === "failed" || task.state === "cancelled" || task.state === "interrupted";
				if (finished && now - task.updatedAt > RECENT_DONE_MS) continue;
				tasks.set(task.id, task);
			} catch {
				// A task file mid-write is picked up on the next refresh.
			}
		}
		addWorkflowTasks(tasks, dir, now);
	}
	for (const path of taskRecords.keys()) if (roots.includes(dirname(path)) && !seen.has(path)) taskRecords.delete(path);
	const order: Record<TaskState, number> = { running: 0, queued: 1, failed: 2, interrupted: 3, done: 4, cancelled: 5, stale: 6 };
	return [...tasks.values()].sort((a, b) => order[a.state] - order[b.state] || b.updatedAt - a.updatedAt);
}

const childSessions = new Map<string, string>();

/**
 * The session a subagent runs in, read from the header of its log. OmO 5 names that session in the task
 * record only once the task ends, and names a running task's log file after a different id.
 */
function childSessionOf(task: TaskActivity, dirs: readonly string[]): string | undefined {
	if (task.childSessionId) return task.childSessionId;
	const known = childSessions.get(task.id);
	if (known) return known;
	for (const root of dirs) {
		const dir = join(dirname(root), "children", task.id, "sessions", task.id);
		let log: string | undefined;
		try {
			log = readdirSync(dir).filter((name) => name.endsWith(".jsonl")).sort().at(-1);
		} catch {
			continue;
		}
		if (!log) continue;
		const buffer = Buffer.alloc(512);
		const fd = openSync(join(dir, log), "r");
		let head: string;
		try {
			head = buffer.toString("utf8", 0, readSync(fd, buffer, 0, buffer.length, 0));
		} finally {
			closeSync(fd);
		}
		const id = /^\{"type":"session"[^\n]*?"id":"([^"]+)"/.exec(head)?.[1];
		if (id) {
			childSessions.set(task.id, id);
			return id;
		}
	}
	return undefined;
}

/**
 * The tasks one OmO session started, including subagents started by its subagents: those record the
 * spawning subagent's own session as parent and root, so they are reached through that session.
 */
export function sessionTasks(tasks: readonly TaskActivity[], sessionId: string, dirs: readonly string[], startedAt?: number): TaskActivity[] {
	const owned = new Set([sessionId]);
	const mine = new Set<TaskActivity>();
	for (let grew = true; grew; ) {
		grew = false;
		for (const task of tasks) {
			if (mine.has(task) || !task.sessions.some((id) => owned.has(id))) continue;
			mine.add(task);
			grew = true;
			const child = childSessionOf(task, dirs);
			if (child) owned.add(child);
		}
	}
	return tasks.filter((task) => mine.has(task) && (startedAt === undefined
		|| !["done", "failed", "cancelled", "interrupted"].includes(task.state)
		|| (task.startedAt ?? task.updatedAt) >= startedAt));
}

export async function collectAgents(): Promise<{ agents: AgentActivity[]; error?: string }> {
	if (!inHerdr()) return { agents: [], error: "not running inside Herdr" };
	try {
		const parsed: unknown = JSON.parse(await defaultRunner(["agent", "list"]));
		const list = isRecord(parsed) && isRecord(parsed.result) && Array.isArray(parsed.result.agents) ? parsed.result.agents : [];
		return {
			agents: list.flatMap((a): AgentActivity[] =>
				isRecord(a) && typeof a.pane_id === "string"
					? [
							{
								paneId: a.pane_id,
								agent: typeof a.agent === "string" ? a.agent : "agent",
								status: typeof a.agent_status === "string" ? a.agent_status : "unknown",
								title: typeof a.display_agent === "string" ? a.display_agent : typeof a.title === "string" ? a.title : "",
								...(typeof a.cwd === "string" ? { cwd: a.cwd } : {}),
								focused: a.focused === true,
								...(typeof a.workspace_id === "string" ? { workspace: a.workspace_id } : {}),
							},
						]
					: [],
			),
		};
	} catch (error) {
		return { agents: [], error: error instanceof Error ? error.message.split("\n")[0] : String(error) };
	}
}

export async function collectActivity(now = Date.now(), live?: LiveSource): Promise<ActivitySnapshot> {
	const { agents, error } = await collectAgents();
	return { at: now, tasks: withLive(collectTasks(now), live), agents, herdr: inHerdr(), ...(error ? { herdrError: error } : {}) };
}
