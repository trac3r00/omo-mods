import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { extensionDataDir, resolveAgentDir } from "../../shared/paths.js";
import { processAlive } from "../herdr/runtime.js";
import { EMPTY_BURN } from "./burn.js";
import { DEFAULT_CONFIG } from "./types.js";
import { readJson, writeJsonAtomic } from "../../shared/data.js";
export function sessionIdentityPath(dataDir, sessionId) {
    return join(dataDir, "usage", `session-${createHash("sha256").update(sessionId).digest("hex")}.json`);
}
export class UsageStore {
    dir;
    agentDir;
    constructor(agentDir = resolveAgentDir()) {
        this.agentDir = agentDir;
        this.dir = join(extensionDataDir(agentDir), "usage");
        mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    }
    path(name) {
        return join(this.dir, name);
    }
    config() {
        const stored = readJson(this.path("config.json"), {});
        return { ...DEFAULT_CONFIG, ...stored, accountPriority: { ...(stored.accountPriority ?? {}) } };
    }
    saveConfig(patch) {
        const next = { ...this.config(), ...patch };
        writeJsonAtomic(this.path("config.json"), next);
        return next;
    }
    snapshot() {
        return readJson(this.path("snapshot.json"), { version: 1, updatedAt: 0, accounts: [], steering: [] });
    }
    saveSnapshot(snapshot) {
        writeJsonAtomic(this.path("snapshot.json"), snapshot);
    }
    /** `replace`: providers this reading covered in full; their old accounts go (a logout or removed account), others stay. */
    mergeAccounts(accounts, now, replace = new Set()) {
        const current = this.snapshot();
        const key = (a) => `${a.provider}\u0000${a.account}`;
        const merged = new Map(current.accounts.filter((a) => !replace.has(a.provider)).map((a) => [key(a), a]));
        for (const account of accounts)
            merged.set(key(account), account);
        const next = { ...current, updatedAt: now, accounts: [...merged.values()] };
        this.saveSnapshot(next);
        return next;
    }
    owned() {
        return readJson(this.path("owned-blocks.json"), []);
    }
    saveOwned(blocks) {
        writeJsonAtomic(this.path("owned-blocks.json"), blocks);
    }
    routing() {
        return { pins: {}, manualOverride: {}, cooled: {}, ...readJson(this.path("routing.json"), {}) };
    }
    saveRouting(state) {
        writeJsonAtomic(this.path("routing.json"), state);
    }
    burn() {
        return { ...EMPTY_BURN, ...readJson(this.path("burn.json"), {}) };
    }
    saveBurn(state) {
        writeJsonAtomic(this.path("burn.json"), state);
    }
    appendEvent(event) {
        appendFileSync(this.path("events.jsonl"), `${JSON.stringify(event)}\n`, { mode: 0o600 });
        this.trim("events.jsonl", 512 * 1024, 1000);
    }
    events(limit = 50) {
        return this.tail("events.jsonl", limit);
    }
    appendHistory(accounts) {
        const lines = accounts
            .filter((a) => !a.error)
            .map((a) => JSON.stringify({
            t: a.fetchedAt,
            p: a.provider,
            a: a.account,
            tier: a.tier,
            w: a.windows.map((w) => [w.id, w.kind, Math.round(w.usedPercent * 10) / 10]),
            ...(a.credits?.balance === undefined ? {} : { bal: a.credits.balance }),
        }));
        if (lines.length === 0)
            return;
        appendFileSync(this.path("history.jsonl"), `${lines.join("\n")}\n`, { mode: 0o600 });
        this.trim("history.jsonl", 8 * 1024 * 1024, 40_000);
    }
    history(sinceMs) {
        return this.tail("history.jsonl", 40_000, sinceMs).filter((row) => row.t >= sinceMs);
    }
    /** Removes stale `session-*.json` identity files belonging to exited processes so usage/ does not grow without bound. */
    pruneSessionIdentities(options = {}) {
        const now = options.now ?? Date.now();
        const maxAgeMs = options.maxAgeMs ?? 3_600_000;
        const maxRetentionMs = options.maxRetentionMs ?? 7 * 86_400_000;
        const alive = options.alive ?? processAlive;
        let removed = 0;
        let entries;
        try {
            entries = readdirSync(this.dir);
        }
        catch {
            return 0;
        }
        for (const name of entries) {
            if (!name.startsWith("session-") || !name.endsWith(".json"))
                continue;
            const file = join(this.dir, name);
            try {
                const age = now - statSync(file).mtimeMs;
                if (age < maxAgeMs)
                    continue;
                const parsed = readJson(file, undefined);
                const pid = typeof parsed?.pid === "number" ? parsed.pid : undefined;
                if (age >= maxRetentionMs || pid === undefined || !alive(pid)) {
                    unlinkSync(file);
                    removed++;
                }
            }
            catch {
                // Ignore races with concurrent writers or removals.
            }
        }
        return removed;
    }
    models() {
        return readJson(this.path("models.json"), {});
    }
    saveModels(models) {
        writeJsonAtomic(this.path("models.json"), models);
    }
    tail(name, limit, sinceMs) {
        const file = this.path(name);
        if (limit <= 0 || !existsSync(file))
            return [];
        const fd = openSync(file, "r");
        let position = fstatSync(fd).size;
        const chunks = [];
        let newlineCount = 0;
        let startsAtBoundary = false;
        try {
            while (position > 0 && newlineCount < limit) {
                const length = Math.min(64 * 1024, position);
                const chunk = Buffer.allocUnsafe(length);
                readSync(fd, chunk, 0, length, position - length);
                chunks.unshift(chunk);
                position -= length;
                for (const byte of chunk)
                    if (byte === 10)
                        newlineCount++;
                if (sinceMs !== undefined && position > 0) {
                    const chunkText = chunk.toString("utf8");
                    const firstNl = chunkText.indexOf("\n");
                    if (firstNl !== -1) {
                        const secondNl = chunkText.indexOf("\n", firstNl + 1);
                        const firstComplete = secondNl === -1 ? chunkText.slice(firstNl + 1) : chunkText.slice(firstNl + 1, secondNl);
                        if (firstComplete) {
                            try {
                                const parsed = JSON.parse(firstComplete);
                                if (typeof parsed.t === "number" && parsed.t < sinceMs)
                                    break;
                            }
                            catch {
                                // Keep scanning if this line is malformed.
                            }
                        }
                    }
                }
            }
            if (position > 0) {
                const previousByte = Buffer.alloc(1);
                readSync(fd, previousByte, 0, 1, position - 1);
                startsAtBoundary = previousByte[0] === 10;
            }
        }
        finally {
            closeSync(fd);
        }
        let text = Buffer.concat(chunks).toString("utf8");
        if (position > 0 && !startsAtBoundary) {
            const firstLine = text.indexOf("\n");
            text = firstLine === -1 ? "" : text.slice(firstLine + 1);
        }
        const lines = text.split("\n").filter(Boolean);
        return lines.slice(-limit).flatMap((line) => {
            try {
                return [JSON.parse(line)];
            }
            catch {
                return [];
            }
        });
    }
    trim(name, maxBytes, keepLines) {
        const file = this.path(name);
        if (statSync(file).size <= maxBytes)
            return;
        const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
        writeFileSync(file, `${lines.slice(-keepLines).join("\n")}\n`, { mode: 0o600 });
    }
}
