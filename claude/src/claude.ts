/** Where Claude Code keeps things, and the only code that writes there. */
import { spawnSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { count, isRecord, type Json, parseJson, text } from "./json.ts";
import { isRunning } from "./lock.ts";
import { canonical } from "./omo.ts";

export const SOURCE_RECORD = "omo-source";
const MAX_FOLDER_NAME = 200;
const FALLBACK_VERSION = "2.1.356";

export interface SourceMark {
	v: 1;
	/** Goes up each time the whole conversation had to be added again. */
	generation: number;
	omoPath: string;
	omoCwd: string;
	omoId: string;
	omoBytes: number;
	/** Goal and subagent state at transfer time. */
	extras: string;
	contextBudget: number;
	/** Last conversation entry that was transferred. */
	head: string;
	todos: { content: string; status: string; phase: string }[];
	goal: { objective: string; status: string } | undefined;
	model: string | undefined;
}

export function claudeDir(env = process.env): string {
	return env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}

export function stateDir(env = process.env): string {
	return join(claudeDir(env), "mods");
}

/** Same folder name Claude Code derives, including its shortened form for paths over 200 characters. */
export function projectFolder(cwd: string): string {
	const path = canonical(cwd).normalize("NFC");
	const name = path.replace(/[^a-zA-Z0-9]/g, "-");
	if (name.length <= MAX_FOLDER_NAME) return name;
	let hash = 0;
	for (let index = 0; index < path.length; index++) hash = ((hash << 5) - hash + path.charCodeAt(index)) | 0;
	return `${name.slice(0, MAX_FOLDER_NAME)}-${Math.abs(hash).toString(36)}`;
}

export function projectDir(cwd: string, env = process.env): string {
	return join(claudeDir(env), "projects", projectFolder(cwd));
}

function git(cwd: string, args: string[]): string | undefined {
	if (!existsSync(cwd)) return undefined;
	const run = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
	return run.status === 0 ? run.stdout.trim() : undefined;
}

/** Claude Code shares one memory folder between all worktrees and subfolders of a repository. */
export function memoryDir(cwd: string, env = process.env): string {
	const common = git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
	const root = common?.endsWith("/.git") ? dirname(common) : (git(cwd, ["rev-parse", "--show-toplevel"]) ?? cwd);
	return join(projectDir(root, env), "memory");
}

export function gitBranch(cwd: string): string {
	return git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]) ?? "HEAD";
}

