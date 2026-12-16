import { join } from "node:path";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.ts";
import type { StallAction } from "./stall.ts";

/** What the stuck-turn watchdog sees right now, published per session so a Herdr pane can show it live. */
export interface WatchdogState {
	minutes: number;
	action: StallAction;
	mode: "running" | "paused" | "stopped";
	busy: boolean;
	lastProgressAt: number;
	inTool: boolean;
	stalled: boolean;
	retries: number;
	timer?: { deadline: number; action: string };
	updatedAt: number;
}

export function watchdogStatePath(dataDir: string, sessionId: string): string {
	return join(dataDir, "control", "watchdog", `${sessionId.replace(/[^\w.-]/g, "_")}.json`);
}

export function writeWatchdogState(dataDir: string, sessionId: string, state: WatchdogState): void {
	writeJsonAtomic(watchdogStatePath(dataDir, sessionId), state);
}

export function readWatchdogState(dataDir: string, sessionId: string): WatchdogState | undefined {
	const raw = readJson<unknown>(watchdogStatePath(dataDir, sessionId), undefined);
	if (!isRecord(raw) || typeof raw.minutes !== "number" || typeof raw.updatedAt !== "number") return undefined;
	return raw as unknown as WatchdogState;
}
