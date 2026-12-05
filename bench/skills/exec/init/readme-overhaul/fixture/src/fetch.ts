import { backoffDelay, type BackoffOptions } from "./backoff.ts";
import { isRetryableStatus } from "./status.ts";

export const DEFAULT_RETRIES = 3;

export interface RetryOptions extends BackoffOptions {
	/** Extra attempts after the first one. */
	retries?: number;
	/** Replaces the global fetch, mostly for tests. */
	fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
	/** Replaces the timer used between attempts, mostly for tests. */
	sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Calls fetch and tries again on network errors and retryable statuses.
 * Returns the first final response, or the last response once retries run out.
 * A network error on the last attempt is thrown.
 */
export async function fetchWithRetry(input: string | URL | Request, init?: RequestInit, options: RetryOptions = {}): Promise<Response> {
	const { retries = DEFAULT_RETRIES, fetch: doFetch = fetch, sleep = wait, ...backoff } = options;
	for (let attempt = 0; ; attempt++) {
		try {
			const response = await doFetch(input, init);
			if (!isRetryableStatus(response.status) || attempt >= retries) return response;
		} catch (error) {
			if (attempt >= retries) throw error;
		}
		await sleep(backoffDelay(attempt, backoff));
	}
}
