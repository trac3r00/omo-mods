/** Small JSON-file, value and error helpers shared by every module; nothing here knows about accounts or quota. */
import { timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
export function readJson(path, fallback) {
    if (!existsSync(path))
        return fallback;
    try {
        return JSON.parse(readFileSync(path, "utf8"));
    }
    catch {
        return fallback;
    }
}
/** tmp + rename so concurrent readers never see a torn file. */
export function writeJsonAtomic(path, value, mode = 0o600) {
    const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
    const payload = JSON.stringify(value);
    try {
        writeFileSync(tmp, payload, { mode });
    }
    catch (error) {
        if (error.code !== "ENOENT")
            throw error;
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(tmp, payload, { mode });
    }
    renameSync(tmp, path);
}
export function num(value) {
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
}
export function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
const TRAILING_COMMA = /,(\s*[}\]])/g;
function skipJsonString(text, start) {
    for (let quote = text.indexOf('"', start + 1); quote !== -1; quote = text.indexOf('"', quote + 1)) {
        let first = quote;
        while (text.charCodeAt(first - 1) === 0x5c)
            first--;
        if ((quote - first) % 2 === 0)
            return quote + 1;
    }
    return text.length;
}
/** Parses JSON with `//` and `/* *\/` comments and trailing commas. */
export function parseJsonc(text) {
    let line = text.indexOf("//");
    let block = text.indexOf("/*");
    let out = "";
    let copyFrom = 0;
    let cursor = 0;
    let quote = -1;
    while (line !== -1 || block !== -1) {
        const isLine = block === -1 || (line !== -1 && line < block);
        const comment = isLine ? line : block;
        if (quote < cursor) {
            quote = text.indexOf('"', cursor);
            if (quote === -1)
                quote = text.length;
        }
        if (quote < comment) {
            cursor = skipJsonString(text, quote);
        }
        else {
            out += text.slice(copyFrom, comment);
            if (isLine)
                out += "\n";
            const terminator = isLine ? "\n" : "*/";
            const end = text.indexOf(terminator, comment + 2);
            cursor = end === -1 ? text.length : end + terminator.length;
            copyFrom = cursor;
        }
        if (cursor >= text.length)
            break;
        if (line !== -1 && line < cursor)
            line = text.indexOf("//", cursor);
        if (block !== -1 && block < cursor)
            block = text.indexOf("/*", cursor);
    }
    const json = copyFrom === 0 ? text : out + text.slice(copyFrom);
    return JSON.parse(json.indexOf(",") === -1 ? json : json.replace(TRAILING_COMMA, "$1"));
}
export function tokenMatches(expected, provided) {
    if (!provided)
        return false;
    const a = Buffer.from(expected);
    const b = Buffer.from(provided);
    return a.length === b.length && timingSafeEqual(a, b);
}
export function formatDuration(ms) {
    if (!Number.isFinite(ms) || ms <= 0)
        return "now";
    const minutes = Math.round(ms / 60_000);
    if (minutes < 60)
        return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24)
        return `${hours}h ${minutes % 60}m`;
    const days = Math.floor(hours / 24);
    return `${days}d ${hours % 24}h`;
}
export function errorText(error) {
    const message = error instanceof Error ? error.message : String(error);
    return redactSecrets(message).slice(0, 200);
}
export function redactSecrets(message) {
    return message
        .replace(/(Bearer\s+)\S+/gi, "$1<redacted>")
        .replace(/\b((?:api[_-]?key|token|secret|password|passwd|authorization)["']?\s*[=:]\s*)\S+/gi, "$1<redacted>")
        .replace(/\b(?:sk|pk|ghp|gho|ghs|xox[abprs])[-_][A-Za-z0-9_-]{12,}/g, "<redacted>");
}
