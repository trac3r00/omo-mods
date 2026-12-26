/** What the session-start hook does: bring this folder's OMO work over, and brief Claude when an OMO session resumes. */
import type { SourceMark } from "./claude.ts";
import { readTransferred } from "./claude.ts";
import { errorText, text } from "./json.ts";
import { type MemoryResult, syncMemory } from "./memory.ts";
import { listSessions, promptTitle, type SessionInfo } from "./omo.ts";
import { isCurrent, transfer } from "./transfer.ts";

const MAX_SESSIONS = 5;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_BYTES = 64 * 1024 * 1024;
const TIME_LIMIT_MS = 8_000;
const HOOK_WAIT_MS = 1_000;
const COMMAND_WAIT_MS = 10_000;

export interface HookOutput {
	systemMessage?: string;
	hookSpecificOutput?: { hookEventName: "SessionStart"; additionalContext: string };
}

export function ago(ms: number, now = Date.now()): string {
	const minutes = Math.max(0, Math.round((now - ms) / 60_000));
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.round(minutes / 60);
	return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

export function titleOf(info: SessionInfo): string {
	return info.name?.slice(0, 80) ?? promptTitle(info.firstPrompt ?? "");
}

export function handoffNote(mark: SourceMark): string {
	const open = mark.todos.filter((todo) => todo.status !== "completed" && todo.status !== "abandoned" && todo.status !== "dropped");
	const lines = [
		"This conversation started in OMO (another coding agent) and now continues here in Claude Code. The history above is the original record.",
		"- Earlier tool calls carry OMO's tool names, which do not exist here. Use your own tools for the same work: eval, bash -> Bash; read, edit, write, apply_patch -> Read, Edit, Write; task, agent -> Agent; ask_user_question -> AskUserQuestion; monitor -> Monitor.",
		"- Background jobs, monitors, subagents and eval variables from OMO are not attached to this session. Files may have changed since. Check before relying on either.",
		"- Skills named $name or /skill:name in the history are /mods:name here when this plugin has them.",
	];
	if (mark.goal?.status === "active") lines.push(`- OMO's goal was still active: ${mark.goal.objective}`, "  Keep working toward it when the user continues. Only the user can make Claude Code enforce it, by typing /goal with that text.");
	if (open.length) lines.push("- Open todos when OMO stopped:", ...open.map((todo) => `  - [${todo.status}] ${todo.content}${todo.phase ? ` (${todo.phase})` : ""}`));
	return `<omo-handoff>\n${lines.join("\n")}\n</omo-handoff>`;
}

function tryMemory(from: string, env: NodeJS.ProcessEnv, into: string, waitMs = HOOK_WAIT_MS): { memory: MemoryResult | undefined; problem?: string } {
	try {
		return { memory: syncMemory(from, env, into, waitMs) };
	} catch (error) {
		return { memory: undefined, problem: `OMO memory was not copied: ${errorText(error)}` };
	}
}

function resumed(transcriptPath: string, cwd: string | undefined, env: NodeJS.ProcessEnv): HookOutput {
	const transferred = readTransferred(transcriptPath);
	if (!transferred) return {};
	const { mark } = transferred;
	const problem = cwd ? tryMemory(mark.omoCwd, env, cwd).problem : undefined;
	if (transferred.continued) return problem ? { systemMessage: problem } : {};
	const open = mark.todos.filter((todo) => todo.status !== "completed").length;
	const extras = [open ? `${open} open todo${open === 1 ? "" : "s"}` : "", mark.goal?.status === "active" ? "an active goal" : ""].filter(Boolean);
	return {
		systemMessage: [`Continuing your OMO session${extras.length ? ` with ${extras.join(" and ")}` : ""}.`, problem].filter(Boolean).join("\n"),
		hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: handoffNote(mark) },
	};
}

export interface SyncResult {
	ready: SessionInfo[];
	problems: string[];
	memory: MemoryResult | undefined;
}

export function syncProject(cwd: string, options: { env?: NodeJS.ProcessEnv; all?: boolean; waitMs?: number } = {}): SyncResult {
	const env = options.env ?? process.env;
	const waitMs = options.waitMs ?? COMMAND_WAIT_MS;
	const started = Date.now();
	const sessions = listSessions({ cwd, env });
	const chosen = options.all ? sessions : sessions.filter((info) => started - info.lastActivityMs < MAX_AGE_MS && info.bytes <= MAX_BYTES).slice(0, MAX_SESSIONS);
	const ready: SessionInfo[] = [];
	const problems: string[] = [];
	for (const info of chosen) {
		if (!options.all && Date.now() - started > TIME_LIMIT_MS) break;
		try {
			if (!isCurrent(info, env)) transfer(info.path, { env, waitMs });
			ready.push(info);
		} catch (error) {
			problems.push(`${titleOf(info)}: ${errorText(error)}`);
		}
	}
	const { memory, problem } = tryMemory(cwd, env, cwd, waitMs);
	return { ready, problems: problem ? [...problems, problem] : problems, memory };
}

function started(cwd: string, env: NodeJS.ProcessEnv): HookOutput {
	const { ready, problems } = syncProject(cwd, { env, waitMs: HOOK_WAIT_MS });
	const [latest] = ready;
	const notes: string[] = [];
	if (latest) notes.push(`OMO: "${titleOf(latest)}" (${ago(latest.lastActivityMs)}) is ready here. Type /resume to continue it${ready.length > 1 ? `, or pick one of ${ready.length - 1} more` : ""}.`);
	if (problems.length) notes.push(`OMO: ${problems.length} thing${problems.length === 1 ? "" : "s"} could not be brought over. Run claude-mods sync to see why.`);
	return notes.length ? { systemMessage: notes.join("\n") } : {};
}

export function onSessionStart(input: { source?: unknown; cwd?: unknown; transcript_path?: unknown }, env = process.env): HookOutput {
	if (input.source === "resume" || input.source === "fork") return typeof input.transcript_path === "string" ? resumed(input.transcript_path, text(input.cwd), env) : {};
	if (input.source !== "startup" && input.source !== "clear") return {};
	return typeof input.cwd === "string" ? started(input.cwd, env) : {};
}
