import { join } from "node:path";
import { homedir } from "node:os";
import { color as c, truncateToWidth } from "../../shared/ansi.ts";
import { isRecord, readJson, writeJsonAtomic } from "../usage/util.ts";
import { dashboardDir } from "./config.ts";

/** Statuses that need eyes in the input area stay in OmO's footer; everything else moves to the Todo pane. */
export const FOOTER_STATUS_KEYS = new Set(["omo-mods.control", "aside"]);
/** Shown in their own pane sections, so the pane's status line skips them. */
export const SECTION_STATUS_KEYS = new Set(["memory", "omo-mods.usage"]);

/** OmO's own HUD figures, taken from inside OmO so the pane shows exactly what the footer would. */
export interface HudSnapshot {
	statuses: Record<string, string>;
	context?: { tokens: number | null; window: number; percent: number | null };
	totals?: { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number; latestCacheHitRate?: number };
	model?: string;
	provider?: string;
	/** The host's OmO version, shown on the Clock pane. */
	omoVersion?: string;
	omoUpdateVersion?: string;
	/** Native effective request tier, including a remembered /fast preference. */
	fastMode?: boolean;
	sessionName?: string;
	branch?: string;
	now?: string;
	updatedAt: number;
}

function hudPath(dataDir: string, ownerPane: string): string {
	return join(dashboardDir(dataDir), "hud", `${ownerPane.replace(/[^\w.-]/g, "_")}.json`);
}

export function writeHud(dataDir: string, ownerPane: string, hud: HudSnapshot): void {
	writeJsonAtomic(hudPath(dataDir, ownerPane), hud);
}

export function readHud(dataDir: string, ownerPane: string): HudSnapshot | undefined {
	const raw = readJson<unknown>(hudPath(dataDir, ownerPane), undefined);
	return isRecord(raw) && isRecord(raw.statuses) && typeof raw.updatedAt === "number" ? (raw as unknown as HudSnapshot) : undefined;
}

const trim1 = (value: number): string => {
	const fixed = value.toFixed(1);
	return fixed.endsWith(".0") ? fixed.slice(0, -2) : fixed;
};

/** OmO's footer token format (1.2K, 549K, 1M, 12M), so the pane reads exactly like the HUD it replaces. */
export function formatCompactTokens(count: number): string {
	const n = Math.round(count);
	if (n < 1_000) return n.toString();
	if (n < 10_000) return `${trim1(n / 1_000)}K`;
	if (n < 1_000_000) return `${Math.round(n / 1_000)}K`;
	if (n < 10_000_000) return `${trim1(n / 1_000_000)}M`;
	if (n < 1_000_000_000) return `${Math.round(n / 1_000_000)}M`;
	if (n < 10_000_000_000) return `${trim1(n / 1_000_000_000)}B`;
	return `${Math.round(n / 1_000_000_000)}B`;
}

export function contextText(context: NonNullable<HudSnapshot["context"]>): string {
	const tokens = context.tokens === null ? "?" : formatCompactTokens(context.tokens);
	return `${tokens}/${formatCompactTokens(context.window)} (${context.percent === null ? "?" : `${context.percent.toFixed(1)}%`})`;
}

export function tildePath(path: string): string {
	const home = homedir();
	return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

/**
 * The one line OmO keeps while its HUD lives in the strip: how full the context is, which model, and
 * only the statuses that need attention right there (pause, timer, Aside). Place and branch are in the strip.
 */
export function slimFooterLine(input: { cwd: string; branch?: string; model?: string; context?: HudSnapshot["context"]; statuses: ReadonlyMap<string, string> }, width: number): string {
	const ctx = input.context;
	const ctxText = ctx ? contextText(ctx) : "";
	const ctxColored = ctx?.percent != null && ctx.percent > 90 ? c.bad(ctxText) : ctx?.percent != null && ctx.percent > 70 ? c.warn(ctxText) : c.dim(ctxText);
	const attention = [...input.statuses].filter(([key]) => FOOTER_STATUS_KEYS.has(key)).map(([, text]) => text.replace(/[\r\n]+/g, " ")).join("  ");
	// Context and model live in the strip; a nearly full context still warns here, where you type.
	const urgent = ctx?.percent != null && ctx.percent > 90 ? ctxColored : "";
	return truncateToWidth([urgent, attention].filter(Boolean).join("  "), width);
}

const MEMORY_REPO = (agentId: string): string => join(homedir(), ".omo", "memory", "agents", agentId, "repo");

/** The memory agent named in OmO's `mem:<agent> …` status, whose git repo holds the saved notes. */
export function memoryRepoFromStatus(status: string | undefined): string | undefined {
	const agent = status ? /mem:(\S+)/.exec(status)?.[1] : undefined;
	return agent && /^[\w.-]+$/.test(agent) ? MEMORY_REPO(agent) : undefined;
}

export function parseMemoryLog(stdout: string): Array<{ at: number; subject: string }> {
	return stdout
		.split("\n")
		.map((line) => line.split("\t"))
		.filter((parts): parts is [string, string] => parts.length >= 2 && /^\d+$/.test(parts[0] ?? ""))
		.map(([at, subject]) => ({ at: Number(at) * 1_000, subject }));
}
