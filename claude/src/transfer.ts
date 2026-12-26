/** Moves one OMO session into Claude Code. OMO's own files are only read. */
import { existsSync, readFileSync, rmSync, statSync, utimesSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { claudeVersion, gitBranch, isOpen, projectDir, readTransferred, removeTranscript, writeAtomically, writeTranscript } from "./claude.ts";
import { type Converted, type ConvertOptions, type ConvertStats, convertBranch, stableUuid } from "./convert.ts";
import { isRecord, type Json, parseJson, text } from "./json.ts";
import { withLock } from "./lock.ts";
import { canonical, type Child, type Entry, type Goal, latestTodos, listChildren, messageText, type OmoSession, promptTitle, readGoal, readInfo, readSession } from "./omo.ts";

export const DEFAULT_CONTEXT_BUDGET = 800_000;
const MAX_COPIES = 50;
const RECENT_MS = 7 * 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONVERSATION = new Set(["message", "custom_message", "compaction", "branch_summary", "context_edit", "session_info"]);

export type Outcome =
	/** First transfer. */
	| "created"
	/** OMO moved on and Claude had not, so the transcript was brought up to date. */
	| "updated"
	/** Nothing new in OMO. */
	| "unchanged"
	/** Both sides moved on. Claude's conversation was left alone and OMO's became a second session. */
	| "branched";

export interface TransferResult {
	outcome: Outcome;
	sessionId: string;
	path: string;
	cwd: string;
	title: string;
	/** Undefined when nothing had to be converted. */
	stats: ConvertStats | undefined;
	children: number;
	messagesOnOtherBranches: number;
	unreadableLines: number;
	/** The session Claude already continued, when OMO's newer turns had to go to a second one. */
	continuedElsewhere: string | undefined;
}

export interface TransferOptions {
	env?: NodeJS.ProcessEnv;
	version?: string;
	contextBudget?: number;
	/** Folder to continue in when the original one moved. */
	into?: string;
	/** Mark as just used, so Claude Code's age-based cleanup leaves it alone while it is being opened. */
	touch?: boolean;
	/** How long to wait for another claude-mods working on the same session. */
	waitMs?: number;
}

function headOf(branch: Entry[]): string {
	return branch.findLast((entry) => CONVERSATION.has(entry.type))?.id ?? "";
}

function titleOf(session: OmoSession): { name: string | undefined; title: string } {
	const name = session.branch.findLast((entry) => entry.type === "session_info" && text(entry.name));
	const first = session.branch.find((entry) => isRecord(entry.message) && entry.message.role === "user");
	const prompt = isRecord(first?.message) ? messageText(first.message.content).trim() : "";
	const label = text(name?.name);
	return { name: label, title: label ?? promptTitle(prompt) };
}

function lastPrompt(branch: Entry[]): string {
	const entry = branch.findLast((candidate) => isRecord(candidate.message) && candidate.message.role === "user");
	return isRecord(entry?.message) ? messageText(entry.message.content).trim() : "";
}

function lastActivity(branch: Entry[]): number {
	const entry = branch.findLast((candidate) => CONVERSATION.has(candidate.type));
	return Date.parse(entry?.timestamp ?? "") || Date.now();
}

function lastModel(branch: Entry[]): string | undefined {
	const entry = branch.findLast((candidate) => isRecord(candidate.message) && candidate.message.role === "assistant");
	return isRecord(entry?.message) ? text(entry.message.model) : undefined;
}

function claudeSessionId(omoId: string): string {
	return UUID.test(omoId) ? omoId.toLowerCase() : stableUuid("omo-session", omoId);
}

function belongsToOmo(path: string): boolean {
	return !existsSync(path) || readFileSync(path, "utf8").split("\n").every((line) => !line || parseJson(line)?.omo === true);
}

function writeChildren(children: Child[], options: ConvertOptions, dir: string): void {
	for (const child of children) {
		const agentId = child.taskId.replace(/[^a-zA-Z0-9]/g, "");
		const base = join(dir, "subagents", `agent-${agentId}`);
		if (!belongsToOmo(`${base}.jsonl`)) continue;
		const toolResultsDir = join(options.toolResultsDir, `agent-${agentId}`);
		const { records, files } = convertBranch(readSession(child.path).branch, { ...options, agentId, toolResultsDir });
		for (const file of files) writeAtomically(join(toolResultsDir, file.name), file.content);
		writeAtomically(`${base}.jsonl`, records.map((record) => `${JSON.stringify({ omo: true, ...record })}\n`).join(""));
		writeAtomically(`${base}.meta.json`, JSON.stringify({ agentType: child.agentType, description: child.description }));
	}
}

/** The parts of a session OMO keeps outside its session file. */
function extrasOf(omoPath: string, omoId: string, env: NodeJS.ProcessEnv): { goal: Goal | undefined; children: Child[]; signature: string } {
	const goal = readGoal({ path: omoPath, id: omoId });
	const children = listChildren(omoId, env);
	return { goal, children, signature: stableUuid(JSON.stringify([goal, children.map((child) => [child.taskId, statSync(child.path).size])])) };
}

function lockFor(project: string, base: string): string {
	return join(project, `.${base}.claude-mods.lock`);
}

export function transfer(omoPath: string, options: TransferOptions = {}): TransferResult {
	const env = options.env ?? process.env;
	const info = readInfo(omoPath);
	if (!info) throw new Error(`${omoPath} is not an OMO session with messages`);
	const project = projectDir(canonical(options.into ?? info.cwd), env);
	return withLock(lockFor(project, claudeSessionId(info.id)), () => transferLocked(omoPath, project, options, env), options.waitMs);
}

function transferLocked(omoPath: string, project: string, options: TransferOptions, env: NodeJS.ProcessEnv): TransferResult {
	const session = readSession(omoPath);
	if (!session.branch.some((entry) => entry.type === "message")) throw new Error(`${omoPath} has no messages yet`);
	const cwd = canonical(options.into ?? session.cwd);
	const { name, title } = titleOf(session);
	const head = headOf(session.branch);
	const todos = latestTodos(session.branch);
	const extras = extrasOf(omoPath, session.id, env);
	const base = claudeSessionId(session.id);
	const onBranch = new Set(session.branch.map((entry) => entry.id));
	const summary = {
		cwd,
		title,
		messagesOnOtherBranches: session.entries.filter((entry) => entry.type === "message" && !onBranch.has(entry.id)).length,
		unreadableLines: session.unreadableLines,
	};

	for (let copy = 0; copy < MAX_COPIES; copy++) {
		const sessionId = copy === 0 ? base : stableUuid(base, String(copy));
		const path = join(project, `${sessionId}.jsonl`);
		const continuedElsewhere = copy === 0 ? undefined : base;
		const existing = readTransferred(path);
		if (existsSync(path) && !existing) {
			if (copy === 0) throw new Error(`${path} already exists and did not come from OMO, so it was left alone`);
			continue;
		}
		const contextBudget = options.contextBudget ?? (existing?.mark.contextBudget || DEFAULT_CONTEXT_BUDGET);
		const sameState = existing?.mark.extras === extras.signature && existing.mark.contextBudget === contextBudget && JSON.stringify(existing.mark.todos) === JSON.stringify(todos);
		const inUse = existing !== undefined && (existing.continued || isOpen(sessionId, env));
		if (existing?.mark.head === head && (inUse || sameState)) {
			if (options.touch) utimesSync(path, new Date(), new Date());
			return { ...summary, outcome: "unchanged", sessionId, path, stats: undefined, children: 0, continuedElsewhere };
		}
		if (inUse) continue;

		const dir = join(project, sessionId);
		const convertOptions: ConvertOptions = {
			sessionId,
			cwd,
			version: options.version ?? claudeVersion(),
			gitBranch: gitBranch(cwd),
			contextBudget,
			toolResultsDir: join(dir, "tool-results"),
		};
		const label = copy === 0 ? name : `${title} (newer OMO turns)`;
		let converted: Converted | undefined;
		const build = (generation: number): Json[] => {
			const result = convertBranch(session.branch, { ...convertOptions, generation });
			converted = result;
			for (const file of result.files) writeAtomically(join(convertOptions.toolResultsDir, file.name), file.content);
			const leafUuid = result.records.at(-1)?.uuid;
			return [
				...result.records,
				label ? { type: "custom-title", customTitle: label, sessionId } : { type: "ai-title", aiTitle: title, sessionId },
				{ type: "last-prompt", lastPrompt: lastPrompt(session.branch).slice(0, 500), leafUuid, sessionId },
			];
		};
		const mark = { omoPath, omoCwd: session.cwd, omoId: session.id, omoBytes: session.bytes, extras: extras.signature, contextBudget, head, todos, goal: extras.goal, model: lastModel(session.branch) };
		const modified = options.touch ? Date.now() : Math.max(lastActivity(session.branch), Date.now() - RECENT_MS);
		if (!writeTranscript(path, sessionId, build, mark, modified)) continue;
		writeChildren(extras.children, convertOptions, dir);
		const outcome = copy > 0 ? "branched" : existing ? "updated" : "created";
		return { ...summary, outcome, sessionId, path, stats: converted?.stats, children: extras.children.length, continuedElsewhere };
	}
	throw new Error(`"${title}" already has ${MAX_COPIES} copies in Claude Code that were all continued`);
}

/** True when a transfer would change nothing, decided without reading the conversation. */
export function isCurrent(info: { path: string; id: string; cwd: string; bytes: number }, env = process.env): boolean {
	const mark = readTransferred(join(projectDir(info.cwd, env), `${claudeSessionId(info.id)}.jsonl`))?.mark;
	return mark?.omoBytes === info.bytes && mark.extras === extrasOf(info.path, info.id, env).signature;
}

export function removeTransferred(path: string, env = process.env): boolean {
	const existing = readTransferred(path);
	const sessionId = basename(path, ".jsonl");
	if (!existing || existing.continued) return false;
	return withLock(lockFor(dirname(path), claudeSessionId(existing.mark.omoId)), () => {
		if (isOpen(sessionId, env) || !removeTranscript(path)) return false;
		rmSync(path.replace(/\.jsonl$/, ""), { recursive: true, force: true });
		return true;
	});
}
