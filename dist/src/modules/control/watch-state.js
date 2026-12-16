import { join } from "node:path";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.js";
export function watchdogStatePath(dataDir, sessionId) {
    return join(dataDir, "control", "watchdog", `${sessionId.replace(/[^\w.-]/g, "_")}.json`);
}
export function writeWatchdogState(dataDir, sessionId, state) {
    writeJsonAtomic(watchdogStatePath(dataDir, sessionId), state);
}
export function readWatchdogState(dataDir, sessionId) {
    const raw = readJson(watchdogStatePath(dataDir, sessionId), undefined);
    if (!isRecord(raw) || typeof raw.minutes !== "number" || typeof raw.updatedAt !== "number")
        return undefined;
    return raw;
}
