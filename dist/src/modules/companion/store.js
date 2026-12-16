import { createHash } from "node:crypto";
import { join } from "node:path";
import { isAlertKind } from "../../shared/alerts.js";
import { extensionDataDir } from "../../shared/paths.js";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.js";
const MAX_SUGGESTIONS = 20;
const MAX_SEEN = 64;
export function companionStatePath(agentDir, sessionId) {
    return join(extensionDataDir(agentDir), "companion", `${sessionId.replace(/[^\w.-]/g, "_")}.json`);
}
export function readCompanion(path) {
    const raw = readJson(path, {});
    if (!isRecord(raw))
        return { enabled: false, snoozedUntil: 0, suggestions: [], seen: [] };
    const suggestions = Array.isArray(raw.suggestions) ? raw.suggestions.filter((item) => isRecord(item) && typeof item.id === "string" && typeof item.sessionId === "string" &&
        typeof item.next === "string" && isRecord(item.evidence) &&
        typeof item.evidence.title === "string" && typeof item.evidence.body === "string" &&
        Number.isFinite(item.evidence.at) && typeof item.evidence.kind === "string" && isAlertKind(item.evidence.kind) &&
        (item.evidence.sessionId === undefined || typeof item.evidence.sessionId === "string") &&
        (item.evidence.sessionFile === undefined || typeof item.evidence.sessionFile === "string") &&
        (item.evidence.entryId === undefined || typeof item.evidence.entryId === "string") &&
        (item.evidence.cwd === undefined || typeof item.evidence.cwd === "string") &&
        (item.evidence.link === undefined || typeof item.evidence.link === "string") &&
        (item.command === undefined || typeof item.command === "string")) : [];
    return {
        enabled: raw.enabled === true,
        snoozedUntil: typeof raw.snoozedUntil === "number" && Number.isFinite(raw.snoozedUntil) ? raw.snoozedUntil : 0,
        suggestions: suggestions.slice(-MAX_SUGGESTIONS),
        seen: Array.isArray(raw.seen) ? raw.seen.filter((key) => typeof key === "string").slice(-MAX_SEEN) : [],
    };
}
export function writeCompanion(path, state) {
    writeJsonAtomic(path, state);
}
export function suggest(state, sessionId, alert, next, command) {
    if (!state.enabled)
        return { state };
    const identity = alert.kind === "done" && alert.entryId ? [sessionId, alert.kind, alert.entryId] : [sessionId, alert.kind, alert.title, alert.body];
    const key = createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 20);
    if (state.seen.includes(key))
        return { state };
    const evidence = {
        kind: alert.kind,
        title: alert.title.slice(0, 160),
        body: alert.body.slice(0, 320),
        at: alert.at,
        ...(alert.sessionId ? { sessionId: alert.sessionId } : {}),
        ...(alert.sessionFile ? { sessionFile: alert.sessionFile } : {}),
        ...(alert.entryId ? { entryId: alert.entryId } : {}),
        ...(alert.cwd ? { cwd: alert.cwd } : {}),
        ...(alert.link ? { link: alert.link } : {}),
    };
    const added = { id: key, sessionId, evidence, next, ...(command ? { command } : {}) };
    return {
        added,
        state: {
            ...state,
            seen: [...state.seen, key].slice(-MAX_SEEN),
            suggestions: [...state.suggestions, added].slice(-MAX_SUGGESTIONS),
        },
    };
}
