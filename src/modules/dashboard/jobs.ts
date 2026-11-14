import { isRecord, num, readJson, writeJsonAtomic } from "../usage/util.ts";
import { jobsPath } from "./config.ts";

/**
 * OmO's cross-package liveness events. The literals are duplicated on purpose, as OmO's own packages
 * do: the engine's modules are not a stable import surface for an extension.
 */
export const JOB_EVENTS = ["terminal_monitor_state", "terminal_monitor_ended", "wake_source_state"] as const;

/** Bind once at load, then rebind after session shutdown without duplicating listeners. */
export function followJobs(events: { on(channel: string, receive: (data: unknown) => void): (() => void) | undefined } | undefined, book: JobBook, changed: () => void): { start(): void; stop(): void } {
	let stops: Array<() => void> | undefined;
	return {
		start() {
			if (stops) return;
			stops = JOB_EVENTS.flatMap((channel) => {
				const stop = events?.on(channel, (data) => {
					if (book.apply(channel, data)) changed();
				});
				return stop ? [stop] : [];
			});
		},
		stop() {
			for (const stop of stops ?? []) stop();
			stops = undefined;
		},
	};
}

export type JobKind = "monitor" | "background" | "eval" | "dag";

/** Wake sources with work of their own. Monitors arrive with more detail on their own event, and subagents are the roster's task list. */
const SOURCE_KINDS: Readonly<Record<string, JobKind>> = { "terminal-background-sessions": "background", "senpi-codemode": "eval", "omo-dag": "dag" };
const KINDS = new Set<string>(["monitor", "background", "eval", "dag"]);

export interface BackgroundJob {
	id: string;
	kind: JobKind;
	description: string;
	startedAt: number;
	command?: string;
	filter?: string;
	persistent?: boolean;
	paused?: boolean;
	deadlineAt?: number;
	fires?: number;
	lastFiredAt?: number;
	endedAt?: number;
	/** exit, timeout, killed or disposed as OmO reported it; done when the job just left its source's snapshot. */
	ended?: string;
	exitCode?: number | null;
	progress?: number;
	progressLabel?: string;
}

export interface JobsDoc {
	sessionId: string;
	updatedAt: number;
	jobs: BackgroundJob[];
}

const ENDED_KEPT = 12;
const ENDED_FOR_MS = 60 * 60_000;

export const jobKey = (job: Pick<BackgroundJob, "kind" | "id">): string => `job:${job.kind}:${job.id}`;

export const isJobKey = (key: string | undefined): boolean => key?.startsWith("job:") === true;

/** Watches and background commands are what gets a live tab; eval cells and DAG runs open on request. */
export const opensOwnTab = (job: BackgroundJob): boolean => job.endedAt === undefined && (job.kind === "monitor" || job.kind === "background");

export function jobFailed(job: BackgroundJob): boolean {
	return job.ended === "killed" || job.ended === "timeout" || job.ended === "error" || (typeof job.exitCode === "number" && job.exitCode !== 0);
}

export function jobGlyph(job: BackgroundJob): string {
	// DAG wake channels report liveness, not the run's success or failure.
	if (job.kind === "dag" && job.ended === "done" && job.endedAt !== undefined) return "·";
	if (job.endedAt !== undefined) return jobFailed(job) ? "✗" : "✓";
	return job.kind === "monitor" ? "◉" : job.kind === "background" ? "▶" : job.kind === "eval" ? "λ" : "⋈";
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value : undefined);

function monitorOf(entry: unknown, now: number): BackgroundJob[] {
	if (!isRecord(entry) || typeof entry.id !== "string") return [];
	const deadline = num(entry.deadlineMs);
	const fires = num(entry.fireCount);
	const lastFired = num(entry.lastFiredAtMs);
	const command = text(entry.command);
	const filter = text(entry.filter);
	return [{
		id: entry.id,
		kind: "monitor",
		description: text(entry.description) ?? entry.id,
		startedAt: num(entry.startedAtMs) ?? now,
		...(command ? { command } : {}),
		...(filter ? { filter } : {}),
		...(entry.persistent === true ? { persistent: true } : {}),
		...(entry.paused === true ? { paused: true } : {}),
		...(deadline !== undefined && deadline > 0 ? { deadlineAt: deadline } : {}),
		...(fires !== undefined ? { fires } : {}),
		...(lastFired !== undefined ? { lastFiredAt: lastFired } : {}),
	}];
}

function itemOf(kind: JobKind, entry: unknown, now: number): BackgroundJob[] {
	if (!isRecord(entry) || typeof entry.id !== "string") return [];
	const deadline = num(entry.deadlineAtMs);
	const progress = num(entry.progress);
	return [{ id: entry.id, kind, description: text(entry.description) ?? entry.id, startedAt: num(entry.startedAtMs) ?? now, ...(deadline !== undefined ? { deadlineAt: deadline } : {}),
		...(progress !== undefined && progress >= 0 && progress <= 1 ? { progress, ...(text(entry.progressLabel) ? { progressLabel: text(entry.progressLabel) } : {}) } : {}) }];
}

