import { closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isRecord, readJson, redactSecrets, writeJsonAtomic } from "../../shared/data.js";
import { resolveAgentDir } from "../../shared/paths.js";
import { recentConversation } from "../aside/index.js";
import { configuration, identifier, scope } from "./context.js";
import { hubRequest, HubFailure } from "./pve.js";
const usage = "omo-mods sync preview|fetch|once|watch|status|apply-settings <device>";
const maxBytes = 2 ** 20;
function smallFile(path) {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > maxBytes)
        throw new Error("Expected regular file up to 1 MiB");
    return readFileSync(path, "utf8");
}
function preferences(input) {
    if (!isRecord(input))
        throw new Error("Invalid preferences");
    const out = {};
    for (const key of ["defaultProvider", "defaultModel", "defaultThinkingLevel", "theme"]) {
        const value = input[key];
        if (typeof value === "string" && /^[\w][\w.:/@+-]{0,159}$/.test(value) && !value.includes("..") && !value.startsWith("sk-"))
            out[key] = value;
    }
    return out;
}
function clean(text) {
    return redactSecrets(text).replace(/-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$)/g, "[redacted]")
        .replace(/^.*(?:authorization|bearer\s|cookie:|password|secret|api[-_ ]?key|token["']?\s*[:=]|sk-[\w-]{10}|gh[pousr]_|github_pat_|:\/\/[^/\s]+:[^/\s]+@).*$/gim, "[redacted]");
}
function conversation(path, cwd) {
    const fd = openSync(path, "r");
    try {
        const { size, mtimeMs } = fstatSync(fd);
        const bytes = (start, count) => {
            const buf = Buffer.alloc(count);
            return buf.toString("utf8", 0, readSync(fd, buf, 0, count, start));
        };
        const header = bytes(0, Math.min(16384, size)).split("\n")[0];
        if (!header)
            return;
        const session = JSON.parse(header);
        if (!isRecord(session) || session.type !== "session" || session.cwd !== cwd || !identifier(session.id) || session.parentSession)
            return;
        const start = Math.max(0, size - maxBytes);
        const lines = bytes(start, size - start).split("\n").slice(1);
        const entries = [];
        for (const [i, line] of lines.entries()) {
            if (!line)
                continue;
            try {
                const entry = JSON.parse(line);
                if (isRecord(entry) && entry.type === "message" && isRecord(entry.message)
                    && (entry.message.role === "user" || entry.message.role === "assistant"))
                    entries.push(entry);
            }
            catch (error) {
                if (i !== lines.length - 1)
                    throw error;
            }
        }
        const text = clean(recentConversation(entries, 16));
        if (text)
            return { id: session.id, updated: mtimeMs, text, messages: entries.length };
    }
    finally {
        closeSync(fd);
    }
}
function snapshot(agent, cfg) {
    const memory = cfg.memory.map(path => clean(smallFile(path)));
    const settings = cfg.settings ? preferences(JSON.parse(smallFile(join(agent, "settings.json")))) : {};
    const sessions = [];
    if (cfg.sessions) {
        const dir = join(agent, "sessions", `--${cfg.cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`);
        const files = (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []).filter(f => f.isFile() && f.name.endsWith(".jsonl"))
            .map(f => ({ path: join(dir, f.name), time: lstatSync(join(dir, f.name)).mtimeMs }))
            .sort((a, b) => b.time - a.time);
        for (const file of files.slice(0, 12)) {
            const row = conversation(file.path, cfg.cwd);
            if (row)
                sessions.push(row);
        }
    }
    const log = { sessions: sessions.length, messagesInTails: sessions.reduce((sum, s) => sum + s.messages, 0) };
    return { version: 1, project: cfg.project, device: cfg.device, memory, sessions, settings, log };
}
function localRows(dir, cfg) {
    const rows = [];
    for (const file of readdirSync(dir).sort()) {
        if (!file.endsWith(".json") || file === `${cfg.device}.json`)
            continue;
        const device = file.slice(0, -5);
        if (!identifier(device))
            continue;
        const row = JSON.parse(smallFile(join(dir, file)));
        if (!isRecord(row) || row.device !== device)
            throw new Error("Invalid peer identity");
        rows.push(row);
    }
    return rows;
}
function validatePeers(rows, cfg) {
    const peers = [];
    const seen = new Set([cfg.device]);
    for (const row of rows) {
        if (!isRecord(row) || row.version !== 1 || row.project !== cfg.project || !identifier(row.device) || seen.has(row.device)
            || !Array.isArray(row.memory) || !row.memory.every(m => typeof m === "string")
            || !Array.isArray(row.sessions) || !isRecord(row.log)
            || !Number.isSafeInteger(row.log.sessions) || !Number.isSafeInteger(row.log.messagesInTails))
            throw new Error("Invalid peer snapshot");
        const sessions = cfg.sessions ? row.sessions.map(s => {
            if (!isRecord(s) || !identifier(s.id) || typeof s.text !== "string" || typeof s.updated !== "number")
                throw new Error("Invalid session");
            return { id: s.id, text: s.text, updated: s.updated };
        }) : [];
        seen.add(row.device);
        peers.push({ device: row.device, memory: cfg.receiveMemory ? row.memory : [], sessions,
            settings: cfg.settings ? preferences(row.settings) : {}, log: { sessions: row.log.sessions, messagesInTails: row.log.messagesInTails } });
    }
    return peers;
}
function mounted(cfg, data) {
    const dir = join(cfg.hub, cfg.project);
    if (smallFile(join(dir, ".omo-sync")).trim() !== cfg.project)
        throw new Error("Hub not mounted");
    const peers = validatePeers(localRows(dir, cfg), cfg);
    if (data) {
        const payload = JSON.stringify(data);
        if (Buffer.byteLength(payload) > maxBytes)
            throw new Error("Snapshot exceeds 1 MiB");
        const target = join(dir, `${cfg.device}.json`);
        if (!existsSync(target) || smallFile(target) !== payload)
            writeJsonAtomic(target, data);
    }
    return peers;
}
async function exchange(cfg, data) {
    const remote = cfg.hub.startsWith("pve://") ? await hubRequest(cfg, data) : undefined;
    const peers = remote ? validatePeers(remote.peers, cfg) : mounted(cfg, data);
    const revision = remote?.revision;
    const at = new Date().toISOString();
    writeJsonAtomic(cfg.cache, { at, scope: scope(cfg), hub: cfg.hub, cwd: cfg.cwd, revision, peers });
    return { at, revision, ...data?.log, peers: peers.map(p => p.device) };
}
function applySettings(agent, cfg, device) {
    const cache = JSON.parse(readFileSync(cfg.cache, "utf8"));
    if (!cfg.settings || !isRecord(cache) || cache.scope !== scope(cfg) || !Array.isArray(cache.peers))
        throw new Error("No synced settings");
    const peer = cache.peers.find(p => isRecord(p) && p.device === device);
    if (!isRecord(peer))
        throw new Error("Unknown device");
    const settings = preferences(peer.settings);
    if (!Object.keys(settings).length)
        throw new Error("No settings");
    const path = join(agent, "settings.json");
    const local = JSON.parse(smallFile(path));
    if (!isRecord(local))
        throw new Error("Invalid settings");
    writeJsonAtomic(`${path}.before-sync-${Date.now()}`, local);
    writeJsonAtomic(path, { ...local, ...settings });
    return Object.keys(settings);
}
export async function syncCommand(argv, agent = resolveAgentDir()) {
    const [action, device] = argv;
    if (action === "help" || action === "--help") {
        console.log(usage);
        return 0;
    }
    if (!action || (action === "apply-settings" ? !identifier(device) || argv.length !== 2
        : argv.length !== 1 || !["once", "fetch", "preview", "watch", "status"].includes(action))) {
        console.error(usage);
        return 2;
    }
    do {
        const cfg = configuration(agent);
        if (!cfg) {
            console.error("Missing or invalid omo-mods/sync.json; see docs/sync.md");
            return 2;
        }
        try {
            if (action === "status") {
                const cache = readJson(cfg.cache, null);
                if (!isRecord(cache) || cache.scope !== scope(cfg) || !Array.isArray(cache.peers))
                    throw new HubFailure("No current cache. Run omo-mods sync fetch first.");
                console.log(JSON.stringify({ at: cache.at, revision: cache.revision, project: cfg.project, device: cfg.device,
                    peers: cache.peers.map(p => ({ device: p.device, log: p.log, settings: p.settings })) }));
            }
            else if (action === "fetch") {
                console.log(JSON.stringify(await exchange(cfg)));
            }
            else if (action === "apply-settings" && device) {
                console.log(JSON.stringify({ applied: applySettings(agent, cfg, device) }));
            }
            else {
                const data = snapshot(agent, cfg);
                console.log(JSON.stringify(action === "preview" ? data : await exchange(cfg, data)));
            }
        }
        catch (error) {
            const code = isRecord(error) && typeof error.code === "string" ? error.code : "invalid or oversized data";
            console.error(error instanceof HubFailure ? error.message : `OmO sync failed (${code}); check source files, private mount and project marker.`);
            if (action !== "watch")
                return 1;
        }
        if (action !== "watch")
            return 0;
        await delay(cfg.intervalSeconds * 1000);
    } while (true);
}
