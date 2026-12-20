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
    let j = start + 1;
    const len = text.length;
    while (j < len) {
        const q = text.indexOf('"', j);
        if (q === -1)
            return len;
        let bs = q - 1;
        while (bs > start && text.charCodeAt(bs) === 0x5c)
            bs--;
        if (((q - 1 - bs) & 1) === 0)
            return q;
        j = q + 1;
    }
    return len;
}
/** Parses JSON with `//` and `/* *\/` comments and trailing commas. */
export function parseJsonc(text) {
    let lineC = text.indexOf("//");
    let blockC = text.indexOf("/*");
    if (lineC === -1 && blockC === -1) {
        return JSON.parse(text.indexOf(",") === -1 ? text : text.replace(TRAILING_COMMA, "$1"));
    }
    let out = "";
    let pos = 0;
    let i = 0;
    const len = text.length;
    let quote = text.indexOf('"');
    while (true) {
        if (lineC !== -1 && lineC < i)
            lineC = text.indexOf("//", i);
        if (blockC !== -1 && blockC < i)
            blockC = text.indexOf("/*", i);
        let comment;
        if (lineC === -1) {
            if (blockC === -1)
                break;
            comment = blockC;
        }
        else if (blockC === -1) {
            comment = lineC;
        }
        else {
            comment = lineC < blockC ? lineC : blockC;
        }
        if (quote !== -1 && quote < i)
            quote = text.indexOf('"', i);
        if (quote !== -1 && quote < comment) {
            i = skipJsonString(text, quote) + 1;
            continue;
        }
        if (comment === lineC) {
            out += text.slice(pos, comment) + "\n";
            const nl = text.indexOf("\n", comment + 2);
            i = nl < 0 ? len : nl + 1;
            pos = i;
        }
        else {
            out += text.slice(pos, comment);
            const end = text.indexOf("*/", comment + 2);
            i = end < 0 ? len : end + 2;
            pos = i;
        }
        if (i >= len)
            break;
    }
    if (pos === 0)
        out = text;
    else if (pos < len)
        out += text.slice(pos);
    return JSON.parse(out.indexOf(",") === -1 ? out : out.replace(TRAILING_COMMA, "$1"));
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