/**
 * The session's background work as OmO broadcasts it: monitors, background terminal sessions,
 * detached eval cells and DAG runs, live or recently ended. Every source publishes its full list on
 * each change, so a job missing from its source's latest list has ended.
 */
export class JobBook {
	private readonly live = new Map<string, BackgroundJob>();
	private ended: BackgroundJob[] = [];
	private readonly now: () => number;
	private sessionId: string | undefined;
	private goalId: string | undefined;

	constructor(now: () => number = Date.now) {
		this.now = now;
	}

	/** A new goal retires finished history; changing session also drops that session's live inventory. */
	setScope(sessionId: string, goalId?: string): void {
		if (this.sessionId !== undefined && sessionId !== this.sessionId) {
			this.live.clear();
			this.ended = [];
		} else if (goalId !== this.goalId) this.ended = [];
		this.sessionId = sessionId;
		this.goalId = goalId;
	}

	/** Forget a stopped session before the next one's native startup snapshots arrive. */
	endSession(): void {
		this.live.clear();
		this.ended = [];
		this.sessionId = undefined;
		this.goalId = undefined;
	}

	/** Folds one event; false when it carried nothing this book tracks. */
	apply(channel: string, data: unknown): boolean {
		if (!isRecord(data)) return false;
		if (channel === "terminal_monitor_state") return Array.isArray(data.monitors)
			? this.replace("monitor", data.monitors.flatMap((entry) => monitorOf(entry, this.now())))
			: data.activeCount === 0 && this.replace("monitor", []);
		if (channel === "terminal_monitor_ended") return this.endMonitor(data);
		if (channel !== "wake_source_state" || typeof data.source !== "string") return false;
		const kind = SOURCE_KINDS[data.source];
		const items = data.source === "omo-dag" ? data.channels : data.items;
		return kind !== undefined && (Array.isArray(items)
			? this.replace(kind, items.flatMap((entry) => itemOf(kind, entry, this.now())))
			: data.activeCount === 0 && this.replace(kind, []));
	}

	/** Live jobs first, then the recently ended ones, newest first. */
	jobs(): BackgroundJob[] {
		const now = this.now();
		this.ended = this.ended.filter((job) => now - (job.endedAt ?? now) < ENDED_FOR_MS).slice(-ENDED_KEPT);
		return [...this.live.values(), ...[...this.ended].reverse()].map((job) => {
			if (job.kind !== "monitor" || job.deadlineAt === undefined || job.deadlineAt <= job.startedAt) return job;
			const elapsed = Math.max(0, (job.endedAt ?? now) - job.startedAt);
			const duration = job.deadlineAt - job.startedAt;
			return { ...job, progress: Math.min(1, elapsed / duration), progressLabel: `${Math.floor(elapsed / 1000)}s / ${Math.ceil(duration / 1000)}s` };
		});
	}

	private replace(kind: JobKind, items: readonly BackgroundJob[]): boolean {
		const listed = new Set(items.map(jobKey));
		for (const [key, job] of this.live) {
			if (job.kind !== kind || listed.has(key)) continue;
			this.live.delete(key);
			this.ended.push({ ...job, endedAt: this.now(), ended: "done" });
		}
		for (const item of items) this.live.set(jobKey(item), item);
		return true;
	}

	private endMonitor(data: Record<string, unknown>): boolean {
		if (typeof data.id !== "string") return false;
		const key = jobKey({ kind: "monitor", id: data.id });
		const fires = num(data.fireCount);
		const end = {
			endedAt: num(data.endedAtMs) ?? this.now(),
			ended: text(data.reason) ?? "exit",
			exitCode: typeof data.exitCode === "number" ? data.exitCode : null,
			...(fires !== undefined ? { fires } : {}),
		};
		const live = this.live.get(key);
		if (live) {
			this.live.delete(key);
			this.ended.push({ ...live, ...end });
			return true;
		}
		// The monitor may already have left the list: the ended event only fills in how it ended.
		const index = this.ended.findLastIndex((job) => jobKey(job) === key);
		const known = this.ended[index];
		if (known) this.ended[index] = { ...known, ...end };
		else this.ended.push({ id: data.id, kind: "monitor", description: text(data.description) ?? data.id, startedAt: num(data.startedAtMs) ?? end.endedAt, ...end });
		return true;
	}
}

export function isJob(value: unknown): value is BackgroundJob {
	return isRecord(value) && typeof value.id === "string" && typeof value.kind === "string" && KINDS.has(value.kind) && typeof value.description === "string" && typeof value.startedAt === "number";
}

export function writeJobs(dataDir: string, ownerPane: string, doc: JobsDoc): void {
	writeJsonAtomic(jobsPath(dataDir, ownerPane), doc);
}

export function readJobs(dataDir: string, ownerPane: string): JobsDoc | undefined {
	const raw = readJson<unknown>(jobsPath(dataDir, ownerPane), undefined);
	if (!isRecord(raw) || typeof raw.sessionId !== "string" || !Array.isArray(raw.jobs)) return undefined;
	return { sessionId: raw.sessionId, updatedAt: num(raw.updatedAt) ?? 0, jobs: raw.jobs.filter(isJob) };
}