export function claudeVersion(): string {
	const run = spawnSync("claude", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
	return /^\d+\.\d+\.\d+/.exec(run.stdout ?? "")?.[0] ?? FALLBACK_VERSION;
}

export function writeAtomically(path: string, content: string): void {
	const target = existsSync(path) ? realpathSync(path) : path;
	mkdirSync(dirname(target), { recursive: true });
	const temporary = `${target}.${process.pid}.tmp`;
	try {
		writeFileSync(temporary, content, { mode: 0o600 });
		renameSync(temporary, target);
	} finally {
		rmSync(temporary, { force: true });
	}
}

/** Sessions some running Claude Code process has open right now. */
function openSessions(env: NodeJS.ProcessEnv): Set<string> {
	const dir = join(claudeDir(env), "sessions");
	if (!existsSync(dir)) return new Set();
	const files = readdirSync(dir).filter((name) => /^\d+\.json$/.test(name));
	return new Set(files.flatMap((name) => {
		const path = join(dir, name);
		const session = existsSync(path) ? parseJson(readFileSync(path, "utf8")) : undefined;
		return session && isRunning(Number(session.pid)) ? [String(session.sessionId)] : [];
	}));
}

export function isOpen(sessionId: string, env = process.env): boolean {
	return openSessions(env).has(sessionId);
}

interface Written {
	mark: SourceMark;
	/** Set when Claude Code itself added a prompt or a reply. */
	continued: boolean;
	/** The conversation this tool wrote last, one comparable line per record. */
	current: string[];
	claudeTurns: string[];
}

export type Transferred = Pick<Written, "mark" | "continued">;
type NewMark = Omit<SourceMark, "v" | "generation">;

const isTurn = (type: unknown): boolean => type === "user" || type === "assistant";
/** Version and branch can differ between two transfers of the same message. */
const comparable = ({ version, gitBranch, omo, ...rest }: Json): string => JSON.stringify(rest);

function toMark(value: Json): SourceMark {
	const goal = isRecord(value.goal) ? { objective: String(value.goal.objective), status: String(value.goal.status) } : undefined;
	const todos = Array.isArray(value.todos) ? value.todos.flatMap((todo) => (isRecord(todo) ? [{ content: String(todo.content), status: String(todo.status), phase: String(todo.phase) }] : [])) : [];
	return {
		v: 1,
		generation: count(value.generation),
		omoPath: String(value.omoPath),
		omoCwd: String(value.omoCwd),
		omoId: String(value.omoId),
		omoBytes: count(value.omoBytes),
		extras: String(value.extras),
		contextBudget: count(value.contextBudget),
		head: String(value.head),
		todos,
		goal,
		model: text(value.model),
	};
}

function readWritten(path: string): Written | undefined {
	if (!existsSync(path) || parseJson(firstLine(path))?.type !== SOURCE_RECORD) return undefined;
	let mark: SourceMark | undefined;
	let current: string[] = [];
	const claudeTurns: string[] = [];
	for (const line of readFileSync(path, "utf8").split("\n")) {
		const record = parseJson(line);
		if (record?.type === SOURCE_RECORD) {
			const next = toMark(record);
			if (next.generation !== mark?.generation) current = [];
			mark = next;
		} else if (record?.omo === true) {
			if (record.uuid) current.push(comparable(record));
		} else if (isTurn(record?.type)) claudeTurns.push(line);
	}
	return mark && { mark, continued: claudeTurns.length > 0, current, claudeTurns };
}

export function readTransferred(path: string): Transferred | undefined {
	return readWritten(path);
}

const linesOf = (mark: SourceMark, sessionId: string, records: Json[]): string =>
	[{ type: SOURCE_RECORD, sessionId, ...mark }, ...records.map((record) => ({ omo: true, ...record }))].map((record) => `${JSON.stringify(record)}\n`).join("");

/** False when a file already has that name; it is left as it is. */
function create(path: string, content: string): boolean {
	const ready = `${path}.${process.pid}.new`;
	writeAtomically(ready, content);
	try {
		linkSync(ready, path);
		return true;
	} catch (error) {
		if (isRecord(error) && error.code === "EEXIST") return false;
		throw error;
	} finally {
		rmSync(ready, { force: true });
	}
}

/**
 * Creates a transcript or adds to it, and never replaces one: Claude Code may append to the same file at any moment.
 * When the conversation is no longer an extension of what was written before, for example after a compaction, all of it
 * is added again as a new chain. Claude Code continues from the last chain in the file.
 *
 * False when Claude has turns of its own in the file, which then stay the ones it continues from.
 */
export function writeTranscript(path: string, sessionId: string, build: (generation: number) => Json[], mark: NewMark, modifiedMs: number): boolean {
	const before = readWritten(path);
	if (!before) {
		const created = create(path, linesOf({ v: 1, generation: 0, ...mark }, sessionId, build(0)));
		if (created) utimesSync(path, new Date(), new Date(modifiedMs));
		return created;
	}
	const { generation } = before.mark;
	const records = build(generation);
	const conversation = records.filter((record) => record.uuid);
	const extended = before.current.every((line, index) => conversation[index] !== undefined && line === comparable(conversation[index]));
	const added = extended ? [...conversation.slice(before.current.length), ...records.filter((record) => !record.uuid)] : build(generation + 1);
	const addition = linesOf({ v: 1, generation: extended ? generation : generation + 1, ...mark }, sessionId, added);
	if (readWritten(path)?.continued) return false;
	appendFileSync(path, endsWithNewline(path) ? addition : `\n${addition}`);
	const turns = readWritten(path)?.claudeTurns ?? [];
	if (turns.length) {
		returnToClaudeTurn(path, turns, before.mark);
		return false;
	}
	utimesSync(path, new Date(), new Date(modifiedMs));
	return true;
}

/** Claude Code resumes from the record the last pointer in the file names, so this one names its own last turn.
 * The mark goes back to what that conversation really holds. */
export function returnToClaudeTurn(path: string, turns: string[], mark: SourceMark): void {
	const last = parseJson(turns.at(-1) ?? "");
	if (!last) return;
	const pointer = { type: "last-prompt", lastPrompt: "", leafUuid: last.uuid, sessionId: last.sessionId };
	const source = { type: SOURCE_RECORD, sessionId: last.sessionId, ...mark };
	appendFileSync(path, `${JSON.stringify(source)}\n${JSON.stringify(pointer)}\n`);
}

function endsWithNewline(path: string): boolean {
	const size = statSync(path).size;
	const fd = openSync(path, "r");
	try {
		const last = Buffer.alloc(1);
		readSync(fd, last, 0, 1, size - 1);
		return last[0] === 10;
	} finally {
		closeSync(fd);
	}
}

/** Deletes a transcript nobody continued. It is moved first and checked there, so a turn added meanwhile survives. */
export function removeTranscript(path: string): boolean {
	const moved = `${path}.${process.pid}.removed`;
	renameSync(path, moved);
	const found = readWritten(moved);
	if (found && !found.continued) {
		rmSync(moved);
		return true;
	}
	if (existsSync(path)) throw new Error(`${path} changed while it was being removed; its earlier part is kept in ${moved}`);
	linkSync(moved, path);
	rmSync(moved);
	return false;
}

function firstLine(path: string): string {
	const fd = openSync(path, "r");
	try {
		const chunks: Buffer[] = [];
		const buffer = Buffer.alloc(64 * 1024);
		for (let read = readSync(fd, buffer); read > 0; read = readSync(fd, buffer)) {
			const end = buffer.subarray(0, read).indexOf(10);
			chunks.push(Buffer.from(buffer.subarray(0, end < 0 ? read : end)));
			if (end >= 0) break;
		}
		return Buffer.concat(chunks).toString("utf8");
	} finally {
		closeSync(fd);
	}
}
