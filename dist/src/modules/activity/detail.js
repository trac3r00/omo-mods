import { closeSync, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { join } from "node:path";
import { isRecord, num } from "../../shared/data.js";
const activeCalls = new WeakMap();
export function trackTool(live, message) {
    if (message.role === "assistant") {
        // Only the current assistant batch can be running. Never revive interrupted calls from the feed.
        activeCalls.delete(live);
        delete live.tool;
        if (!Array.isArray(message.content))
            return;
        let batch;
        for (const part of message.content) {
            if (!isRecord(part) || part.type !== "toolCall" || typeof part.name !== "string")
                continue;
            batch ??= new Map();
            batch.set(typeof part.id === "string" ? part.id : "", part.name);
            live.tool = part.name;
        }
        if (batch)
            activeCalls.set(live, batch);
    }
    else if (message.role === "toolResult") {
        const batch = activeCalls.get(live);
        if (!batch?.delete(typeof message.toolCallId === "string" ? message.toolCallId : ""))
            return;
        const remaining = batch.values().next().value;
        if (remaining)
            live.tool = remaining;
        else
            delete live.tool;
    }
}
export function statsFromRecord(raw) {
    if (!isRecord(raw))
        return undefined;
    const stats = {
        ...optional("costUsd", num(raw.cost_usd)),
        ...optional("totalTokens", num(raw.total_tokens)),
        ...optional("toolCalls", num(raw.tool_calls)),
        ...optional("turns", num(raw.turns)),
        ...optional("tokensPerSecond", num(raw.tokens_per_second)),
        ...optional("runtimeMs", num(raw.runtime_ms)),
    };
    return Object.keys(stats).length ? stats : undefined;
}
function optional(key, value) {
    return value === undefined ? {} : { [key]: value };
}
const TAIL_BYTES = 96 * 1024;
function tail(path) {
    const fd = openSync(path, "r");
    try {
        const size = fstatSync(fd).size;
        const length = Math.min(size, TAIL_BYTES);
        const buffer = Buffer.alloc(length);
        readSync(fd, buffer, 0, length, size - length);
        return buffer.toString("utf8");
    }
    finally {
        closeSync(fd);
    }
}
/**
 * What a running child session is doing right now, read from the end of its log: the tool of an
 * assistant turn that has not been answered by a tool result yet, and the prompt size of its
 * latest request, which is how full its context window is.
 */
export function liveFromLog(text, contextWindow) {
    const live = {};
    for (const line of text.split("\n")) {
        let entry;
        try {
            entry = JSON.parse(line);
        }
        catch {
            continue;
        }
        if (!isRecord(entry) || entry.type !== "message" || !isRecord(entry.message))
            continue;
        const message = entry.message;
        trackTool(live, message);
        if (message.role === "assistant") {
            const usage = isRecord(message.usage) ? message.usage : undefined;
            const context = (num(usage?.input) ?? 0) + (num(usage?.cacheRead) ?? 0) + (num(usage?.cacheWrite) ?? 0);
            if (context > 0)
                live.contextTokens = context;
        }
    }
    if (live.contextTokens !== undefined && contextWindow)
        live.contextPercent = Math.min(100, (live.contextTokens / contextWindow) * 100);
    return live;
}
export class SessionLocator {
    root;
    cache = new Map();
    constructor(root) {
        this.root = root;
    }
    find(sessionId) {
        const cached = this.cache.get(sessionId);
        if (cached)
            return cached;
        const suffix = `_${sessionId}.jsonl`;
        let dirs;
        try {
            dirs = readdirSync(this.root);
        }
        catch {
            return undefined;
        }
        for (const dir of dirs) {
            let files;
            try {
                files = readdirSync(join(this.root, dir));
            }
            catch {
                continue;
            }
            const hit = files.find((file) => file.endsWith(suffix));
            if (hit) {
                const path = join(this.root, dir, hit);
                this.cache.set(sessionId, path);
                return path;
            }
        }
        return undefined;
    }
    live(sessionId, contextWindow) {
        const path = this.find(sessionId);
        if (!path)
            return undefined;
        try {
            return liveFromLog(tail(path), contextWindow);
        }
        catch {
            return undefined;
        }
    }
}
