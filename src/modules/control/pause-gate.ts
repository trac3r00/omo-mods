import type { InputEvent } from "@code-yeongyu/senpi";

export const RESUME_NUDGE = "Continue exactly where your last reply was cut off. Do not repeat what you already wrote.";

export type GateMode = "running" | "paused" | "stopped";

export type HeldInput = Pick<InputEvent, "text" | "images">;

export function replayContent({ text, images }: HeldInput) {
	return images?.length ? [{ type: "text" as const, text }, ...images] : text;
}

export type InputDecision = { kind: "pass" } | { kind: "hold" } | { kind: "drop" } | { kind: "resume-then-pass" };

/**
 * paused  - automated inputs (goal/loop continuations, task wakeups) are held and
 *           replayed on resume; the interrupted run gets a "continue" nudge.
 * stopped - automated inputs are dropped; nothing is replayed.
 * In both, anything the user types resumes normally.
 */
export class PauseGate {
	private state: GateMode = "running";
	private held: HeldInput[] = [];
	private interrupted = false;

	get mode(): GateMode {
		return this.state;
	}

	get heldCount(): number {
		return this.held.length;
	}

	pause(wasRunning: boolean): void {
		this.state = "paused";
		this.interrupted ||= wasRunning;
	}

	stop(): void {
		this.state = "stopped";
		this.held = [];
		this.interrupted = false;
	}

	decide(source: "interactive" | "rpc" | "extension" | "session_control", input: HeldInput): InputDecision {
		// External answers belong to the engine's pending question, not a new turn.
		if (source === "session_control" || this.state === "running" || input.text.trimStart().startsWith("/")) return { kind: "pass" };
		if (source !== "extension") return { kind: "resume-then-pass" };
		if (this.state === "stopped") return { kind: "drop" };
		this.held.push(input);
		return { kind: "hold" };
	}

	resume(): HeldInput[] {
		const replay = this.state === "paused" ? this.held : [];
		if (this.state === "paused" && this.interrupted && replay.length === 0) replay.push({ text: RESUME_NUDGE });
		this.state = "running";
		this.held = [];
		this.interrupted = false;
		return replay;
	}

	/** A run that tried to start while paused was cut off, so resuming must nudge it to continue. */
	blockAgentStart(): boolean {
		if (this.state === "paused") this.interrupted = true;
		return this.state !== "running";
	}
}
