export interface NowInput {
	readonly busy: boolean;
	readonly tool?: string;
	readonly toolStartedAt?: number;
	readonly subagents: number;
	readonly jobs: number;
	readonly paused?: boolean;
	readonly waitingForUser?: boolean;
	readonly now: number;
}

/** One plain-language summary of the main session and its background work. */
export function nowLine(input: NowInput): string {
	const status = input.paused
		? "paused"
		: input.waitingForUser
			? "waiting for your answer"
			: input.tool
				? `running ${input.tool}${input.toolStartedAt === undefined ? "" : ` ${Math.floor(Math.max(0, input.now - input.toolStartedAt) / 1_000)}s`}`
				: input.busy
					? "thinking"
					: "idle - your turn";
	const subagents = input.subagents > 0 ? ` · ${input.subagents} subagent${input.subagents === 1 ? "" : "s"}` : "";
	const jobs = input.jobs > 0 ? ` · ${input.jobs} background job${input.jobs === 1 ? "" : "s"}` : "";
	return `${status}${subagents}${jobs}`;
}
