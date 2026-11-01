import type { TaskActivity } from "../activity/collect.ts";
import { type BackgroundJob, jobFailed, jobKey } from "./jobs.ts";
import type { SessionView } from "./log.ts";

export type ActionKind = "needs-input" | "blocked" | "unrun";

export interface ActionItem {
	id: string;
	kind: ActionKind;
	sourceId: string;
	title: string;
	detail: string;
}

export interface TrackedAction extends ActionItem {
	firstSeen: number;
	lastSeen: number;
	resolvedAt?: number;
	draft?: string;
}

export interface ActionQuestion {
	id: string;
	title: string;
	detail: string;
}

/** `questions` is folded into SessionView separately; callers without it are tolerated. */
export type ActionView = SessionView & { questions?: Readonly<Record<string, ActionQuestion>> };

export interface CollectActionsInput {
	sessionId: string;
	view: ActionView;
	tasks: readonly TaskActivity[];
	jobs: readonly BackgroundJob[];
	goal?: { status: string; reason?: string };
}

export const RESOLVED_LIMIT = 50;
/** The skill invocation OmO dispatches on when the draft is pasted into its input. */
export const PROMPT_SKILL_TOKEN = "$prompt-builder";

const ESC = 0x1b;
const BEL = 0x07;
const ST_TAIL = 0x5c;

function skipUntilTerminator(text: string, from: number, allowBell: boolean): number {
	for (let i = from; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (allowBell && code === BEL) return i + 1;
		if (code === ESC && text.charCodeAt(i + 1) === ST_TAIL) return i + 2;
	}
	return text.length;
}

function skipEscape(text: string, at: number): number {
	const kind = text[at + 1];
	if (kind === undefined) return text.length;
	if (kind === "[") return skipCsi(text, at + 2);
	if (kind === "]") return skipUntilTerminator(text, at + 2, true);
	if (kind === "P" || kind === "X" || kind === "^" || kind === "_") return skipUntilTerminator(text, at + 2, false);
	return at + 2;
}

function skipCsi(text: string, from: number): number {
	let i = from;
	while (i < text.length && text.charCodeAt(i) >= 0x20 && text.charCodeAt(i) <= 0x3f) i++;
	return i < text.length && text.charCodeAt(i) >= 0x40 && text.charCodeAt(i) <= 0x7e ? i + 1 : i;
}

/** Strips ANSI and control characters; keeps newlines, tabs, and all other Unicode. */
export function sanitizeActionText(text: string): string {
	let out = "";
	let i = 0;
	while (i < text.length) {
		const code = text.charCodeAt(i);
		if (code === ESC) {
			i = skipEscape(text, i);
		} else if (code === 0x9b) {
			i = skipCsi(text, i + 1);
		} else if (code === 0x9d) {
			i = skipUntilTerminator(text, i + 1, true);
		} else if (code === 0x0d) {
			out += "\n";
			i += text.charCodeAt(i + 1) === 0x0a ? 2 : 1;
		} else {
			const keep = code === 0x09 || code === 0x0a || (code >= 0x20 && code < 0x7f) || code > 0x9f;
			if (keep) out += text[i];
			i++;
		}
	}
	return out;
}

const oneLine = (text: string): string => sanitizeActionText(text).replace(/\s+/g, " ").trim();
const enc = encodeURIComponent;

export const questionActionId = (sessionId: string, questionId: string): string => `${enc(sessionId)}:question:${enc(questionId)}`;
export const goalActionId = (sessionId: string): string => `${enc(sessionId)}:goal`;
export const taskActionId = (sessionId: string, taskId: string): string => `${enc(sessionId)}:task:${enc(taskId)}`;
export const jobActionId = (sessionId: string, job: Pick<BackgroundJob, "kind" | "id">): string => `${enc(sessionId)}:${enc(jobKey(job))}`;
export const todoActionId = (sessionId: string, phase: string, content: string): string => `${enc(sessionId)}:todo:${enc(phase)}:${enc(content)}`;

