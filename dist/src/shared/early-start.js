/** Marks a module's session_start handler that omo-mods runs before every other module's (see src/index.ts). */
export const EARLY_START = Symbol.for("omo-mods.earlySessionStart");
export function early(handler) {
    Object.defineProperty(handler, EARLY_START, { value: true });
    return handler;
}
export function isEarly(handler) {
    return typeof handler === "function" && handler[EARLY_START] === true;
}
