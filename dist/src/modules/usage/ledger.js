import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { readJson, writeJsonAtomic } from "../../shared/data.js";
import { usageRecords } from "./ledger-records.js";
import { localDay } from "./util.js";
export { parseUsageLine } from "./ledger-records.js";
/** A session file untouched for this long no longer grows, so its dedup keys are dead weight. */
export const KEY_PRUNE_AGE_MS = 30 * 86_400_000;
export function emptyAggregate() {
    return { messages: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0 };
}
export function addAggregate(target, source) {
    return {
        messages: target.messages + source.messages,
        input: target.input + source.input,
        output: target.output + source.output,
        cacheRead: target.cacheRead + source.cacheRead,
        cacheWrite: target.cacheWrite + source.cacheWrite,
        total: target.total + source.total,
        cost: target.cost + source.cost,
    };
}
/** Share of prompt tokens served from cache. */
export function cacheHitRate(aggregate) {
    const prompt = aggregate.input + aggregate.cacheRead + aggregate.cacheWrite;
    return prompt === 0 ? undefined : aggregate.cacheRead / prompt;
}
function listJsonl(dir, out = []) {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    }
    catch {
        return out;
    }
    for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (!entry.name.endsWith("-artifacts"))
                listJsonl(full, out);
        }
        else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
            out.push(full);
        }
    }
    return out;
}
function readBytesFrom(path, offset, size) {
    const length = size - offset;
    if (length <= 0)
        return Buffer.alloc(0);
    if (offset === 0) {
        const buf = readFileSync(path);
        return buf.length > size ? buf.subarray(0, size) : buf;
    }
    const buffer = Buffer.allocUnsafe(length);
    const fd = openSync(path, "r");
    let bytesRead = 0;
    try {
        bytesRead = readSync(fd, buffer, 0, length, offset);
    }
    finally {
        closeSync(fd);
    }
    return bytesRead === length ? buffer : buffer.subarray(0, bytesRead);
}
function addInto(target, source) {
    target.messages += source.messages;
    target.input += source.input;
    target.output += source.output;
    target.cacheRead += source.cacheRead;
    target.cacheWrite += source.cacheWrite;
    target.total += source.total;
    target.cost += source.cost;
}
export class Ledger {
    doc;
    sessionsDir;
    statePath;
    handoffDirs;
    seen;
    merged;
    /** `handoffDirs` hold Aside handoff logs: model calls served for Aside on OmO accounts, never also in a session file. */
    constructor(sessionsDir, statePath, handoffDirs = []) {
        this.sessionsDir = sessionsDir;
        this.statePath = statePath;
        this.handoffDirs = handoffDirs;
        this.doc = readJson(statePath, { version: 1, files: {} });
    }
    /** Incremental: only bytes appended since the last scan are parsed; forked copies are de-duplicated. */
    scan(now = Date.now()) {
        if (!this.seen) {
            this.seen = new Set();
            for (const state of Object.values(this.doc.files))
                for (const key of state.keys)
                    this.seen.add(key);
        }
        const seen = this.seen;
        let changed = false;
        let newMessages = 0;
        const present = new Set();
        const sources = [
            ...listJsonl(this.sessionsDir).map((path) => ({ path, rel: relative(this.sessionsDir, path) })),
            ...this.handoffDirs.flatMap((dir, index) => listJsonl(dir).map((path) => ({ path, rel: `handoff-${index}:${relative(dir, path)}` }))),
        ];
        for (const { path, rel } of sources) {
            present.add(rel);
            let size;
            let mtimeMs;
            try {
                ({ size, mtimeMs } = statSync(path));
            }
            catch {
                continue;
            }
            let state = this.doc.files[rel];
            if (state && (size < state.size || (state.pruned && size > state.offset))) {
                for (const key of state.keys)
                    seen.delete(key);
                state = undefined;
            }
            if (!state) {
                state = { size: 0, offset: 0, days: {}, keys: [] };
                if (this.doc.files[rel] || size > 0)
                    changed = true;
            }
            if (size === state.offset) {
                if (!this.doc.files[rel]) {
                    this.doc.files[rel] = state;
                    changed = true;
                }
                if (!state.pruned && state.keys.length > 0 && now - mtimeMs > KEY_PRUNE_AGE_MS) {
                    for (const key of state.keys)
                        seen.delete(key);
                    state.keys = [];
                    state.pruned = true;
                    changed = true;
                }
                continue;
            }
            if (size === state.size)
                continue;
            const chunk = readBytesFrom(path, state.offset, size);
            const lastNewline = chunk.lastIndexOf(0x0a);
            if (lastNewline === -1) {
                this.doc.files[rel] = { ...state, size };
                changed = true;
                continue;
            }
            for (const parsed of usageRecords(chunk, lastNewline)) {
                if (seen.has(parsed.key))
                    continue;
                seen.add(parsed.key);
                state.keys.push(parsed.key);
                const day = (state.days[parsed.day] ??= {});
                const existing = day[parsed.bucket];
                if (existing)
                    addInto(existing, parsed.aggregate);
                else
                    day[parsed.bucket] = parsed.aggregate;
                newMessages++;
            }
            this.doc.files[rel] = { ...state, size, offset: state.offset + lastNewline + 1 };
            changed = true;
        }
        if (changed) {
            this.merged = undefined;
            writeJsonAtomic(this.statePath, this.doc);
        }
        return { files: present.size, newMessages };
    }
    days() {
        if (this.merged)
            return this.merged;
        const merged = {};
        for (const state of Object.values(this.doc.files)) {
            for (const [day, buckets] of Object.entries(state.days)) {
                const target = (merged[day] ??= {});
                for (const [bucket, aggregate] of Object.entries(buckets)) {
                    target[bucket] = addAggregate(target[bucket] ?? emptyAggregate(), aggregate);
                }
            }
        }
        this.merged = merged;
        return merged;
    }
}
export function summarize(days, now) {
    const today = localDay(now);
    const weekStart = localDay(now - 6 * 86_400_000);
    const monthStart = localDay(now - 29 * 86_400_000);
    const summary = {
        today: emptyAggregate(),
        week: emptyAggregate(),
        month: emptyAggregate(),
        all: emptyAggregate(),
        byModel: [],
        daily: [],
    };
    const byModel = new Map();
    for (const [day, buckets] of Object.entries(days).sort(([a], [b]) => a.localeCompare(b))) {
        let dayTotal = emptyAggregate();
        for (const [bucket, aggregate] of Object.entries(buckets)) {
            dayTotal = addAggregate(dayTotal, aggregate);
            if (day >= monthStart)
                byModel.set(bucket, addAggregate(byModel.get(bucket) ?? emptyAggregate(), aggregate));
        }
        summary.all = addAggregate(summary.all, dayTotal);
        if (day >= monthStart) {
            summary.month = addAggregate(summary.month, dayTotal);
            summary.daily.push({ day, total: dayTotal });
        }
        if (day >= weekStart)
            summary.week = addAggregate(summary.week, dayTotal);
        if (day === today)
            summary.today = addAggregate(summary.today, dayTotal);
    }
    summary.byModel = Array.from(byModel, ([bucket, month]) => ({ bucket, month }))
        .sort((a, b) => b.month.total - a.month.total);
    return summary;
}
