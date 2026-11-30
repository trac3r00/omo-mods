import { existsSync, readFileSync, unwatchFile, watch, watchFile } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isRecord, readJson, writeJsonAtomic } from "../usage/util.js";
import { dashboardDir } from "./config.js";
import { sessionIdentityPath } from "../usage/store.js";
/** A routing pin is not proof that this session has used that account. */
export function readSessionAccount(dataDir, sessionId, provider) {
    if (!provider)
        return undefined;
    const raw = readJson(sessionIdentityPath(dataDir, sessionId), undefined);
    const selection = isRecord(raw) && isRecord(raw.providers) ? raw.providers[provider] : undefined;
    return isRecord(selection) && typeof selection.lastUsed === "string"
        ? { provider, name: selection.lastUsed }
        : undefined;
}
export function goalHudPath(sessionDir, sessionId) {
    return join(sessionDir, "extensions", "goal", `${encodeURIComponent(sessionId)}.json`);
}
/** Read the native store, not its lossy footer label. Native times are Unix seconds. */
export function readGoalHud(sessionDir, sessionId) {
    if (!sessionDir)
        return undefined;
    const raw = readJson(goalHudPath(sessionDir, sessionId), undefined);
    const goal = isRecord(raw) && isRecord(raw.goal) ? raw.goal : undefined;
    if (!goal || typeof goal.objective !== "string" || typeof goal.status !== "string")
        return undefined;
    let objective = goal.objective;
    const fullName = `${encodeURIComponent(sessionId)}.objective-full.txt`;
    if (objective.endsWith(`… [truncated; full objective: ${fullName}]`)) {
        try {
            objective = readFileSync(join(sessionDir, "extensions", "goal", fullName), "utf8");
        }
        catch (error) {
            if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
                throw error;
        }
    }
    const seconds = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value * 1_000 : undefined;
    const startedAt = seconds(goal.createdAt);
    const updatedAt = seconds(goal.updatedAt);
    const elapsedMs = seconds(goal.timeUsedSeconds);
    return {
        objective,
        status: goal.status === "active" && typeof goal.continuationStoppedAt === "number" ? "paused" : goal.status,
        ...(startedAt !== undefined ? { startedAt } : {}),
        ...(updatedAt !== undefined ? { updatedAt } : {}),
        ...(elapsedMs !== undefined ? { elapsedMs } : {}),
        ...(typeof goal.tokensUsed === "number" && Number.isFinite(goal.tokensUsed) && goal.tokensUsed >= 0 ? { tokensUsed: goal.tokensUsed } : {}),
    };
}
/** Stat watching survives atomic replacements and a goal created after session_start. */
export function followGoalHud(sessionDir, sessionId, changed) {
    const path = goalHudPath(sessionDir, sessionId);
    // The native store writes through a rename; a folder watch sees it at once, where stat polling can miss a creation under load.
    if (existsSync(dirname(path))) {
        const name = basename(path);
        const watcher = watch(dirname(path), { persistent: false }, (_event, file) => {
            if (file === null || file === name)
                changed();
        });
        watcher.on("error", () => watcher.close());
        return () => watcher.close();
    }
    watchFile(path, { persistent: false, interval: 1_000 }, changed);
    return () => unwatchFile(path, changed);
}
function hudPath(dataDir, ownerPane) {
    return join(dashboardDir(dataDir), "hud", `${ownerPane.replace(/[^\w.-]/g, "_")}.json`);
}
export function writeHud(dataDir, ownerPane, hud) {
    writeJsonAtomic(hudPath(dataDir, ownerPane), hud);
}
export function readHud(dataDir, ownerPane) {
    const raw = readJson(hudPath(dataDir, ownerPane), undefined);
    return isRecord(raw) && isRecord(raw.statuses) && typeof raw.updatedAt === "number" ? raw : undefined;
}
