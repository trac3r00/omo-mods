export type Sleep = (ms: number) => Promise<void>;

export interface RetryOptions {
	/** Total number of calls, the first one included. */
	attempts?: number;
	/** Wait before the second call; doubles before each following call. */
	baseDelayMs?: number;
	sleep?: Sleep;
}

export const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms / 100));

export async function retry<T>(call: (attempt: number) => Promise<T>, options: RetryOptions = {}): Promise<T> {
	const { attempts = 3, baseDelayMs = 1, sleep = realSleep } = options;
	let delay = baseDelayMs;
	for (let attempt = 1; ; attempt++) {
		try {
			return await call(attempt);
		} catch (error) {
			if (attempt >= attempts) throw error;
			await sleep(delay);
			delay *= 2;
		}
	}
}
