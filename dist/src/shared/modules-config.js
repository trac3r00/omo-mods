import { readFileSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { errorText, isRecord, writeJsonAtomic } from "./data.js";
/** What `lite` keeps: account routing, the Herdr dashboard, the console and the safety fixes; `/mods modules on <id>` adds others. */
export const LITE_MODULES = ["guard", "usage", "model-blacklist", "daybreak", "dashboard", "herdr", "redaction", "eval-errors", "handoff", "artifacts", "console"];
const DEFAULTS = { profile: "full", enabled: [], disabled: [] };
const SAFE = { profile: "lite", enabled: [], disabled: [] };
export function modulesConfigPath(dataDir) {
    return join(dataDir, "modules.json");
}
function lastGoodPath(dataDir) {
    return join(dataDir, "modules.last-good.json");
}
function ids(value) {
    return Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === "string" && /^[a-z-]+$/.test(id)))] : [];
}
function normalize(config) {
    return { profile: config.profile, enabled: ids(config.enabled), disabled: ids(config.disabled) };
}
/** Reads one config file: `undefined` when it does not exist, a reason string when it exists but cannot be used. */
function inspect(path) {
    let text;
    try {
        text = readFileSync(path, "utf8");
    }
    catch (error) {
        if (error.code === "ENOENT")
            return undefined;
        return `cannot be read (${errorText(error)})`;
    }
    let raw;
    try {
        raw = JSON.parse(text);
    }
    catch (error) {
        return `is not valid JSON (${errorText(error)})`;
    }
    if (!isRecord(raw))
        return "is not a JSON object";
    if (raw.profile !== undefined && raw.profile !== "full" && raw.profile !== "lite")
        return `has profile ${JSON.stringify(raw.profile)}, not "full" or "lite"`;
    for (const key of ["enabled", "disabled"]) {
        const list = raw[key];
        if (list !== undefined && !(Array.isArray(list) && list.every((id) => typeof id === "string")))
            return `has "${key}" that is not a list of module ids`;
    }
    return { profile: raw.profile === "lite" ? "lite" : "full", enabled: ids(raw.enabled), disabled: ids(raw.disabled) };
}
export function loadModulesConfig(dataDir) {
    const path = modulesConfigPath(dataDir);
    const found = inspect(path);
    if (found === undefined)
        return { config: { ...DEFAULTS }, source: "default" };
    if (typeof found !== "string")
        return { config: found, source: "file" };
    const good = inspect(lastGoodPath(dataDir));
    const fallback = good !== undefined && typeof good !== "string" ? good : undefined;
    return {
        config: fallback ?? { ...SAFE },
        source: fallback ? "last-good" : "safe",
        problem: `omo-mods: ${path} ${found}. Loaded ${fallback ? "the last working module selection" : "the lite profile"} instead. ` +
            `Fix the file, or change modules with /mods modules: the broken file is then kept as ${basename(path)}.broken-<time>.`,
    };
}
export function readModulesConfig(dataDir) {
    return loadModulesConfig(dataDir).config;
}
/** Keeps a copy of a config that loaded or saved cleanly; a later broken `modules.json` falls back to it. */
export function rememberModulesConfig(dataDir, config) {
    const value = normalize(config);
    const kept = inspect(lastGoodPath(dataDir));
    if (kept !== undefined && JSON.stringify(kept) === JSON.stringify(value))
        return;
    writeJsonAtomic(lastGoodPath(dataDir), value);
}
/**
 * Saves the config. A `modules.json` that exists but cannot be used is renamed aside first, never overwritten, so a
 * hand edit with one typo survives; returns that backup path. A failed rename aborts the save.
 */
export function writeModulesConfig(dataDir, config, now = Date.now()) {
    const path = modulesConfigPath(dataDir);
    let backup;
    if (typeof inspect(path) === "string") {
        backup = `${path}.broken-${now}`;
        renameSync(path, backup);
    }
    writeJsonAtomic(path, normalize(config));
    rememberModulesConfig(dataDir, config);
    return backup;
}
/** Module ids that load: the profile's set, plus `enabled`, minus `disabled`, minus the `OMO_MODS_DISABLE` list. */
export function enabledModules(all, config, envDisable = process.env.OMO_MODS_DISABLE ?? "") {
    const off = new Set([...config.disabled, ...envDisable.split(",").map((id) => id.trim()).filter(Boolean)]);
    const base = config.profile === "lite" ? all.filter((id) => LITE_MODULES.includes(id)) : all;
    return new Set([...base, ...config.enabled.filter((id) => all.includes(id))].filter((id) => !off.has(id)));
}
/**
 * One `/mods modules list` row per module: the runtime state this session actually reached, plus what a reload will
 * change once the config says otherwise. A failure is shown on one line so a message cannot add rows.
 */
export function moduleRows(ids, desired, runtime) {
    return ids.map((id) => {
        const now = runtime.get(id);
        const want = desired.has(id);
        if (now?.state === "failed")
            return `${id}: failed at ${now.stage}: ${now.message.replace(/\s+/g, " ")}${want ? "" : "; off after reload"}`;
        if (now)
            return `${id}: on${want ? "" : ", off after reload"}`;
        return `${id}: off${want ? ", on after reload" : ""}`;
    });
}
/** Apply every module id or reject the whole change if any id is unknown. */
export function changeModules(config, words, all) {
    const [verb, ...ids] = words;
    const usage = `usage: /mods modules [list|lite|full|on <id>...|off <id>...]; ids: ${all.join(", ")}`;
    if ((verb === "lite" || verb === "full") && ids.length === 0)
        return { profile: verb, enabled: [], disabled: [] };
    if ((verb === "on" || verb === "off") && ids.length > 0) {
        const unknown = ids.filter((id) => !all.includes(id));
        if (unknown.length)
            throw new Error(`unknown module${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}; ${usage}`);
        const targets = new Set(ids);
        const enabled = config.enabled.filter((x) => !targets.has(x));
        const disabled = config.disabled.filter((x) => !targets.has(x));
        return verb === "on" ? { ...config, enabled: [...enabled, ...targets], disabled } : { ...config, enabled, disabled: [...disabled, ...targets] };
    }
    throw new Error(usage);
}
