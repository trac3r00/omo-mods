import { mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { extensionPackageRoot, resolveAgentDir } from "../../shared/paths.js";
import { isRecord, readJson, writeJsonAtomic } from "../usage/util.js";
import { dashboardSize } from "./autosize.js";
import { isJob } from "./jobs.js";
export const SIZE_LIMITS = { columnWidth: [40, 160], stripHeight: [8, 30] };
const DEFAULTS = { todoPane: true, actionsPane: false, subagentPane: true, maxAgentPanes: 6, columnWidth: "auto", stripHeight: "auto", quotaMode: "used", hud: "pane", mouse: false, bottomRow: "one" };
export const MAX_AGENT_PANES = 8;
function clampSize(key, value) {
    const [min, max] = SIZE_LIMITS[key];
    return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : "auto";
}
export function startSize(config, key, area) {
    return dashboardSize(area, config[key], key === "columnWidth" ? "width" : "height");
}
export function dashboardDir(dataDir) {
    return join(dataDir, "dashboard");
}
export function clampPanes(value) {
    return Math.min(MAX_AGENT_PANES, Math.max(1, Math.round(value)));
}
export function readDashboardConfig(dataDir) {
    const raw = readJson(join(dashboardDir(dataDir), "config.json"), {});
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
export function writeDashboardConfig(dataDir, patch) {
    const next = { ...readDashboardConfig(dataDir), ...patch };
    next.maxAgentPanes = clampPanes(next.maxAgentPanes);
    next.columnWidth = clampSize("columnWidth", next.columnWidth);
    next.stripHeight = clampSize("stripHeight", next.stripHeight);
    writeJsonAtomic(join(dashboardDir(dataDir), "config.json"), next);
    return next;
}
const safe = (ownerPane) => ownerPane.replace(/[^\w.-]/g, "_");
function ownerPath(dataDir, ownerPane) {
    return join(dashboardDir(dataDir), "owners", `${safe(ownerPane)}.json`);
}
export function writeOwner(dataDir, ownerPane, owner) {
    writeJsonAtomic(ownerPath(dataDir, ownerPane), owner);
}
export function readOwner(dataDir, ownerPane) {
    const raw = readJson(ownerPath(dataDir, ownerPane), undefined);
    if (!isRecord(raw) || typeof raw.sessionId !== "string" || typeof raw.pid !== "number")
        return undefined;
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
export function slotsPath(dataDir, ownerPane) {
    return join(dashboardDir(dataDir), "agents", `${safe(ownerPane)}.json`);
}
export function jobsPath(dataDir, ownerPane) {
    return join(dashboardDir(dataDir), "jobs", `${safe(ownerPane)}.json`);
}
export function readSlots(dataDir, ownerPane) {
    const raw = readJson(slotsPath(dataDir, ownerPane), undefined);
    const list = isRecord(raw) && Array.isArray(raw.slots) ? raw.slots : [];
    return list.flatMap((slot) => isRecord(slot) && typeof slot.paneId === "string"
        ? [{ paneId: slot.paneId, assignedAt: typeof slot.assignedAt === "number" ? slot.assignedAt : 0, ...(typeof slot.tabId === "string" ? { tabId: slot.tabId } : {}), ...(typeof slot.taskId === "string" ? { taskId: slot.taskId } : {}), ...(slot.pinned === true ? { pinned: true } : {}), ...(isJob(slot.job) ? { job: slot.job } : {}) }]
        : []);
}
export function writeSlots(dataDir, ownerPane, slots) {
    writeJsonAtomic(slotsPath(dataDir, ownerPane), { slots });
}
/**
 * Serialises read-modify-write of one owner's slots: OmO's tiler and the roster pane (reopening an
 * agent on click) both change them. A lock older than 15s belongs to a crashed writer and is taken over.
 */
export async function withSlotsLock(dataDir, ownerPane, work, waitMs = 5_000) {
    const lock = `${slotsPath(dataDir, ownerPane)}.lock`;
    mkdirSync(dirname(lock), { recursive: true });
    const until = Date.now() + waitMs;
    for (;;) {
        try {
            mkdirSync(lock);
            break;
        }
        catch (error) {
            if (!(isRecord(error) && error.code === "EEXIST"))
                throw error;
            const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
            if (age > 15_000)
                rmSync(lock, { recursive: true, force: true });
            else if (Date.now() > until)
                throw new Error("the agent pane list is busy; try again");
            else
                await new Promise((resolve) => setTimeout(resolve, 50));
        }
    }
    try {
        return await work();
    }
    finally {
        rmSync(lock, { recursive: true, force: true });
    }
}
/** The one-pane bottom row (`bottomRow: one`): Todo, Session and Quota in a single pane. */
export function todoPaneStatePath(dataDir) {
    return join(dashboardDir(dataDir), "todo-pane.json");
}
export function hudPaneStatePath(dataDir, part) {
    return join(dashboardDir(dataDir), `hud-${part}-pane.json`);
}
export function rosterPaneStatePath(dataDir) {
    return join(dashboardDir(dataDir), "roster-pane.json");
}
export function clockPaneStatePath(dataDir) {
    return join(dashboardDir(dataDir), "clock-pane.json");
}
export function actionsPaneStatePath(dataDir) {
    return join(dashboardDir(dataDir), "actions-pane.json");
}
function paneCommand(view, ownerPane) {
    return [process.execPath, join(extensionPackageRoot(), "bin", "omo-mods.ts"), "dashboard", view, "--owner", ownerPane, "--agent-dir", resolveAgentDir()];
}
/** Starting widths of the Session and Quota HUDs (borders included); each pane then sizes itself to its content. */
export const HUD_START = { stats: 62, quota: 75 };
/**
 * The bottom row's first pane, the Todo HUD: split below the session while it still spans the full
 * width, so the row runs under everything. The Session and Quota HUDs are split off to its right.
 */
export function todoPaneSpec(ownerPane, rows) {
    return { title: "OmO Todo", command: paneCommand("todo", ownerPane), size: "panel", direction: "down", cells: rows };
}
/** The whole bottom row as one pane, split below the session like the Todo pane. */
export function stripPaneSpec(ownerPane, rows) {
    return { title: "OmO HUD", command: paneCommand("session", ownerPane), size: "panel", direction: "down", cells: rows };
}
/** The Session or Quota HUD, split to the right of `from` (the Todo pane, then the Session pane). */
export function hudPaneSpec(part, ownerPane, from, columns) {
    return { title: part === "stats" ? "OmO Session" : "OmO Quota", command: paneCommand(part, ownerPane), size: "side", direction: "right", from, cells: columns };
}
/** Rows the clock pane keeps on top of the agent column: five content rows (time, date, model, session, last run) and its two borders. */
export const CLOCK_ROWS = 8;
/**
 * The agent column's top pane, opened first so the column starts with it: time, date, zone and the
 * main model. Herdr splits only right and down, so the roster is split below it rather than it above the roster.
 */
export function clockPaneSpec(ownerPane, columns) {
    return { title: "OmO Clock", command: paneCommand("clock", ownerPane), size: "side", direction: "right", cells: columns };
}
/** The roster, split below the clock pane (which keeps `CLOCK_ROWS` of `columnRows`); agent panes stack below it. */
export function rosterPaneSpec(ownerPane, clockPane, columnRows) {
    const ratio = Math.min(0.95, Math.max(0.5, 1 - CLOCK_ROWS / Math.max(1, columnRows)));
    return { title: "OmO Agents", command: paneCommand("roster", ownerPane), size: "panel", direction: "down", from: clockPane, ratio };
}
/** The OmO Actions pane, split below the roster in the same column. */
export function actionsPaneSpec(ownerPane, rosterPane) {
    return { title: "OmO Actions", command: paneCommand("actions", ownerPane), size: "panel", direction: "down", from: rosterPane, ratio: 0.42 };
}
export function agentPaneCommand(ownerPane) {
    return paneCommand("agent", ownerPane);
}
/**
 * The roster copy beside an agent's work in its tab: a pane lives in one tab only, so each agent tab
 * gets its own navigator to go back to OmO's tab or on to another agent's.
 */
export function navigatorPaneSpec(ownerPane, agentPane, columns) {
    return { title: "OmO Agents", command: [...paneCommand("roster", ownerPane), "--nav"], size: "side", direction: "right", from: agentPane, cells: columns };
}
