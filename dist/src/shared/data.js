/** Small JSON-file, value and error helpers shared by every module; nothing here knows about accounts or quota. */
import { timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
export function readJson(path, fallback) {
    try {
        return JSON.parse(readFileSync(path, "utf8"));
    }
    catch {
        return fallback;
    }
}
/** tmp + rename so concurrent readers never see a torn file. */
export function writeJsonAtomic(path, value, mode = 0o600) {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(value), { mode });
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
/** Parses JSON with `//` and `/* *\/` comments and trailing commas. */
export function parseJsonc(text) {
    let out = "";
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '"') {
            const start = i;
            for (i++; i < text.length && text[i] !== '"'; i++)
                if (text[i] === "\\")
                    i++;
            out += text.slice(start, i + 1);
        }
        else if (ch === "/" && text[i + 1] === "/") {
            while (i < text.length && text[i] !== "\n")
                i++;
            out += "\n";
        }
        else if (ch === "/" && text[i + 1] === "*") {
            const end = text.indexOf("*/", i + 2);
            i = end < 0 ? text.length : end + 1;
        }
        else
            out += ch;
    }
    return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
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
