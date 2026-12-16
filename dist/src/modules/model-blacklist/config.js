import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { isRecord, writeJsonAtomic } from "../../shared/data.js";
export class ModelBlacklistConfigError extends Error {
    constructor(message) {
        super(message);
        this.name = "ModelBlacklistConfigError";
    }
}
export function blacklistConfigPath(dataDir) {
    return join(dataDir, "model-blacklist.json");
}
function normalizePattern(raw, index) {
    if (typeof raw !== "string") {
        throw new ModelBlacklistConfigError(`model-blacklist: models[${index}] must be a string`);
    }
    const pattern = raw.trim();
    const body = pattern.startsWith("!") ? pattern.slice(1).trim() : pattern;
    if (body === "") {
        throw new ModelBlacklistConfigError(`model-blacklist: models[${index}] is an empty pattern`);
    }
    const slash = body.indexOf("/");
    if (slash <= 0 || slash === body.length - 1) {
        throw new ModelBlacklistConfigError(`model-blacklist: models[${index}] "${pattern}" must look like provider/model`);
    }
    return pattern;
}
/** Throws on anything malformed: a silently ignored rule would disable protection. */
export function parseBlacklistConfig(value) {
    if (!isRecord(value))
        throw new ModelBlacklistConfigError("model-blacklist: config must be a JSON object");
    if (value.models === undefined)
        return { models: [] };
    if (!Array.isArray(value.models)) {
        throw new ModelBlacklistConfigError("model-blacklist: models must be an array of strings");
    }
    return { models: value.models.map((raw, index) => normalizePattern(raw, index)) };
}
export function readBlacklistConfig(dataDir) {
    const path = blacklistConfigPath(dataDir);
    let text;
    try {
        text = readFileSync(path, "utf8");
    }
    catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT")
            return { models: [] };
        throw error;
    }
    let json;
    try {
        json = JSON.parse(text);
    }
    catch (error) {
        throw new ModelBlacklistConfigError(`model-blacklist: ${path} is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
    }
    return parseBlacklistConfig(json);
}
export function writeBlacklistConfig(dataDir, config) {
    writeJsonAtomic(blacklistConfigPath(dataDir), parseBlacklistConfig(config));
}
/**
 * Rules apply in order like gitignore: a later `!pattern` unblocks what an earlier
 * rule blocked, and a later positive rule re-blocks. Returns the last positive rule
 * that still decides the outcome, or undefined when the model is allowed.
 */
export function blockedBy(model, patterns) {
    let blocking;
    for (const raw of patterns) {
        const pattern = raw.trim();
        if (pattern.startsWith("!")) {
            if (posix.matchesGlob(model, pattern.slice(1).trim()))
                blocking = undefined;
        }
        else if (posix.matchesGlob(model, pattern)) {
            blocking = pattern;
        }
    }
    return blocking;
}
