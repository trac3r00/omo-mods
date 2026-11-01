import { basename, join } from "node:path";
import { readJson, writeJsonAtomic } from "../usage/util.js";
import { configPath, readRunnerConfig } from "./config.js";
import { readSpaces, spacesPath } from "./launch.js";
import { probeAll } from "./remote.js";
const HANDOFF_WINDOW_MS = 48 * 3_600_000;
const MAX_HANDOFFS = 6;
const PROBE_EVERY_MS = 30_000;
export function statusCachePath(dataDir) {
    return join(dataDir, "runner", "status.json");
}
export function writeStatusCache(dataDir, statuses, at = Date.now()) {
    writeJsonAtomic(statusCachePath(dataDir), { at, statuses });
}
function readStatusCache(dataDir) {
    const raw = readJson(statusCachePath(dataDir), {});
    return typeof raw.at === "number" && Array.isArray(raw.statuses) ? { at: raw.at, statuses: raw.statuses } : undefined;
}
/** The newest handoffs of the last two days, each matched to its runner session by id, else by its repository folder. */
export function handoffRows(spaces, statuses, now) {
    const rows = [];
    const seen = new Set();
    for (const space of [...spaces].sort((a, b) => b.openedAt - a.openedAt)) {
        if (now - space.openedAt > HANDOFF_WINDOW_MS || rows.length >= MAX_HANDOFFS)
            break;
        const status = statuses.find((s) => s.runner.name === space.runner);
        const sessions = status?.sessions ?? [];
        const session = space.sessionId
            ? sessions.find((s) => s.id === space.sessionId)
            : sessions.filter((s) => s.cwd === space.remoteDir).sort((a, b) => b.lastAt - a.lastAt)[0];
        const key = session ? `${space.runner}:${session.id}` : `${space.runner}:${space.remoteDir}`;
        if (seen.has(key))
            continue;
        seen.add(key);
        rows.push({
            runner: space.runner,
            repo: basename(space.remoteDir),
            title: session?.title ?? "",
            up: status?.up ?? false,
            live: session?.live ?? false,
            ...(session?.workflow ? { workflow: session.workflow } : {}),
            ...(session?.todo ? { todo: session.todo } : {}),
            lastAt: session?.lastAt ?? space.openedAt,
        });
    }
    return rows;
}
/**
 * Keeps the handoff rows current for a pane: the probe runs over ssh in the background, at most every
 * PROBE_EVERY_MS across every pane on this machine (they share the status cache), and only while there are handoffs.
 */
export class HandoffWatch {
    refreshing;
    dataDir;
    probe;
    constructor(dataDir, probe) {
        this.dataDir = dataDir;
        this.probe = probe ?? ((names) => probeAll(readRunnerConfig(configPath(dataDir)).runners.filter((runner) => names.includes(runner.name))));
    }
    rows(now) {
        const spaces = readSpaces(spacesPath(this.dataDir)).filter((space) => now - space.openedAt <= HANDOFF_WINDOW_MS);
        if (spaces.length === 0)
            return [];
        const cache = readStatusCache(this.dataDir);
        if (!this.refreshing && (!cache || now - cache.at >= PROBE_EVERY_MS)) {
            const names = [...new Set(spaces.map((space) => space.runner))];
            this.refreshing = this.probe(names)
                .then((statuses) => writeStatusCache(this.dataDir, statuses, now))
                .catch(() => writeStatusCache(this.dataDir, cache?.statuses ?? [], now))
                .finally(() => {
                this.refreshing = undefined;
            });
        }
        return handoffRows(spaces, cache?.statuses ?? [], now);
    }
    settled() {
        return this.refreshing ?? Promise.resolve();
    }
}
