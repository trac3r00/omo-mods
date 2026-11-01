import { health } from "./health.js";
export const ALERT_KINDS = ["blocked", "done", "paused", "stopped", "switch", "stall", "freeze", "incident", "cap", "backlog", "busy", "idle", "window", "test"];
const listeners = new Set();
export function isAlertKind(value) {
    return ALERT_KINDS.includes(value);
}
export function onAlert(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
export function emitAlert(alert) {
    const full = { ...alert, at: Date.now() };
    for (const listener of listeners) {
        try {
            listener(full);
        }
        catch (error) {
            health.recordError(`alert ${alert.kind}`, error);
        }
    }
}
