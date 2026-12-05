export interface BackoffOptions {
	/** Delay before the first retry, in milliseconds. */
	baseMs?: number;
	/** Upper bound for any single delay, in milliseconds. */
	maxMs?: number;
}

/** Delay before retry number `attempt` (0-based): baseMs * 2^attempt, capped at maxMs. */
export function backoffDelay(attempt: number, { baseMs = 100, maxMs = 2000 }: BackoffOptions = {}): number {
	return Math.min(maxMs, baseMs * 2 ** attempt);
}
