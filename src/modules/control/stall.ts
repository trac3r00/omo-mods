export type StallAction = "notify" | "retry";

export interface StallConfig {
	minutes: number;
	action: StallAction;
}

export const DEFAULT_STALL: StallConfig = { minutes: 10, action: "notify" };

export const SILENT_TOOL_LIMIT_MULTIPLIER = 3;

export interface Stall {
	silentMs: number;
	inTool: boolean;
}

export class StallWatch {
	private busy = false;
	private tools = 0;
	private last = 0;
	private fired = false;

	start(now: number): void {
		this.busy = true;
		this.tools = 0;
		this.last = now;
		this.fired = false;
	}

	progress(now: number): void {
		this.last = now;
		this.fired = false;
	}

	toolStart(now: number): void {
		this.tools++;
		this.progress(now);
	}

	toolEnd(now: number): void {
		this.tools = Math.max(0, this.tools - 1);
		this.progress(now);
	}

	settle(): void {
		this.busy = false;
		this.tools = 0;
	}

	snapshot(now: number): { busy: boolean; silentMs: number; inTool: boolean; fired: boolean } {
		return { busy: this.busy, silentMs: this.busy ? now - this.last : 0, inTool: this.tools > 0, fired: this.fired };
	}

	/** Reports a stall once per silent stretch; any progress re-arms it. */
	check(now: number, minutes: number): Stall | undefined {
		if (!this.busy || this.fired || minutes <= 0) return undefined;
		const silentMs = now - this.last;
		const limit = minutes * 60_000 * (this.tools > 0 ? SILENT_TOOL_LIMIT_MULTIPLIER : 1);
		if (silentMs < limit) return undefined;
		this.fired = true;
		return { silentMs, inTool: this.tools > 0 };
	}
}

export function parseStallArgs(words: readonly string[], current: StallConfig): StallConfig {
	let next = { ...current };
	for (const word of words) {
		if (word === "off") next = { ...next, minutes: 0 };
		else if (word === "notify" || word === "retry") next = { ...next, action: word };
		else {
			const match = /^(\d+)(m|min)?$/.exec(word);
			if (!match) throw new Error("usage: /watchdog [<minutes>m] [notify|retry] | off");
			next = { ...next, minutes: Number(match[1]) };
		}
	}
	return next;
}
