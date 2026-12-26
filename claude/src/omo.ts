/** Read-only access to OMO's session store. Nothing in this file writes. */
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isRecord, type Json, parseJson, text } from "./json.ts";

export interface Entry {
	type: string;
	id: string;
	parentId: string | null;
	timestamp: string;
	[key: string]: unknown;
}

export interface OmoSession {
	path: string;
	id: string;
	cwd: string;
	parentSession: string | undefined;
	/** Every entry in file order, header excluded. */
	entries: Entry[];
	/** The active branch, root first: what OMO itself would continue from. */
	branch: Entry[];
	unreadableLines: number;
	/** Size of the file as it was read. */
	bytes: number;
}

export interface SessionInfo {
	path: string;
	id: string;
	cwd: string;
	name: string | undefined;
	firstPrompt: string | undefined;
	lastActivityMs: number;
	bytes: number;
}

export interface Todo {
	content: string;
	status: string;
	phase: string;
}

export interface Goal {
	objective: string;
	status: string;
}

export interface Child {
	taskId: string;
	path: string;
	agentType: string;
	description: string;
}

export function omoHome(env = process.env): string {
	return env.OMO_HOME || join(homedir(), ".omo");
}

export function omoAgentDir(env = process.env): string {
	return env.OMO_CODING_AGENT_DIR || env.SENPI_CODING_AGENT_DIR || join(omoHome(env), "agent");
}

export function sessionsRoot(env = process.env): string {
	return env.OMO_CODING_AGENT_SESSION_DIR || join(omoAgentDir(env), "sessions");
}

/** The folder a path really is, or the path itself once it no longer exists. */
export function canonical(path: string): string {
	const absolute = resolve(path);
	return existsSync(absolute) ? realpathSync(absolute) : absolute;
}

function toEntry(value: Json): Entry | undefined {
	if (typeof value.type !== "string" || typeof value.id !== "string") return undefined;
	const parentId = typeof value.parentId === "string" ? value.parentId : null;
	return { ...value, type: value.type, id: value.id, parentId, timestamp: text(value.timestamp) ?? "" };
}

/** OMO continues from the last entry in the file and follows parent links to the root. */
function activeBranch(entries: Entry[]): Entry[] {
	const byId = new Map(entries.map((entry) => [entry.id, entry]));
	const branch: Entry[] = [];
	const seen = new Set<string>();
	let current = entries.at(-1);
	while (current && !seen.has(current.id)) {
		seen.add(current.id);
		branch.push(current);
		current = current.parentId ? byId.get(current.parentId) : undefined;
	}
	return branch.reverse();
}

export function readSession(path: string): OmoSession {
	const content = readFileSync(path);
	const lines = content.toString("utf8").split("\n");
	let header: Json | undefined;
	let unreadableLines = 0;
	const entries: Entry[] = [];
	for (const line of lines) {
		if (!line.trim()) continue;
		const value = parseJson(line);
		if (!value) {
			unreadableLines++;
			continue;
		}
		if (value.type === "session") {
			header ??= value;
			continue;
		}
		const entry = toEntry(value);
		if (entry) entries.push(entry);
		else unreadableLines++;
	}
	const id = text(header?.id);
	const cwd = text(header?.cwd);
	if (!id || !cwd) throw new Error(`${path} is not an OMO session: it has no session header with an id and a folder`);
	return { path, id, cwd, parentSession: text(header?.parentSession), entries, branch: activeBranch(entries), unreadableLines, bytes: content.length };
}

function readSlice(path: string, start: number, length: number): string {
	const fd = openSync(path, "r");
	try {
		const buffer = Buffer.alloc(length);
		return buffer.subarray(0, readSync(fd, buffer, 0, length, start)).toString("utf8");
	} finally {
		closeSync(fd);
	}
}

export function messageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.flatMap((block) => (isRecord(block) && block.type === "text" && typeof block.text === "string" ? [block.text] : [])).join("\n");
}

/** The request itself, without the skill text OMO puts in front of it. */
export function promptTitle(prompt: string): string {
	const request = /<user-request>([\s\S]*?)(?:<\/user-request>|$)/.exec(prompt)?.[1] ?? prompt;
	const line = request.split("\n").find((candidate) => candidate.trim() && !candidate.trim().startsWith("<"));
	return (line ?? "untitled").trim().slice(0, 80);
}

/** The end of the file, reaching back far enough to hold at least one whole message. */
function readTail(path: string, from: number, size: number): string[] {
	for (let length = TAIL_BYTES; ; length *= 4) {
		const start = Math.max(from, size - length);
		const lines = readSlice(path, start, size - start).split("\n");
		if (start === from || lines.some((line) => parseJson(line)?.type === "message")) return lines;
	}
}

const HEADER_BYTES = 16 * 1024;
const HEAD_BYTES = 512 * 1024;
const TAIL_BYTES = 256 * 1024;