export function collectActions(input: CollectActionsInput): ActionItem[] {
	const { sessionId, view, tasks, jobs, goal } = input;
	const questions: ActionItem[] = [];
	for (const [key, q] of Object.entries(view.questions ?? {})) {
		const qid = q.id || key;
		questions.push({ id: questionActionId(sessionId, qid), kind: "needs-input", sourceId: qid, title: oneLine(q.title), detail: sanitizeActionText(q.detail) });
	}

	const blocked: ActionItem[] = [];
	if (goal?.status === "blocked") {
		blocked.push({ id: goalActionId(sessionId), kind: "blocked", sourceId: "goal", title: "Goal blocked", detail: sanitizeActionText(goal.reason ?? "") });
	}
	for (const task of tasks) {
		if (task.state !== "failed" && task.state !== "interrupted" && task.state !== "stale") continue;
		blocked.push({
			id: taskActionId(sessionId, task.id),
			kind: "blocked",
			sourceId: task.id,
			title: oneLine(task.name || task.id),
			detail: sanitizeActionText(task.output ?? task.summary),
		});
	}
	for (const job of jobs) {
		const failed = job.endedAt !== undefined && jobFailed(job);
		const paused = job.endedAt === undefined && job.paused === true;
		if (!failed && !paused) continue;
		blocked.push({
			id: jobActionId(sessionId, job),
			kind: "blocked",
			sourceId: jobKey(job),
			title: oneLine(job.description || job.id),
			detail: sanitizeActionText(failed ? [job.ended, typeof job.exitCode === "number" ? `exit ${job.exitCode}` : undefined].filter(Boolean).join(" ") : "paused"),
		});
	}

	const unrun: ActionItem[] = [];
	for (const task of tasks) {
		if (task.state !== "queued") continue;
		unrun.push({ id: taskActionId(sessionId, task.id), kind: "unrun", sourceId: task.id, title: oneLine(task.name || task.id), detail: sanitizeActionText(task.summary) });
	}
	for (const phase of view.todos) {
		for (const todo of phase.tasks) {
			if (todo.status !== "pending") continue;
			const id = todoActionId(sessionId, phase.name, todo.content);
			unrun.push({ id, kind: "unrun", sourceId: `todo:${oneLine(phase.name)}/${oneLine(todo.content)}`, title: oneLine(todo.content), detail: oneLine(phase.name) });
		}
	}

	return dedupe([...questions, ...blocked, ...unrun]);
}

function dedupe<T extends { id: string }>(items: readonly T[]): T[] {
	const seen = new Set<string>();
	const out: T[] = [];
	for (const item of items) {
		if (seen.has(item.id)) continue;
		seen.add(item.id);
		out.push(item);
	}
	return out;
}

/** Keeps drafts and first-seen times, resolves vanished items, reopens recurring ones, and bounds resolved history. */
export function reconcileActions(previous: readonly TrackedAction[], live: readonly ActionItem[], now: number): TrackedAction[] {
	const before = new Map<string, TrackedAction>();
	for (const item of previous) {
		const known = before.get(item.id);
		if (!known || (known.resolvedAt !== undefined && item.resolvedAt === undefined) || item.lastSeen > known.lastSeen) before.set(item.id, item);
	}
	const liveItems = dedupe(live);
	const liveIds = new Set(liveItems.map((item) => item.id));
	const open: TrackedAction[] = liveItems.map((item) => {
		const prior = before.get(item.id);
		return {
			...item,
			firstSeen: prior?.firstSeen ?? now,
			lastSeen: now,
			...(prior?.draft !== undefined ? { draft: prior.draft } : {}),
		};
	});
	const resolved: TrackedAction[] = [];
	for (const item of before.values()) {
		if (liveIds.has(item.id)) continue;
		resolved.push(item.resolvedAt === undefined ? { ...item, resolvedAt: now } : item);
	}
	resolved.sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0));
	return [...open, ...resolved.slice(0, RESOLVED_LIMIT)];
}

const OUTCOME: Readonly<Record<ActionKind, string>> = {
	"needs-input": "Prepare the context the human needs to answer this question; do not answer it for them.",
	blocked: "Diagnose the blocker and propose the smallest fix or next step.",
	unrun: "Start this not-yet-run work and carry it to completion.",
};

/** A concise `$prompt-builder` invocation. It carries the item's context only; it dispatches nothing. */
export function buildActionPrompt(item: ActionItem): string {
	return [
		`${PROMPT_SKILL_TOKEN} ${oneLine(item.title)}`,
		`source: ${oneLine(item.sourceId)}`,
		`kind: ${item.kind}`,
		`detail: ${sanitizeActionText(item.detail).trim()}`,
		`outcome: ${OUTCOME[item.kind]}`,
		"verify: Show evidence that the outcome holds before reporting done.",
	].join("\n");
}
