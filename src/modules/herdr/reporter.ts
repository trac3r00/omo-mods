import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HerdrSend } from "../../shared/herdr-socket.ts";
import { isRecord } from "../usage/util.ts";

export const REPORTER_SOURCE = "omo-mods";
export const REPORTER_AGENT = "pi";

export type ReportedState = "working" | "blocked" | "idle";

export interface ReporterState {
	turnActive: boolean;
	children: number;
	monitors: number;
	blocked: Map<string, string | undefined>;
	/** Active counts from OmO's `wake_source_state` bus event (background bash, eval cells, DAG runs, ...). */
	wakeSources?: ReadonlyMap<string, number>;
	/** Kind of the goal continuation timer OmO has armed (`goal_continuation_timer_state`): the session waits to resume itself. */
	goalWait?: string;
}

const GOAL_WAIT_LABELS: Record<string, string> = {
	monitor: "goal waiting - keeping cache warm",
	providerRetry: "goal paused: provider retry pending",
	userGrace: "goal continues shortly",
};

/**
 * Drops blockers raised by OmO's host dialogs (select/confirm/input/editor), keeping ask-user questions.
 * A dialog replaced by another never settles, so its `herdr:blocked` end event never comes; once the person
 * types into the editor again no host dialog is open. Questions always end through ask-user's own finish.
 */
export function releaseDialogBlocks(blocked: ReadonlyMap<string, string | undefined>, questions: ReadonlySet<string>): Map<string, string | undefined> | undefined {
	const kept = new Map([...blocked].filter(([id]) => questions.has(id)));
	return kept.size === blocked.size ? undefined : kept;
}

/** Wake sources already reported through their own field or the blocked state, as in OmO's built-in reporter. */
const REPRESENTED_WAKE_SOURCES = new Set(["terminal-monitors", "senpi-task", "ask-user"]);
const WAKE_SOURCE_LABELS: Record<string, [string, string]> = {
	"terminal-background-sessions": ["background session", "background sessions"],
	"senpi-codemode": ["detached eval cell", "detached eval cells"],
	"omo-dag": ["DAG run", "DAG runs"],
	"loop-guard-hard-stop": ["loop-guard recovery pending", "loop-guard recoveries pending"],
};

export interface Report {
	state: ReportedState;
	message?: string;
}

export function selectReport(state: ReporterState): Report {
	const blocked = state.blocked.values().next();
	if (!blocked.done) return { state: "blocked", ...(blocked.value ? { message: blocked.value } : {}) };
	const parts: string[] = [];
	if (state.goalWait !== undefined) parts.push(GOAL_WAIT_LABELS[state.goalWait] ?? "goal waiting");
	const wake = state.wakeSources ?? new Map<string, number>();
	const children = Math.max(state.children, wake.get("senpi-task") ?? 0);
	if (children > 0) parts.push(`${children} subagent${children === 1 ? "" : "s"} running`);
	if (state.monitors > 0) parts.push(`${state.monitors} monitor${state.monitors === 1 ? "" : "s"} live`);
	for (const [source, count] of [...wake].sort(([left], [right]) => left.localeCompare(right))) {
		if (count <= 0 || REPRESENTED_WAKE_SOURCES.has(source)) continue;
		const label = WAKE_SOURCE_LABELS[source];
		parts.push(label === undefined ? `${count} ${source}` : `${count} ${count === 1 ? label[0] : label[1]}`);
	}
	if (state.turnActive || parts.length > 0) return { state: "working", ...(parts.length ? { message: parts.join(" + ") } : {}) };
	return { state: "idle" };
}

/** Herdr shows a finished turn as `done` until the pane is viewed, so `done` satisfies an `idle` report. */
export function herdrAgrees(reported: ReportedState, herdrStatus: string | undefined): boolean {
	if (herdrStatus === undefined) return false;
	if (reported === "idle") return herdrStatus === "idle" || herdrStatus === "done";
	return herdrStatus === reported;
}

export function countRunningChildren(taskDirs: readonly string[], sessionId: string): number {
	let count = 0;
	const seen = new Set<string>();
	for (const dir of taskDirs) {
		let names: string[];
		try {
			names = readdirSync(dir);
		} catch {
			continue;
		}
		for (const name of names) {
			if (!name.endsWith(".json") || seen.has(name)) continue;
			seen.add(name);
			try {
				const record: unknown = JSON.parse(readFileSync(join(dir, name), "utf8"));
				if (!isRecord(record) || (record.status !== "running" && record.status !== "pending")) continue;
				if (record.root_session_id === sessionId || record.parent_session_id === sessionId) count++;
			} catch {
				// A record mid-write is counted on the next poll.
			}
		}
	}
	return count;
}

export interface SessionRef {
	agent_session_path?: string;
	agent_session_id?: string;
}

export interface ReporterOptions {
	paneId: string;
	send: HerdrSend;
	now?: () => number;
	/** Minimum gap between two forced re-sends, so a pane Herdr keeps disagreeing about cannot loop. */
	repairCooldownMs?: number;
}

/**
 * Reports an OmO session's lifecycle to Herdr under its own source. Herdr applies a report only
 * when its agent label matches the agent it detects in the pane, and OmO's Claude Code sidecar
 * makes the pane read as `claude` while it runs. So the reporter speaks with whatever label Herdr
 * currently detects; `verify()` picks up a label change and re-sends the real state under it.
 */
