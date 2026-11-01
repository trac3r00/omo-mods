/** Marks a module's session_start handler that omo-mods runs before every other module's (see src/index.ts). */
export const EARLY_START = Symbol.for("omo-mods.earlySessionStart");

export function early<T extends (...args: never[]) => unknown>(handler: T): T {
	Object.defineProperty(handler, EARLY_START, { value: true });
	return handler;
}

export function isEarly(handler: unknown): boolean {
	return typeof handler === "function" && (handler as unknown as Record<symbol, unknown>)[EARLY_START] === true;
}
