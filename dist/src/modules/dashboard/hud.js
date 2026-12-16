import { existsSync, readFileSync, statSync, watch } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.js";
import { safeInterval } from "../../shared/timers.js";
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
/** Watches for atomic replacements and creations after session_start without dropping OS watch events under load. */
export function followGoalHud(sessionDir, sessionId, changed, pollMs = 250) {
    const path = goalHudPath(sessionDir, sessionId);
    const stamp = () => {
        try {
            const stat = statSync(path);
            return `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
        }
        catch {
            return "";
        }
    };
    let last = stamp();
    let closed = false;
    const check = () => {
        if (closed)
            return;
        const next = stamp();
        if (next === last)
            return;
        last = next;
        changed();
    };
    let watcher;
    // The native store writes through a rename; a folder watch sees it at once when the OS delivers it,
    // while the unref'd stat fallback catches startup races, missing directories, and dropped events under load.
    if (existsSync(dirname(path))) {
        const name = basename(path);
        try {
            watcher = watch(dirname(path), { persistent: false }, (_event, file) => {
                if (file === null || file === name)
                    check();
            });
            watcher.on("error", () => watcher?.close());
        }
        catch {
            // Fall back to stat polling alone when the OS cannot open a directory watch.
        }
    }
    const timer = safeInterval("dashboard goal watch", check, pollMs);
    return () => {
        closed = true;
        clearInterval(timer);
        watcher?.close();
    };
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
