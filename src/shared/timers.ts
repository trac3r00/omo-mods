/**
 * Extensions share OmO's process. A timer callback that throws (or rejects) runs
 * outside the engine's handler try/catch and can take the whole session down, so
 * every background callback in this package goes through these wrappers: failures
 * are reported to one sink (the health registry) and the session keeps running.
 */
export type ErrorSink = (scope: string, error: unknown) => void;

let sink: ErrorSink = () => undefined;

export function setBackgroundErrorSink(next: ErrorSink): void {
	sink = next;
}

function report(scope: string, error: unknown): void {
	try {
		sink(scope, error);
	} catch {
		// The sink is the last line of defence; nothing left to report to.
	}
}

export function guarded(scope: string, fn: () => unknown): () => void {
	return () => {
		try {
			const result = fn();
			if (result instanceof Promise) result.catch((error: unknown) => report(scope, error));
		} catch (error) {
			report(scope, error);
		}
	};
}

export function safeInterval(scope: string, fn: () => unknown, ms: number): ReturnType<typeof setInterval> {
	const timer = setInterval(guarded(scope, fn), ms);
	timer.unref?.();
	return timer;
}

export function safeTimeout(scope: string, fn: () => unknown, ms: number): ReturnType<typeof setTimeout> {
	const timer = setTimeout(guarded(scope, fn), ms);
	timer.unref?.();
	return timer;
}
