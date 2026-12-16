import { join } from "node:path";
import { color } from "../../shared/ansi.ts";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.ts";
import { formatRemaining, formatWallClock } from "./duration.ts";

export type TimerAction = "stop" | "pause" | "handoff";

export interface TimerState {
	sessionId: string;
	pid: number;
	startedAt: number;
	deadline: number;
	action: TimerAction;
	firedAt?: number;
	automationId?: string;
}

export function timerPath(dataDir: string): string {
	return join(dataDir, "control", "timer.json");
}

export function readTimer(path: string): TimerState | undefined {
	const raw = readJson<unknown>(path, undefined);
	if (
		!isRecord(raw) ||
		typeof raw.deadline !== "number" ||
		typeof raw.startedAt !== "number" ||
		typeof raw.sessionId !== "string"
	) return undefined;
	return raw as unknown as TimerState;
}

export function writeTimer(path: string, state: TimerState | undefined): void {
	writeJsonAtomic(path, state ?? {});
}

export function isDue(state: TimerState, now: number): boolean {
	return state.firedAt === undefined && now >= state.deadline;
}

export function renderTimer(state: TimerState | undefined, now: number, width: number): string[] {
	const { accent, dim, bold } = color;
	if (!state) return [` ${accent("◆")} ${bold("OmO Timer")}`, dim("   no timer running - /timer 25m to start one")];
	const total = Math.max(1, state.deadline - state.startedAt);
	const left = state.deadline - now;
	const barWidth = Math.max(10, Math.min(48, width - 6));
	const done = Math.round(Math.min(1, Math.max(0, (now - state.startedAt) / total)) * barWidth);
	const verb = state.action === "pause" ? "pauses" : state.action === "handoff" ? "hands off" : "stops";
	return [
		` ${accent("◆")} ${bold("OmO Timer")}  ${dim(`now ${formatWallClock(now, now)}`)}`,
		"",
		state.firedAt !== undefined
			? `   ${color.warn(bold(`${state.action === "pause" ? "Paused" : state.action === "handoff" ? "Handoff requested" : "Stopped"} at ${formatWallClock(state.firedAt, now)}`))}`
			: `   ${bold(formatRemaining(left))}  ${dim(`left · OmO ${verb} at ${formatWallClock(state.deadline, now)}`)}`,
		`   ${color.teal("█".repeat(done))}${color.faint("░".repeat(barWidth - done))}`,
		"",
		dim("   /timer off to cancel · q closes this pane"),
	];
}
