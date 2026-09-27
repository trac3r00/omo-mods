export type FailureClass = "account" | "server" | "context" | "other";

// Explicit account signals win over everything; explicit server/transport signals win over the
// vague words below, which also appear in outage texts ("503 upstream account service unavailable").
const ACCOUNT_PATTERN =
	/\b429\b|rate.?limit|too many requests|usage.?limit|quota|resource.?exhausted|insufficient|credit|billing|payment|\b40[123]\b|unauthori[sz]ed|forbidden|invalid[^\n]{0,20}(api.?key|token|credential)|token[^\n]{0,20}expired|limit reached|spend.?limit|not entitled|does not support this model/i;

const VAGUE_ACCOUNT_PATTERN = /oauth|account|subscription|exceeded/i;

const CONTEXT_PATTERN = /context.?(length|window|overflow)|prompt is too long|maximum context|too many tokens/i;

// WebSocket close codes 1008/1009 are request-policy rejections, not outages.
const SERVER_PATTERN =
	/\b5\d\d\b|overloaded|internal server error|bad gateway|service unavailable|gateway time-?out|upstream|server.?error|temporarily unavailable|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|network error|fetch failed|connection (reset|closed|refused)|idle timeout waiting for provider stream|provider stream (start timed out|stalled)|websocket (closed(?![^\n]{0,12}\b100[89]\b)|error|connect(ion)? timeout|liveness timeout)|request timed out/i;

/**
 * Account-scoped failures (quota, auth, billing) are the native pool's and the
 * fallback chain's job. Server-side failures are not fixed by another account or
 * model, so switching would only throw away the prompt cache.
 */
export interface ErrorPatterns {
	server: string[];
	account: string[];
}

export function compilePattern(source: string): RegExp {
	try {
		return new RegExp(source, "i");
	} catch (error) {
		throw new Error(`not a valid pattern: ${error instanceof Error ? error.message : String(error)}`);
	}
}

function matchesAny(sources: readonly string[] | undefined, text: string): boolean {
	return (sources ?? []).some((source) => {
		try {
			return compilePattern(source).test(text);
		} catch {
			return false;
		}
	});
}

export function classifyFailure(errorMessage: string | undefined, custom?: Partial<ErrorPatterns>): FailureClass {
	if (!errorMessage) return "other";
	if (matchesAny(custom?.account, errorMessage)) return "account";
	if (matchesAny(custom?.server, errorMessage)) return "server";
	if (CONTEXT_PATTERN.test(errorMessage)) return "context";
	if (ACCOUNT_PATTERN.test(errorMessage)) return "account";
	if (SERVER_PATTERN.test(errorMessage)) return "server";
	if (VAGUE_ACCOUNT_PATTERN.test(errorMessage)) return "account";
	return "other";
}

export const TURN_RETRY_SUPPRESSION_PREFIX = "senpi:no-turn-retry:";

export function pausedErrorMessage(original: string): string {
	const detail = original.replace(/\s+/g, " ").trim().slice(0, 240);
	return `${TURN_RETRY_SUPPRESSION_PREFIX} Paused by omo-extension: the provider reported a server-side error (${detail}). Not switching account or model, so your cache stays warm. Send a message to retry.`;
}
