import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { KEY_PRUNE_AGE_MS } from "./ledger.js";
import { isRecord, num, readJson, writeJsonAtomic } from "../../shared/data.js";
export function emptyPerf() {
    return { requests: 0, errors: 0, aborted: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, inputCost: 0, cacheReadCost: 0, timedRequests: 0, timedMs: 0, timedOutput: 0 };
}
export function addPerf(a, b) {
    const out = emptyPerf();
    for (const key of Object.keys(out))
        out[key] = a[key] + b[key];
    return out;
}
const MAX_RESPONSE_MS = 30 * 60_000;
/** Parses one assistant message; `previousAt` is the timestamp of the message it answers, used for response time. */
export function parseAssistant(entry, previousAt) {
    if (!isRecord(entry) || entry.type !== "message" || !isRecord(entry.message) || entry.message.role !== "assistant")
        return undefined;
    const message = entry.message;
    const usage = isRecord(message.usage) ? message.usage : {};
    const cost = isRecord(usage.cost) ? usage.cost : {};
    const at = num(message.timestamp) ?? (typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN);
    if (!Number.isFinite(at))
        return undefined;
    const provider = typeof message.provider === "string" ? message.provider : "unknown";
    const model = typeof message.model === "string" ? message.model : "unknown";
    const output = num(usage.output) ?? 0;
    const perf = emptyPerf();
    perf.requests = 1;
    perf.errors = message.stopReason === "error" ? 1 : 0;
    perf.aborted = message.stopReason === "aborted" ? 1 : 0;
    perf.input = num(usage.input) ?? 0;
    perf.output = output;
    perf.cacheRead = num(usage.cacheRead) ?? 0;
    perf.cacheWrite = num(usage.cacheWrite) ?? 0;
    perf.cost = num(cost.total) ?? 0;
    perf.inputCost = num(cost.input) ?? 0;
    perf.cacheReadCost = num(cost.cacheRead) ?? 0;
    const elapsed = previousAt === undefined ? undefined : at - previousAt;
    if (elapsed !== undefined && elapsed > 0 && elapsed < MAX_RESPONSE_MS && message.stopReason !== "error" && output > 0) {
        perf.timedRequests = 1;
        perf.timedMs = elapsed;
        perf.timedOutput = output;
    }
    return { key: `${at}:${provider}:${model}:${perf.input + perf.output + perf.cacheRead + perf.cacheWrite}:${output}`, at, provider, model, perf };
}
function entryTime(entry) {
    if (!isRecord(entry))
        return undefined;
    const message = isRecord(entry.message) ? entry.message : undefined;
    return num(message?.timestamp) ?? (typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) || undefined : undefined);
}
function pad(n) {
    return String(n).padStart(2, "0");
}
export function hourKey(at) {
    const d = new Date(at);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}`;
}
export function dayKey(at) {
    return hourKey(at).slice(0, 10);
}
export function projectFromDir(dirName) {
    const trimmed = dirName.replace(/^-+|-+$/g, "");
    return trimmed ? `/${trimmed.replace(/-/g, "/")}` : "unknown";
}
const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
const HOURLY_DAYS = 14;
const DAILY_DAYS = 90;
const SESSION_LIMIT = 1_000;
function listSessions(root) {
    let entries;
    try {
        entries = readdirSync(root, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    }
    catch {
        return [];
    }
    return entries.flatMap((entry) => {
        const full = join(root, entry.name);
        if (entry.isDirectory())
            return entry.name.endsWith("-artifacts") ? [] : listSessions(full);
        return entry.isFile() && entry.name.endsWith(".jsonl") ? [full] : [];
    });
}
function readRange(path, from, to) {
    if (to <= from)
        return "";
    const buffer = Buffer.alloc(to - from);
    const fd = openSync(path, "r");
    try {
        readSync(fd, buffer, 0, buffer.length, from);
    }
    finally {
        closeSync(fd);
    }
    return buffer.toString("utf8");
}
function bump(target, outer, inner, perf) {
    const bucket = (target[outer] ??= {});
    bucket[inner] = addPerf(bucket[inner] ?? emptyPerf(), perf);
}
/** Incremental per-message analytics over OmO session logs: only bytes appended since the last scan are read. */
export class Analytics {
    doc;
    sessionsDir;
    statePath;
    constructor(sessionsDir, statePath) {
        this.sessionsDir = sessionsDir;
        this.statePath = statePath;
        const loaded = readJson(statePath, {});
        this.doc = {
            version: 1,
            files: loaded.files ?? {},
            hourly: loaded.hourly ?? {},
            projects: loaded.projects ?? {},
            models: loaded.models ?? {},
            sessions: loaded.sessions ?? {},
        };
    }
    caughtUp = false;
    seen;
    scan(now = Date.now(), budgetMs = Number.POSITIVE_INFINITY) {
        const deadline = performance.now() + budgetMs;
        if (!this.seen) {
            this.seen = new Set();
            for (const state of Object.values(this.doc.files))
                for (const key of state.keys)
                    this.seen.add(key);
        }
        const seen = this.seen;
        let added = 0;
        let changed = !existsSync(this.statePath);
        this.caughtUp = true;
        for (const path of listSessions(this.sessionsDir)) {
            if (performance.now() > deadline) {
                this.caughtUp = false;
                break;
            }
            const rel = relative(this.sessionsDir, path);
            let size;
            let mtimeMs;
            try {
                ({ size, mtimeMs } = statSync(path));
            }
            catch {
                continue;
            }
            const previous = this.doc.files[rel];
            const base = previous && size >= previous.size
                ? previous
                : { size: 0, offset: 0, project: projectFromDir(basename(dirname(path))), sessionId: basename(path, ".jsonl").split("_").pop() ?? rel, keys: [] };
            if (size === base.offset) {
                if (!previous) {
                    this.doc.files[rel] = { ...base, size };
                    changed = true;
                }
                else if (base.keys.length > 0 && now - mtimeMs > KEY_PRUNE_AGE_MS) {
                    // A cold file does not grow; its dedup keys are dead weight (aggregates stay).
                    for (const key of base.keys)
                        seen.delete(key);
                    base.keys = [];
                    changed = true;
                }
                continue;
            }
            let until = Math.min(size, base.offset + MAX_CHUNK_BYTES);
            let chunk = readRange(path, base.offset, until);
            while (!chunk.includes("\n") && until < size) {
                until = Math.min(size, base.offset + (until - base.offset) * 2);
                chunk = readRange(path, base.offset, until);
            }
            const end = chunk.lastIndexOf("\n");
            if (end === -1)
                continue;
            if (until < size)
                this.caughtUp = false;
            const state = { ...base, keys: [...base.keys] };
            for (const line of chunk.slice(0, end).split("\n")) {
                let entry;
                try {
                    entry = JSON.parse(line);
                }
                catch {
                    continue;
                }
                if (isRecord(entry) && entry.type === "session" && typeof entry.cwd === "string")
                    state.project = entry.cwd;
                if (isRecord(entry) && entry.type === "session_info" && typeof entry.name === "string")
                    state.title = entry.name;
                const sample = parseAssistant(entry, state.lastAt);
                const at = entryTime(entry);
                if (at !== undefined && isRecord(entry) && entry.type === "message")
                    state.lastAt = at;
                if (!sample || seen.has(sample.key))
                    continue;
                seen.add(sample.key);
                state.keys.push(sample.key);
                this.record(state, sample);
                added++;
            }
            this.doc.files[rel] = { ...state, size, offset: base.offset + Buffer.byteLength(chunk.slice(0, end + 1)) };
            changed = true;
        }
        if (this.prune(now) || changed)
            writeJsonAtomic(this.statePath, this.doc);
        return added;
    }
    record(file, sample) {
        bump(this.doc.hourly, hourKey(sample.at), sample.provider, sample.perf);
        bump(this.doc.projects, file.project, dayKey(sample.at), sample.perf);
        bump(this.doc.models, dayKey(sample.at), `${sample.provider}/${sample.model}`, sample.perf);
        const existing = this.doc.sessions[file.sessionId];
        this.doc.sessions[file.sessionId] = {
            sessionId: file.sessionId,
            project: file.project,
            ...(file.title ? { title: file.title } : existing?.title ? { title: existing.title } : {}),
            first: Math.min(existing?.first ?? sample.at, sample.at),
            last: Math.max(existing?.last ?? sample.at, sample.at),
            models: [...new Set([...(existing?.models ?? []), sample.model])],
            perf: addPerf(existing?.perf ?? emptyPerf(), sample.perf),
        };
    }
    prune(now) {
        let changed = false;
        const hourFloor = hourKey(now - HOURLY_DAYS * 86_400_000);
        for (const key of Object.keys(this.doc.hourly))
            if (key < hourFloor) {
                delete this.doc.hourly[key];
                changed = true;
            }
        const dayFloor = dayKey(now - DAILY_DAYS * 86_400_000);
        for (const days of Object.values(this.doc.projects))
            for (const key of Object.keys(days))
                if (key < dayFloor) {
                    delete days[key];
                    changed = true;
                }
        for (const key of Object.keys(this.doc.models))
            if (key < dayFloor) {
                delete this.doc.models[key];
                changed = true;
            }
        const sessions = Object.values(this.doc.sessions).sort((a, b) => b.last - a.last);
        for (const stale of sessions.slice(SESSION_LIMIT)) {
            delete this.doc.sessions[stale.sessionId];
            changed = true;
        }
        return changed;
    }
    data() {
        return { hourly: this.doc.hourly, projects: this.doc.projects, models: this.doc.models, sessions: this.doc.sessions };
    }
    /** Exact message keys already included in the aggregate, for spend reconciliation. */
    recordedMessageKeys() {
        return [...new Set(Object.values(this.doc.files).flatMap((file) => file.keys))];
    }
}
/** Cache savings need a model's own input price; it is derived only from messages that paid for enough fresh input to be meaningful. */
export function cacheSavings(byModel) {
    let saved = 0;
    let priced = false;
    for (const perf of Object.values(byModel)) {
        if (perf.cacheRead === 0)
            continue;
        if (perf.input < 10_000 || perf.inputCost <= 0)
            continue;
        const inputRate = perf.inputCost / perf.input;
        saved += perf.cacheRead * inputRate - perf.cacheReadCost;
        priced = true;
    }
    return priced ? Math.max(0, saved) : undefined;
}
export function summarizePerf(perf, byModel = {}) {
    const prompt = perf.input + perf.cacheRead + perf.cacheWrite;
    const savings = cacheSavings(byModel);
    return {
        requests: perf.requests,
        errorRate: perf.requests ? perf.errors / perf.requests : 0,
        abortRate: perf.requests ? perf.aborted / perf.requests : 0,
        ...(perf.timedRequests ? { responseMs: perf.timedMs / perf.timedRequests } : {}),
        ...(perf.timedMs ? { tokensPerSecond: perf.timedOutput / (perf.timedMs / 1000) } : {}),
        cost: perf.cost,
        ...(prompt ? { cacheHit: perf.cacheRead / prompt } : {}),
        ...(savings === undefined ? {} : { cacheSavings: savings }),
        provenance: {
            tokens: "official",
            cost: "official",
            responseMs: perf.timedRequests ? "estimate" : "unavailable",
            tokensPerSecond: perf.timedMs ? "estimate" : "unavailable",
            timeToFirstToken: "unavailable",
            cacheSavings: savings === undefined ? "unavailable" : "estimate",
        },
    };
}
function hourStart(key) {
    const [date, hour] = key.split("T");
    const [y, m, d] = (date ?? "").split("-").map(Number);
    return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, Number(hour ?? 0)).getTime();
}
/** Five-hour usage blocks per provider, the way subscription limits reset: a block opens at the first active hour and lasts five hours. */
export function usageBlocks(hourly, now, providers) {
    const blocks = [];
    const open = new Map();
    for (const key of Object.keys(hourly).sort()) {
        const at = hourStart(key);
        for (const [provider, perf] of Object.entries(hourly[key] ?? {})) {
            if (providers && !providers.includes(provider))
                continue;
            let block = open.get(provider);
            if (!block || at >= block.end) {
                block = { provider, start: at, end: at + 5 * 3_600_000, active: false, perf: emptyPerf() };
                open.set(provider, block);
                blocks.push(block);
            }
            block.perf = addPerf(block.perf, perf);
        }
    }
    for (const block of blocks)
        block.active = block.start <= now && now < block.end;
    return blocks.sort((a, b) => b.start - a.start);
}
