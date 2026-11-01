import { mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { extensionPackageRoot, resolveAgentDir } from "../../shared/paths.ts";
import type { PaneSpec } from "../../shared/herdr.ts";
import { isRecord, readJson, writeJsonAtomic } from "../usage/util.ts";
import { dashboardSize } from "./autosize.ts";
import type { PaneRect } from "../../shared/herdr.ts";
import { isJob, type BackgroundJob } from "./jobs.ts";

export interface DashboardConfig {
	/** Bottom strip with the todo list, session figures and quota, opened as soon as OmO starts in Herdr. */
	todoPane: boolean;
	/** The OmO Actions pane, below OmO Agents in the right column: items that need attention and prompt drafts. */
	actionsPane: boolean;
	/** A right column (clock and the OmO Agents roster) that stays for the session, plus one tab per running subagent. */
	subagentPane: boolean;
	/** Most subagent tabs open at once. */
	maxAgentPanes: number;
	/** Agent column width in columns, or `auto` to follow the window. */
	columnWidth: PaneSize;
	/** Bottom strip height in rows, or `auto` to follow the window. */
	stripHeight: PaneSize;
	/** Quota bars measure what is used (default) or what is left. */
	quotaMode: QuotaMode;
	/** `pane`: while the Todo pane is open, OmO's HUD (todo widget, status line) moves into it and OmO keeps one slim line. */
	hud: "pane" | "omo";
	/**
	 * Clickable dashboard controls (chat buttons, roster, quota hover, agent back button). Off by default: any mouse
	 * reporting makes Herdr hand wheel and drag to the pane app, so native scrolling and selection stop there.
	 */
	mouse: boolean;
	/** `one`: Todo, Session and Quota drawn side by side in one pane (one process); `three`: one pane each. */
	bottomRow: "one" | "three";
}

export type QuotaMode = "used" | "left";

export type PaneSize = number | "auto";
export const SIZE_LIMITS = { columnWidth: [40, 160], stripHeight: [8, 30] } as const;
const DEFAULTS: DashboardConfig = { todoPane: true, actionsPane: false, subagentPane: true, maxAgentPanes: 6, columnWidth: "auto", stripHeight: "auto", quotaMode: "used", hud: "pane", mouse: false, bottomRow: "one" };
export const MAX_AGENT_PANES = 8;

function clampSize(key: keyof typeof SIZE_LIMITS, value: unknown): PaneSize {
	const [min, max] = SIZE_LIMITS[key];
	return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : "auto";
}

export function startSize(config: DashboardConfig, key: "columnWidth" | "stripHeight", area: PaneRect): number {
	return dashboardSize(area, config[key], key === "columnWidth" ? "width" : "height");
}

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
		todoPane: typeof raw.todoPane === "boolean" ? raw.todoPane : DEFAULTS.todoPane,
		actionsPane: typeof raw.actionsPane === "boolean" ? raw.actionsPane : DEFAULTS.actionsPane,
		subagentPane: typeof raw.subagentPane === "boolean" ? raw.subagentPane : DEFAULTS.subagentPane,
		maxAgentPanes: typeof raw.maxAgentPanes === "number" && Number.isFinite(raw.maxAgentPanes) ? clampPanes(raw.maxAgentPanes) : DEFAULTS.maxAgentPanes,
		columnWidth: clampSize("columnWidth", raw.columnWidth),
		stripHeight: clampSize("stripHeight", raw.stripHeight),
		quotaMode: raw.quotaMode === "left" ? "left" : DEFAULTS.quotaMode,
		hud: raw.hud === "omo" ? "omo" : DEFAULTS.hud,
		mouse: typeof raw.mouse === "boolean" ? raw.mouse : DEFAULTS.mouse,
		bottomRow: raw.bottomRow === "three" ? "three" : DEFAULTS.bottomRow,
	};
}

export function writeDashboardConfig(dataDir: string, patch: Partial<DashboardConfig>): DashboardConfig {
	const next = { ...readDashboardConfig(dataDir), ...patch };
	next.maxAgentPanes = clampPanes(next.maxAgentPanes);
	next.columnWidth = clampSize("columnWidth", next.columnWidth);
	next.stripHeight = clampSize("stripHeight", next.stripHeight);
	writeJsonAtomic(join(dashboardDir(dataDir), "config.json"), next);
	return next;
}

const safe = (ownerPane: string): string => ownerPane.replace(/[^\w.-]/g, "_");

function ownerPath(dataDir: string, ownerPane: string): string {
	return join(dashboardDir(dataDir), "owners", `${safe(ownerPane)}.json`);
}

