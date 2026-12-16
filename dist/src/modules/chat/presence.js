import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { processAlive } from "../herdr/runtime.js";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.js";
export const PRESENCE_STALE_MS = 90_000;
export class PresenceBoard {
    dir;
    constructor(dir) {
        this.dir = dir;
    }
    write(presence) {
        writeJsonAtomic(join(this.dir, `${presence.pid}.json`), presence);
    }
    remove(pid) {
        rmSync(join(this.dir, `${pid}.json`), { force: true });
    }
    live(now, alive = processAlive) {
        let files;
        try {
            files = readdirSync(this.dir).filter((f) => f.endsWith(".json"));
        }
        catch {
            return [];
        }
        return files.flatMap((file) => {
            const presence = readJson(join(this.dir, file), undefined);
            if (!isRecord(presence) || typeof presence.pid !== "number" || typeof presence.beat !== "number")
                return [];
            if (now - presence.beat > PRESENCE_STALE_MS || !alive(presence.pid)) {
                rmSync(join(this.dir, file), { force: true });
                return [];
            }
            return [presence];
        });
    }
    owner(sessionFile, sessionId, now, alive) {
        return this.live(now, alive).find((p) => (sessionFile && p.sessionFile === sessionFile) || (sessionId && p.sessionId === sessionId));
    }
}
/** One append-only file per owning process; the owner takes the whole file by renaming it, so a command is delivered once. */
export class Inbox {
    dir;
    constructor(dir) {
        this.dir = dir;
    }
    push(pid, command) {
        mkdirSync(this.dir, { recursive: true, mode: 0o700 });
        appendFileSync(join(this.dir, `${pid}.jsonl`), `${JSON.stringify(command)}\n`, { mode: 0o600 });
    }
    take(pid) {
        const path = join(this.dir, `${pid}.jsonl`);
        const taking = `${path}.${Date.now()}.taking`;
        try {
            renameSync(path, taking);
        }
        catch {
            return [];
        }
        try {
            return readFileSync(taking, "utf8")
                .split("\n")
                .filter(Boolean)
                .flatMap((line) => {
                try {
                    const parsed = JSON.parse(line);
                    return isRecord(parsed) && (parsed.kind === "prompt" || parsed.kind === "abort") ? [parsed] : [];
                }
                catch {
                    return [];
                }
            });
        }
        finally {
            rmSync(taking, { force: true });
        }
    }
}
