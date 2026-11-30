import { existsSync, readFileSync, unwatchFile, watch, watchFile } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isRecord, readJson, writeJsonAtomic } from "../usage/util.ts";
import { dashboardDir } from "./config.ts";
import { sessionIdentityPath } from "../usage/store.ts";

import type { TodoPhase } from "./log.ts";

/** OmO's HUD figures published for native Herdr.app panels. */
export interface HudSnapshot {
	statuses: Record<string, string>;
	goal?: GoalSnapshot;
	sessionId?: string;
	cwd?: string;
	sessionFile?: string;
	lastRunAt?: number;
	memory?: { status?: string; saves?: Array<{ at: number; subject: string }> };
	todos?: TodoPhase[];
	context?: { tokens: number | null; window: number; percent: number | null };
	totals?: { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number; requests?: number; latestCacheHitRate?: number };
	model?: string;
	provider?: string;
	account?: { provider: string; name: string };
	thinking?: string;
	host?: string;
	/** The host's OmO version, shown in the session panel. */
	omoVersion?: string;
	omoUpdateVersion?: string;
	/** Native effective request tier, including a remembered /fast preference. */
	fastMode?: boolean;
	sessionName?: string;
	branch?: string;
	now?: string;
	updatedAt: number;
}

export interface GoalSnapshot {
	objective: string;
	status: string;
	startedAt?: number;
	updatedAt?: number;
	elapsedMs?: number;
	tokensUsed?: number;
}

/** A routing pin is not proof that this session has used that account. */
export function readSessionAccount(dataDir: string, sessionId: string, provider: string | undefined): HudSnapshot["account"] {
	if (!provider) return undefined;
	const raw = readJson<unknown>(sessionIdentityPath(dataDir, sessionId), undefined);
	const selection = isRecord(raw) && isRecord(raw.providers) ? raw.providers[provider] : undefined;
	return isRecord(selection) && typeof selection.lastUsed === "string"
		? { provider, name: selection.lastUsed }
		: undefined;
}

export function goalHudPath(sessionDir: string, sessionId: string): string {
	return join(sessionDir, "extensions", "goal", `${encodeURIComponent(sessionId)}.json`);
}

/** Read the native store, not its lossy footer label. Native times are Unix seconds. */
export function readGoalHud(sessionDir: string | undefined, sessionId: string): GoalSnapshot | undefined {
	if (!sessionDir) return undefined;
	const raw = readJson<unknown>(goalHudPath(sessionDir, sessionId), undefined);
	const goal = isRecord(raw) && isRecord(raw.goal) ? raw.goal : undefined;
	if (!goal || typeof goal.objective !== "string" || typeof goal.status !== "string") return undefined;
	let objective = goal.objective;
	const fullName = `${encodeURIComponent(sessionId)}.objective-full.txt`;
	if (objective.endsWith(`… [truncated; full objective: ${fullName}]`)) {
		try { objective = readFileSync(join(sessionDir, "extensions", "goal", fullName), "utf8"); }
		catch (error) {
			if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
		}
	}
	const seconds = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value * 1_000 : undefined;
	const startedAt = seconds(goal.createdAt);
	const updatedAt = seconds(goal.updatedAt);
	const elapsedMs = seconds(goal.timeUsedSeconds);
	return {
		objective,
		status: goal.status === "active" && typeof goal.continuationStoppedAt === "number" ? "paused" : goal.status,
		...(startedAt !== undefined ? { startedAt } : {}),
		...(updatedAt !== undefined ? { updatedAt } : {}),
		...(elapsedMs !== undefined ? { elapsedMs } : {}),
		...(typeof goal.tokensUsed === "number" && Number.isFinite(goal.tokensUsed) && goal.tokensUsed >= 0 ? { tokensUsed: goal.tokensUsed } : {}),
	};
}

/** Stat watching survives atomic replacements and a goal created after session_start. */
export function followGoalHud(sessionDir: string, sessionId: string, changed: () => void): () => void {
	const path = goalHudPath(sessionDir, sessionId);
	// The native store writes through a rename; a folder watch sees it at once, where stat polling can miss a creation under load.
	if (existsSync(dirname(path))) {
		const name = basename(path);
		const watcher = watch(dirname(path), { persistent: false }, (_event, file) => {
			if (file === null || file === name) changed();
		});
		watcher.on("error", () => watcher.close());
		return () => watcher.close();
	}
	watchFile(path, { persistent: false, interval: 1_000 }, changed);
	return () => unwatchFile(path, changed);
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