export function writeOwner(dataDir: string, ownerPane: string, owner: OwnerPointer): void {
	writeJsonAtomic(ownerPath(dataDir, ownerPane), owner);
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

export function jobsPath(dataDir: string, ownerPane: string): string {
	return join(dashboardDir(dataDir), "jobs", `${safe(ownerPane)}.json`);
}

export function readSlots(dataDir: string, ownerPane: string): AgentSlot[] {
	const raw = readJson<unknown>(slotsPath(dataDir, ownerPane), undefined);
	const list = isRecord(raw) && Array.isArray(raw.slots) ? raw.slots : [];
	return list.flatMap((slot): AgentSlot[] =>
		isRecord(slot) && typeof slot.paneId === "string"
			? [{ paneId: slot.paneId, assignedAt: typeof slot.assignedAt === "number" ? slot.assignedAt : 0, ...(typeof slot.tabId === "string" ? { tabId: slot.tabId } : {}), ...(typeof slot.taskId === "string" ? { taskId: slot.taskId } : {}), ...(slot.pinned === true ? { pinned: true } : {}), ...(isJob(slot.job) ? { job: slot.job } : {}) }]
			: [],
	);
}

export function writeSlots(dataDir: string, ownerPane: string, slots: readonly AgentSlot[]): void {
	writeJsonAtomic(slotsPath(dataDir, ownerPane), { slots });
}

/**
 * Serialises read-modify-write of one owner's slots: OmO's tiler and the roster pane (reopening an
 * agent on click) both change them. A lock older than 15s belongs to a crashed writer and is taken over.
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

/** The one-pane bottom row (`bottomRow: one`): Todo, Session and Quota in a single pane. */
export function todoPaneStatePath(dataDir: string): string {
	return join(dashboardDir(dataDir), "todo-pane.json");
}

export type HudPart = "todo" | "stats" | "quota";

export function hudPaneStatePath(dataDir: string, part: HudPart): string {
	return join(dashboardDir(dataDir), `hud-${part}-pane.json`);
}

export function rosterPaneStatePath(dataDir: string): string {
	return join(dashboardDir(dataDir), "roster-pane.json");
}

export function clockPaneStatePath(dataDir: string): string {
	return join(dashboardDir(dataDir), "clock-pane.json");
}

export function actionsPaneStatePath(dataDir: string): string {
	return join(dashboardDir(dataDir), "actions-pane.json");
}

function paneCommand(view: "session" | HudPart | "clock" | "roster" | "agent" | "actions", ownerPane: string): string[] {
	return [process.execPath, join(extensionPackageRoot(), "bin", "omo-mods.ts"), "dashboard", view, "--owner", ownerPane, "--agent-dir", resolveAgentDir()];
}

/** Starting widths of the Session and Quota HUDs (borders included); each pane then sizes itself to its content. */
export const HUD_START = { stats: 62, quota: 75 } as const;

/**
 * The bottom row's first pane, the Todo HUD: split below the session while it still spans the full
 * width, so the row runs under everything. The Session and Quota HUDs are split off to its right.
 */
export function todoPaneSpec(ownerPane: string, rows: number): PaneSpec {
	return { title: "OmO Todo", command: paneCommand("todo", ownerPane), size: "panel", direction: "down", cells: rows };
}

/** The whole bottom row as one pane, split below the session like the Todo pane. */
export function stripPaneSpec(ownerPane: string, rows: number): PaneSpec {
	return { title: "OmO HUD", command: paneCommand("session", ownerPane), size: "panel", direction: "down", cells: rows };
}

/** The Session or Quota HUD, split to the right of `from` (the Todo pane, then the Session pane). */
export function hudPaneSpec(part: "stats" | "quota", ownerPane: string, from: string, columns: number): PaneSpec {
	return { title: part === "stats" ? "OmO Session" : "OmO Quota", command: paneCommand(part, ownerPane), size: "side", direction: "right", from, cells: columns };
}

/** Rows the clock pane keeps on top of the agent column: five content rows (time, date, model, session, last run) and its two borders. */
export const CLOCK_ROWS = 8;

/**
 * The agent column's top pane, opened first so the column starts with it: time, date, zone and the
 * main model. Herdr splits only right and down, so the roster is split below it rather than it above the roster.
 */
export function clockPaneSpec(ownerPane: string, columns: number): PaneSpec {
	return { title: "OmO Clock", command: paneCommand("clock", ownerPane), size: "side", direction: "right", cells: columns };
}

/** The roster, split below the clock pane (which keeps `CLOCK_ROWS` of `columnRows`); agent panes stack below it. */
export function rosterPaneSpec(ownerPane: string, clockPane: string, columnRows: number): PaneSpec {
	const ratio = Math.min(0.95, Math.max(0.5, 1 - CLOCK_ROWS / Math.max(1, columnRows)));
	return { title: "OmO Agents", command: paneCommand("roster", ownerPane), size: "panel", direction: "down", from: clockPane, ratio };
}

/** The OmO Actions pane, split below the roster in the same column. */
export function actionsPaneSpec(ownerPane: string, rosterPane: string): PaneSpec {
	return { title: "OmO Actions", command: paneCommand("actions", ownerPane), size: "panel", direction: "down", from: rosterPane, ratio: 0.42 };
}

export function agentPaneCommand(ownerPane: string): string[] {
	return paneCommand("agent", ownerPane);
}

/**
 * The roster copy beside an agent's work in its tab: a pane lives in one tab only, so each agent tab
 * gets its own navigator to go back to OmO's tab or on to another agent's.
 */
export function navigatorPaneSpec(ownerPane: string, agentPane: string, columns: number): PaneSpec {
	return { title: "OmO Agents", command: [...paneCommand("roster", ownerPane), "--nav"], size: "side", direction: "right", from: agentPane, cells: columns };
}
