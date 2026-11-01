import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { checkOmoUpdate } from "./omo-update.js";
import { extensionStateDir, omoVersion } from "./paths.js";
const REFRESH_MS = 60 * 60_000;
const DISPLAY_MS = 24 * 60 * 60_000;
const RETRY_MS = 30_000;
const inflight = new Map();
const lastAttempt = new Map();
/** One cache per running version: sessions launched on different OmO versions must not overwrite each other's update check. */
export function versionCachePath(current = omoVersion()) {
    return join(extensionStateDir(), current ? `version-${current.replace(/[^\w.-]/g, "_")}.json` : "version.json");
}
function readCache(path) {
    try {
        const raw = JSON.parse(readFileSync(path, "utf8"));
        if (typeof raw !== "object" || raw === null || !("current" in raw) || !("checkedAt" in raw))
            return undefined;
        const value = raw;
        if (typeof value.current !== "string" || typeof value.checkedAt !== "number")
            return undefined;
        const cached = raw;
        return cached;
    }
    catch {
        return undefined;
    }
}
function writeCache(path, info) {
    mkdirSync(dirname(path), { recursive: true });
    const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temp, JSON.stringify(info), { mode: 0o600 });
    renameSync(temp, path);
}
/** The current version is always read fresh; an advertised update is shown only while its check is a day old. */
export function readOmoVersionInfo(now = Date.now(), cachePath = versionCachePath()) {
    const current = omoVersion();
    if (!current)
        return {};
    const cached = readCache(cachePath);
    if (cached && cached.current === current && now - cached.checkedAt <= DISPLAY_MS) {
        return {
            current,
            ...(cached.available ? { available: cached.available } : {}),
            checkedAt: cached.checkedAt,
            ...(cached.source ? { source: cached.source } : {}),
        };
    }
    return { current };
}
/**
 * One shared check per machine. Every session start calls this after `/reload`; a fresh cache makes
 * it a file read, and a failed source is retried later instead of freezing an empty answer for an hour.
 */
export async function refreshOmoVersionInfo(options = {}) {
    const current = omoVersion();
    if (!current)
        return {};
    const now = options.now ?? Date.now();
    const cachePath = options.cachePath ?? versionCachePath();
    const cached = readCache(cachePath);
    if (!options.force && cached?.current === current && now - cached.checkedAt < REFRESH_MS) {
        return { current, ...(cached.available ? { available: cached.available } : {}), checkedAt: cached.checkedAt, ...(cached.source ? { source: cached.source } : {}) };
    }
    const running = inflight.get(cachePath);
    if (running)
        return running;
    const attemptedAt = lastAttempt.get(cachePath) ?? Number.NEGATIVE_INFINITY;
    if (!options.force && now - attemptedAt < RETRY_MS)
        return readOmoVersionInfo(now, cachePath);
    lastAttempt.set(cachePath, now);
    const started = (async () => {
        try {
            const result = await (options.check ?? checkOmoUpdate)(current);
            if (result.source === "none")
                return { current };
            const info = {
                current,
                checkedAt: now,
                source: result.source,
                ...(result.available ? { available: result.available } : {}),
            };
            writeCache(cachePath, info);
            return info;
        }
        catch {
            return { current };
        }
        finally {
            inflight.delete(cachePath);
        }
    })();
    inflight.set(cachePath, started);
    return started;
}
export function omoVersionLabel(info) {
    if (!info.current)
        return undefined;
    return `OmO ${info.current}${info.available ? ` (available ${info.available})` : ""}`;
}
