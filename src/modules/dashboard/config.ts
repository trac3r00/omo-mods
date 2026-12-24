import { mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { extensionPackageRoot, resolveAgentDir, scriptCommand } from "../../shared/paths.ts";
import { isRecord, num, readJson, writeJsonAtomic } from "../../shared/data.ts";
import { isJob, type BackgroundJob, type JobsDoc } from "./jobs.ts";

export interface DashboardConfig {
	/** One background tab per running subagent or background job. */
	subagentPane: boolean;
	/** Most subagent tabs open at once. */
	maxAgentPanes: number;
	/** Click the agent tab's back button; off preserves native scrolling and selection. */
	mouse: boolean;
	/** Omitted uses the host default: hidden with Herdr.app panels, native elsewhere. */
	footer?: "native" | "hidden";
	/** Native completion and failure notifications; omitted by older configs means on. */
	notify?: boolean;
	/** OSC 8 local file links inside Herdr.app; omitted by older configs means on. */
	links?: boolean;
}

const DEFAULTS: DashboardConfig = { subagentPane: true, maxAgentPanes: 6, mouse: false };
export const MAX_AGENT_PANES = 8;

/** What the pane processes follow: the session a Herdr pane currently hosts, rewritten on /new, /resume and model changes. */
export interface OwnerPointer {
	sessionId: string;
	sessionDir?: string;
	cwd?: string;
	sessionFile?: string;
	pid: number;
	contextWindow?: number;
	updatedAt: number;
}

/** A subagent's tab and the agent it shows; the pane process in the tab finds its slot by its own Herdr pane id. */
export interface AgentSlot {
	paneId: string;
	/** The Herdr tab the agent pane fills; absent for panes opened by versions that tiled agents in the column. */
	tabId?: string;
	taskId?: string;
	assignedAt: number;
	/** Opened on request for a finished agent: kept until closed by hand instead of closing when the agent ends. */
	pinned?: boolean;
	/** Last known job detail for a pinned tab after the source's finished-history window expires. */
	job?: BackgroundJob;
	/** A Herdr.app omo-agent-view tab (no terminal); paneId is then "native:<tabId>". */
	native?: boolean;
}

export function dashboardDir(dataDir: string): string {
	return join(dataDir, "dashboard");
}

export function clampPanes(value: number): number {
	return Math.min(MAX_AGENT_PANES, Math.max(1, Math.round(value)));
}

export function readDashboardConfig(dataDir: string): DashboardConfig {
	const raw = readJson<Partial<DashboardConfig>>(join(dashboardDir(dataDir), "config.json"), {});
	return {
		subagentPane: typeof raw.subagentPane === "boolean" ? raw.subagentPane : DEFAULTS.subagentPane,
		maxAgentPanes: typeof raw.maxAgentPanes === "number" && Number.isFinite(raw.maxAgentPanes) ? clampPanes(raw.maxAgentPanes) : DEFAULTS.maxAgentPanes,
		mouse: typeof raw.mouse === "boolean" ? raw.mouse : DEFAULTS.mouse,
		notify: typeof raw.notify === "boolean" ? raw.notify : true,
		links: typeof raw.links === "boolean" ? raw.links : true,
		...(raw.footer === "native" || raw.footer === "hidden" ? { footer: raw.footer } : {}),
	};
}

export function writeDashboardConfig(dataDir: string, patch: Partial<DashboardConfig>): DashboardConfig {
	const next = { ...readDashboardConfig(dataDir), ...patch };
	next.maxAgentPanes = clampPanes(next.maxAgentPanes);
	writeJsonAtomic(join(dashboardDir(dataDir), "config.json"), next);
	return next;
}

const safe = (ownerPane: string): string => ownerPane.replace(/[^\w.-]/g, "_");

function ownerPath(dataDir: string, ownerPane: string): string {
	return join(dashboardDir(dataDir), "owners", `${safe(ownerPane)}.json`);
}

/** An unchanged snapshot is rewritten this often, so its file reappears if removed; the sidebar treats a hud older than 120 s as gone. */
export const HEARTBEAT_MS = 30_000;
const published = new Map<string, { body: string; at: number }>();

/**
 * Writes a panel snapshot unless only its `updatedAt` moved since this process last wrote that path.
 * Every write under dashboard/ wakes the Herdr.app panels, so an idle session must not rewrite the same content on each tick.
 */
export function writeSnapshot<T extends { updatedAt: number }>(path: string, doc: T): void {
	const body = JSON.stringify({ ...doc, updatedAt: 0 });
	const last = published.get(path);
	if (last?.body === body && doc.updatedAt - last.at < HEARTBEAT_MS) return;
	published.set(path, { body, at: doc.updatedAt });
	writeJsonAtomic(path, doc);
}

const resumePath = (dataDir: string, pane: string) => join(dashboardDir(dataDir), "resume", `${safe(pane)}.json`);
const savedResume = new Map<string, string>();

/** Not a heartbeat: keep the last saved conversation through a loss, outside the dead-owner sweep. */
export function writeOwner(dataDir: string, ownerPane: string, owner: OwnerPointer, env: NodeJS.ProcessEnv = process.env): void {
	writeSnapshot(ownerPath(dataDir, ownerPane), owner);
	if (env.HC_TERMINAL_ID !== ownerPane || env.HERDR_PANE_ID) return;
	const path = resumePath(dataDir, ownerPane);
	const { sessionId, sessionFile, cwd, pid } = owner;
	const saved = sessionFile && isAbsolute(sessionFile) && sessionFile.endsWith(".jsonl") && cwd && isAbsolute(cwd)
		&& statSync(sessionFile, { throwIfNoEntry: false })?.isFile();
	const record = saved ? { terminal: ownerPane, space: env.HERDR_APP_SPACE, tab: env.HERDR_APP_TAB, sessionId, sessionFile, cwd, pid } : null;
	const key = JSON.stringify(record);
	if (savedResume.get(path) === key) return;
	if (record) writeJsonAtomic(path, { ...record, updatedAt: owner.updatedAt });
	else rmSync(path, { force: true });
	savedResume.set(path, key);
}

export function clearResume(dataDir: string, pane: string, pid: number): void {
	const path = resumePath(dataDir, pane);
	savedResume.delete(path);
	if (readJson<{ pid?: number } | null>(path, null)?.pid === pid) rmSync(path, { force: true });
}

export function readOwner(dataDir: string, ownerPane: string): OwnerPointer | undefined {
	const raw = readJson<unknown>(ownerPath(dataDir, ownerPane), undefined);
	if (!isRecord(raw) || typeof raw.sessionId !== "string" || typeof raw.pid !== "number") return undefined;
	return {
		sessionId: raw.sessionId,
		pid: raw.pid,
		updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
		...(typeof raw.sessionDir === "string" ? { sessionDir: raw.sessionDir } : {}),
		...(typeof raw.sessionFile === "string" ? { sessionFile: raw.sessionFile } : {}),
		...(typeof raw.cwd === "string" ? { cwd: raw.cwd } : {}),
		...(typeof raw.contextWindow === "number" ? { contextWindow: raw.contextWindow } : {}),
	};
}

export function slotsPath(dataDir: string, ownerPane: string): string {
	return join(dashboardDir(dataDir), "agents", `${safe(ownerPane)}.json`);
}

function jobsPath(dataDir: string, ownerPane: string): string {
	return join(dashboardDir(dataDir), "jobs", `${safe(ownerPane)}.json`);
}

export function writeJobs(dataDir: string, ownerPane: string, doc: JobsDoc): void {
	writeSnapshot(jobsPath(dataDir, ownerPane), doc);
}

export function readJobs(dataDir: string, ownerPane: string): JobsDoc | undefined {
	const raw = readJson<unknown>(jobsPath(dataDir, ownerPane), undefined);
	if (!isRecord(raw) || typeof raw.sessionId !== "string" || !Array.isArray(raw.jobs)) return undefined;
	return { sessionId: raw.sessionId, updatedAt: num(raw.updatedAt) ?? 0, jobs: raw.jobs.filter(isJob) };
}

export function readSlots(dataDir: string, ownerPane: string): AgentSlot[] {
	const raw = readJson<unknown>(slotsPath(dataDir, ownerPane), undefined);
	const list = isRecord(raw) && Array.isArray(raw.slots) ? raw.slots : [];
	return list.flatMap((slot): AgentSlot[] =>
		isRecord(slot) && typeof slot.paneId === "string"
			? [{ paneId: slot.paneId, assignedAt: typeof slot.assignedAt === "number" ? slot.assignedAt : 0, ...(typeof slot.tabId === "string" ? { tabId: slot.tabId } : {}), ...(typeof slot.taskId === "string" ? { taskId: slot.taskId } : {}), ...(slot.pinned === true ? { pinned: true } : {}), ...(isJob(slot.job) ? { job: slot.job } : {}), ...(slot.native === true ? { native: true } : {}) }]
			: [],
	);
}

export function writeSlots(dataDir: string, ownerPane: string, slots: readonly AgentSlot[]): void {
	writeJsonAtomic(slotsPath(dataDir, ownerPane), { slots });
}

/**
 * Serialises read-modify-write of one owner's slots: OmO's tiler and requests to reopen an
 * agent both change them. A lock older than 15s belongs to a crashed writer and is taken over.
 */
export async function withSlotsLock<T>(dataDir: string, ownerPane: string, work: () => Promise<T>, waitMs = 5_000): Promise<T> {
	const lock = `${slotsPath(dataDir, ownerPane)}.lock`;
	mkdirSync(dirname(lock), { recursive: true });
	const until = Date.now() + waitMs;
	for (;;) {
		try {
			mkdirSync(lock);
			break;
		} catch (error) {
			if (!(isRecord(error) && error.code === "EEXIST")) throw error;
			const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
			if (age > 15_000) rmSync(lock, { recursive: true, force: true });
			else if (Date.now() > until) throw new Error("the agent pane list is busy; try again");
			else await new Promise((resolve) => setTimeout(resolve, 50));
		}
	}
	try {
		return await work();
	} finally {
		rmSync(lock, { recursive: true, force: true });
	}
}

export function agentPaneCommand(ownerPane: string): string[] {
	return scriptCommand(join(extensionPackageRoot(), "bin", "omo-mods.ts"), "dashboard", "agent", "--owner", ownerPane, "--agent-dir", resolveAgentDir());
}