export class HerdrReporter {
	private readonly paneId: string;
	private readonly send: HerdrSend;
	private readonly now: () => number;
	private readonly repairCooldownMs: number;
	private agentLabel = REPORTER_AGENT;
	private seq: number;
	private state: ReporterState = { turnActive: false, children: 0, monitors: 0, blocked: new Map() };
	private readonly questions = new Set<string>();
	private sessionRef: SessionRef = {};
	private lastKey: string | undefined;
	private lastTitle: string | undefined;
	private chain: Promise<void> = Promise.resolve();
	private disagreements = 0;
	private lastRepairAt = Number.NEGATIVE_INFINITY;
	repairs = 0;
	stopped = false;

	constructor(options: ReporterOptions) {
		this.paneId = options.paneId;
		this.send = options.send;
		this.now = options.now ?? Date.now;
		this.repairCooldownMs = options.repairCooldownMs ?? 15_000;
		this.seq = this.now() * 1000;
	}

	private nextSeq(): number {
		this.seq += 1;
		return this.seq;
	}

	/** Requests run one at a time in submission order; the promise never rejects. */
	private enqueue(method: string, params: Record<string, unknown>): Promise<boolean> {
		const run = this.chain.then(async () => {
			if (this.stopped && method !== "pane.release_agent") return false;
			const result = await this.send(method, { pane_id: this.paneId, source: REPORTER_SOURCE, agent: this.agentLabel, seq: this.nextSeq(), ...params });
			return result !== undefined;
		});
		this.chain = run.then(
			() => undefined,
			() => undefined,
		);
		return run.catch(() => false);
	}

	current(): Report {
		return selectReport(this.state);
	}

	claim(sessionRef: SessionRef, startSource?: string): Promise<boolean> {
		this.sessionRef = sessionRef;
		return this.enqueue("pane.report_agent_session", { ...sessionRef, ...(startSource ? { session_start_source: startSource } : {}) });
	}

	publish(force = false): Promise<boolean> {
		const report = this.current();
		const key = JSON.stringify(report);
		if (!force && key === this.lastKey) return Promise.resolve(true);
		this.lastKey = key;
		return this.enqueue("pane.report_agent", { ...report, ...this.sessionRef }).then((ok) => {
			if (!ok && this.lastKey === key) this.lastKey = undefined;
			return ok;
		});
	}

	title(name: string): Promise<boolean> {
		if (name === this.lastTitle) return Promise.resolve(true);
		this.lastTitle = name;
		return this.enqueue("pane.report_metadata", { title: name, display_agent: name });
	}

	setTurn(active: boolean): void {
		this.state = { ...this.state, turnActive: active };
	}

	setChildren(count: number): void {
		this.state = { ...this.state, children: count };
	}

	setMonitors(count: number): void {
		this.state = { ...this.state, monitors: count };
	}

	setWakeSource(source: string, count: number): void {
		const wakeSources = new Map(this.state.wakeSources);
		if (count > 0) wakeSources.set(source, count);
		else wakeSources.delete(source);
		this.state = { ...this.state, wakeSources };
	}

	setBlocked(id: string, active: boolean, label?: string, kind?: string): void {
		if (active && kind === "question") this.questions.add(id);
		else if (!active) this.questions.delete(id);
		if (this.state.blocked.has(id) === active) return;
		const blocked = new Map(this.state.blocked);
		if (active) blocked.set(id, label);
		else blocked.delete(id);
		this.state = { ...this.state, blocked };
	}

	releaseDialogs(): void {
		const blocked = releaseDialogBlocks(this.state.blocked, this.questions);
		if (blocked) this.state = { ...this.state, blocked };
	}

	setGoalWait(kind: string | undefined): void {
		this.state = { ...this.state, goalWait: kind };
	}

	label(): string {
		return this.agentLabel;
	}

	/**
	 * Compares Herdr's view of the pane with what this session reported. A new detected label is
	 * adopted and the real state re-sent under it at once; a status mismatch must persist across
	 * two checks, because Herdr applies reports asynchronously.
	 */
	async verify(): Promise<"ok" | "relabelled" | "republished" | "unavailable" | "cooldown"> {
		if (this.stopped) return "ok";
		await this.chain;
		const result = await this.send("agent.get", { target: this.paneId });
		const agent = isRecord(result) && isRecord(result.agent) ? result.agent : undefined;
		if (!agent) return "unavailable";
		const detected = typeof agent.agent === "string" && agent.agent !== "" ? agent.agent : undefined;
		if (detected && detected !== this.agentLabel) {
			this.agentLabel = detected;
			this.disagreements = 0;
			this.repairs++;
			await this.claim(this.sessionRef);
			await this.publish(true);
			return "relabelled";
		}
		const agrees = herdrAgrees(this.current().state, typeof agent.agent_status === "string" ? agent.agent_status : undefined);
		this.disagreements = agrees ? 0 : this.disagreements + 1;
		if (this.disagreements < 2) return "ok";
		if (this.now() - this.lastRepairAt < this.repairCooldownMs) return "cooldown";
		this.lastRepairAt = this.now();
		this.disagreements = 0;
		this.repairs++;
		await this.publish(true);
		return "republished";
	}

	async release(): Promise<void> {
		this.stopped = true;
		await this.enqueue("pane.release_agent", {});
	}
}