/** Title, folder and last activity from the two ends of the file, so listing stays fast on 100 MB sessions. */
export function readInfo(path: string): SessionInfo | undefined {
	if (!existsSync(path)) return undefined;
	const stat = statSync(path);
	const start = readSlice(path, 0, Math.min(HEAD_BYTES, stat.size));
	const wholeLines = stat.size > HEAD_BYTES ? start.lastIndexOf("\n") + 1 : start.length;
	const head = start.slice(0, wholeLines || start.length).split("\n");
	const header = parseJson(head[0] ?? "");
	const id = text(header?.id);
	const cwd = text(header?.cwd);
	if (header?.type !== "session" || !id || !cwd) return undefined;
	const tail = stat.size > HEAD_BYTES ? readTail(path, wholeLines ? Buffer.byteLength(start.slice(0, wholeLines)) : 0, stat.size) : [];
	let name: string | undefined;
	let firstPrompt: string | undefined;
	let last = Date.parse(text(header.timestamp) ?? "") || stat.mtimeMs;
	let hasMessage = false;
	for (const line of [...head.slice(1), ...tail]) {
		const entry = parseJson(line);
		if (!entry) continue;
		if (entry.type === "session_info") name = text(entry.name) || name;
		if (entry.type !== "message" || !isRecord(entry.message)) continue;
		hasMessage = true;
		last = Math.max(last, Date.parse(text(entry.timestamp) ?? "") || 0);
		if (entry.message.role === "user") firstPrompt ??= messageText(entry.message.content).trim() || undefined;
	}
	const readWholeFile = stat.size <= HEAD_BYTES;
	if (readWholeFile && !hasMessage) return undefined;
	return { path, id, cwd, name, firstPrompt, lastActivityMs: last, bytes: stat.size };
}

function sessionFiles(root: string): string[] {
	if (!existsSync(root)) return [];
	return readdirSync(root, { withFileTypes: true })
		.filter((dir) => dir.isDirectory())
		.flatMap((dir) => readdirSync(join(root, dir.name)).filter((file) => file.endsWith(".jsonl")).map((file) => join(root, dir.name, file)));
}

/** Read from the header, because OMO gives `/a-b` and `/a/b` the same folder. */
function startedIn(path: string, cwd: string): boolean {
	const recorded = text(parseJson(readSlice(path, 0, HEADER_BYTES).split("\n")[0] ?? "")?.cwd);
	return recorded !== undefined && canonical(recorded) === cwd;
}

/** Newest first. `cwd` keeps the sessions of one folder, compared by real path. */
export function listSessions(options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): SessionInfo[] {
	const wanted = options.cwd === undefined ? undefined : canonical(options.cwd);
	return sessionFiles(sessionsRoot(options.env))
		.filter((path) => wanted === undefined || startedIn(path, wanted))
		.flatMap((path) => readInfo(path) ?? [])
		.sort((a, b) => b.lastActivityMs - a.lastActivityMs);
}

export function latestTodos(branch: Entry[]): Todo[] {
	const state = branch.findLast((entry) => entry.type === "custom" && entry.customType === "senpi.todo-state");
	const data = isRecord(state?.data) ? state.data : {};
	const phases = Array.isArray(data.phases) ? data.phases : [];
	return phases.flatMap((phase) => {
		if (!isRecord(phase) || !Array.isArray(phase.tasks)) return [];
		return phase.tasks.flatMap((task) =>
			isRecord(task) && typeof task.content === "string" ? [{ content: task.content, status: text(task.status) ?? "pending", phase: text(phase.name) ?? "" }] : [],
		);
	});
}

export function readGoal(session: { path: string; id: string }): Goal | undefined {
	const path = join(dirname(session.path), "extensions", "goal", `${session.id}.json`);
	if (!existsSync(path)) return undefined;
	const goal = parseJson(readFileSync(path, "utf8"))?.goal;
	if (!isRecord(goal) || typeof goal.objective !== "string") return undefined;
	return { objective: goal.objective, status: text(goal.status) ?? "unknown" };
}

/** Subagent transcripts OMO still keeps for this session. */
export function listChildren(sessionId: string, env = process.env): Child[] {
	const root = join(omoHome(env), "senpi-task");
	const tasks = join(root, "tasks");
	if (!existsSync(tasks)) return [];
	return readdirSync(tasks).filter((file) => file.endsWith(".json")).flatMap((file) => {
		const task = parseJson(readFileSync(join(tasks, file), "utf8"));
		if (task?.parent_session_id !== sessionId) return [];
		const taskId = text(task.task_id) ?? basename(file, ".json");
		const dir = join(root, "children", taskId, "sessions", taskId);
		const transcript = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".jsonl")).sort().at(-1) : undefined;
		if (!transcript) return [];
		return [{ taskId, path: join(dir, transcript), agentType: text(task.agent_type) || "general-purpose", description: text(task.task_summary) || text(task.name) || taskId }];
	});
}
