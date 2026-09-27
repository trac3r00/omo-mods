import { join } from "node:path";
import { homedir } from "node:os";
import { color as c, truncateToWidth, visibleWidth } from "../../shared/ansi.js";
import { isRecord, readJson, writeJsonAtomic } from "../usage/util.js";
import { dashboardDir } from "./config.js";
/** Statuses that need eyes in the input area stay in OmO's footer; everything else moves to the Todo pane. */
export const FOOTER_STATUS_KEYS = new Set(["omo-extension.control", "aside"]);
/** Shown in their own pane sections, so the pane's status line skips them. */
export const SECTION_STATUS_KEYS = new Set(["memory", "omo-extension.usage"]);
function hudPath(dataDir, ownerPane) {
    return join(dashboardDir(dataDir), "hud", `${ownerPane.replace(/[^\w.-]/g, "_")}.json`);
}
export function writeHud(dataDir, ownerPane, hud) {
    writeJsonAtomic(hudPath(dataDir, ownerPane), hud);
}
export function readHud(dataDir, ownerPane) {
    const raw = readJson(hudPath(dataDir, ownerPane), undefined);
    return isRecord(raw) && isRecord(raw.statuses) && typeof raw.updatedAt === "number" ? raw : undefined;
}
const trim1 = (value) => {
    const fixed = value.toFixed(1);
    return fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed;
};
/** OmO's footer token format (1.2K, 549K, 1M, 12M), so the pane reads exactly like the HUD it replaces. */
export function formatCompactTokens(count) {
    const n = Math.round(count);
    if (n < 1_000)
        return n.toString();
    if (n < 10_000)
        return `${trim1(n / 1_000)}K`;
    if (n < 1_000_000)
        return `${Math.round(n / 1_000)}K`;
    if (n < 10_000_000)
        return `${trim1(n / 1_000_000)}M`;
    if (n < 1_000_000_000)
        return `${Math.round(n / 1_000_000)}M`;
    if (n < 10_000_000_000)
        return `${trim1(n / 1_000_000_000)}B`;
    return `${Math.round(n / 1_000_000_000)}B`;
}
export function contextText(context) {
    const tokens = context.tokens === null ? "?" : formatCompactTokens(context.tokens);
    return `${tokens}/${formatCompactTokens(context.window)} (${context.percent === null ? "?" : `${context.percent.toFixed(1)}%`})`;
}
function tildePath(path) {
    const home = homedir();
    return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}
/**
 * The one line OmO keeps while its HUD lives in the Todo pane: where you are, which model, how
 * full the context is, and only the statuses that need attention right there (pause, timer, Aside).
 */
export function slimFooterLine(input, width) {
    const ctx = input.context;
    const ctxText = ctx ? contextText(ctx) : "";
    const ctxColored = ctx?.percent != null && ctx.percent > 90 ? c.bad(ctxText) : ctx?.percent != null && ctx.percent > 70 ? c.warn(ctxText) : c.dim(ctxText);
    const left = [c.accent(tildePath(input.cwd)), input.branch ? c.warn(input.branch) : "", ctxText ? ctxColored : ""].filter(Boolean).join(c.faint(" • "));
    const attention = [...input.statuses].filter(([key]) => FOOTER_STATUS_KEYS.has(key)).map(([, text]) => text.replace(/[\r\n]+/g, " ")).join("  ");
    const right = `${attention ? `${attention}  ` : ""}${c.faint("HUD ▸ Todo pane")}  ${c.accent(input.model ?? "")}`;
    const gap = Math.max(1, width - visibleWidth(left) - visibleWidth(right));
    return truncateToWidth(`${left}${" ".repeat(gap)}${right}`, width);
}
const MEMORY_REPO = (agentId) => join(homedir(), ".omo", "memory", "agents", agentId, "repo");
/** The memory agent named in OmO's `mem:<agent> …` status, whose git repo holds the saved notes. */
export function memoryRepoFromStatus(status) {
    const agent = status ? /mem:(\S+)/.exec(status)?.[1] : undefined;
    return agent && /^[\w.-]+$/.test(agent) ? MEMORY_REPO(agent) : undefined;
}
export function parseMemoryLog(stdout) {
    return stdout
        .split("\n")
        .map((line) => line.split("\t"))
        .filter((parts) => parts.length >= 2 && /^\d+$/.test(parts[0] ?? ""))
        .map(([at, subject]) => ({ at: Number(at) * 1_000, subject }));
}
