import { mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { extensionPackageRoot } from "../../shared/paths.ts";
import type { PaneSpec } from "../../shared/herdr.ts";
import { isRecord, readJson, writeJsonAtomic } from "../usage/util.ts";

export interface DashboardConfig {
	/** Bottom strip with the todo list, session figures and quota, opened when the session creates a todo list. */
	todoPane: boolean;
	/** A right column (roster on top, one pane per running subagent below) that stays for the session once opened. */
	subagentPane: boolean;
	/** Most subagent panes open at once in the column. */
	maxAgentPanes: number;
	/** Agent column width in columns, or `auto` to follow the window. */
	columnWidth: PaneSize;
	/** Bottom strip height in rows, or `auto` to follow the window. */
	stripHeight: PaneSize;
	/** Quota bars measure what is used (default) or what is left. */
	quotaMode: QuotaMode;
	/** `pane`: while the Todo pane is open, OmO's HUD (todo widget, status line) moves into it and OmO keeps one slim line. */
	hud: "pane" | "omo";
}

export type QuotaMode = "used" | "left";

export type PaneSize = number | "auto";
export const SIZE_LIMITS = { columnWidth: [40, 160], stripHeight: [8, 30] } as const;
/** Sizes a brand-new pane starts at before auto-sizing has seen the window. */
export const START_SIZE = { columnWidth: 100, stripHeight: 15 } as const;
const DEFAULTS: DashboardConfig = { todoPane: true, subagentPane: true, maxAgentPanes: 4, columnWidth: "auto", stripHeight: "auto", quotaMode: "used", hud: "pane" };
export const MAX_AGENT_PANES = 8;

function clampSize(key: keyof typeof SIZE_LIMITS, value: unknown): PaneSize {
	const [min, max] = SIZE_LIMITS[key];
	return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : "auto";
}

export function startSize(config: DashboardConfig, key: keyof typeof START_SIZE): number {
	const value = config[key];
	return value === "auto" ? START_SIZE[key] : value;
}

/** What the pane processes follow: the session a Herdr pane currently hosts, rewritten on /new, /resume and model changes. */
export interface OwnerPointer {
	sessionId: string;
	cwd?: string;
	sessionFile?: string;
	pid: number;
	contextWindow?: number;
	updatedAt: number;
}

/** An agent pane in the column and the subagent it shows; the pane process finds its slot by its own Herdr pane id. */
export interface AgentSlot {
	paneId: string;
	taskId?: string;
	assignedAt: number;
	/** Opened on request for a finished agent: kept until closed by hand instead of closing when the agent ends. */
	pinned?: boolean;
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
		subagentPane: typeof raw.subagentPane === "boolean" ? raw.subagentPane : DEFAULTS.subagentPane,
		maxAgentPanes: typeof raw.maxAgentPanes === "number" && Number.isFinite(raw.maxAgentPanes) ? clampPanes(raw.maxAgentPanes) : DEFAULTS.maxAgentPanes,
		columnWidth: clampSize("columnWidth", raw.columnWidth),
		stripHeight: clampSize("stripHeight", raw.stripHeight),
		quotaMode: raw.quotaMode === "left" ? "left" : DEFAULTS.quotaMode,
		hud: raw.hud === "omo" ? "omo" : DEFAULTS.hud,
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
		...(typeof raw.sessionFile === "string" ? { sessionFile: raw.sessionFile } : {}),
		...(typeof raw.cwd === "string" ? { cwd: raw.cwd } : {}),
		...(typeof raw.contextWindow === "number" ? { contextWindow: raw.contextWindow } : {}),
	};
}

function slotsPath(dataDir: string, ownerPane: string): string {
	return join(dashboardDir(dataDir), "agents", `${safe(ownerPane)}.json`);
}

export function readSlots(dataDir: string, ownerPane: string): AgentSlot[] {
	const raw = readJson<unknown>(slotsPath(dataDir, ownerPane), undefined);
	const list = isRecord(raw) && Array.isArray(raw.slots) ? raw.slots : [];
	return list.flatMap((slot): AgentSlot[] =>
		isRecord(slot) && typeof slot.paneId === "string"
			? [{ paneId: slot.paneId, assignedAt: typeof slot.assignedAt === "number" ? slot.assignedAt : 0, ...(typeof slot.taskId === "string" ? { taskId: slot.taskId } : {}), ...(slot.pinned === true ? { pinned: true } : {}) }]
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

export function todoPaneStatePath(dataDir: string): string {
	return join(dashboardDir(dataDir), "todo-pane.json");
}

export function rosterPaneStatePath(dataDir: string): string {
	return join(dashboardDir(dataDir), "roster-pane.json");
}

function paneCommand(view: "session" | "roster" | "agent", ownerPane: string): string[] {
	return [process.execPath, join(extensionPackageRoot(), "bin", "omo-extension.ts"), "dashboard", view, "--owner", ownerPane];
}

/** The bottom strip: split below the session while it still spans the full width, so the strip runs under everything. */
export function todoPaneSpec(ownerPane: string, rows: number): PaneSpec {
	return { title: "OmO Dashboard", command: paneCommand("session", ownerPane), size: "panel", direction: "down", cells: rows };
}

/** The agent column's top pane; agent panes stack below it and it keeps the column when none are running. */
export function rosterPaneSpec(ownerPane: string, columns: number): PaneSpec {
	return { title: "OmO Agents", command: paneCommand("roster", ownerPane), size: "side", direction: "right", cells: columns };
}

export function agentPaneCommand(ownerPane: string): string[] {
	return paneCommand("agent", ownerPane);
}
