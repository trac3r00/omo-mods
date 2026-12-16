import { join } from "node:path";
import { isRecord, readJson, writeJsonAtomic } from "../modules/usage/util.js";
/** What `lite` keeps: account routing, the Herdr dashboard, the console and the safety fixes; `/mods modules on <id>` adds others. */
export const LITE_MODULES = ["guard", "usage", "model-blacklist", "daybreak", "dashboard", "herdr", "todo", "handoff", "artifacts", "console"];
const DEFAULTS = { profile: "full", enabled: [], disabled: [] };
export function modulesConfigPath(dataDir) {
    return join(dataDir, "modules.json");
}
function ids(value) {
    return Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === "string" && /^[a-z-]+$/.test(id)))] : [];
}
export function readModulesConfig(dataDir) {
    const raw = readJson(modulesConfigPath(dataDir), {});
    if (!isRecord(raw))
        return { ...DEFAULTS };
    return { profile: raw.profile === "lite" ? "lite" : "full", enabled: ids(raw.enabled), disabled: ids(raw.disabled) };
}
export function writeModulesConfig(dataDir, config) {
    writeJsonAtomic(modulesConfigPath(dataDir), { profile: config.profile, enabled: ids(config.enabled), disabled: ids(config.disabled) });
}
/** Module ids that load: the profile's set, plus `enabled`, minus `disabled`, minus the `OMO_MODS_DISABLE` list. */
export function enabledModules(all, config, envDisable = process.env.OMO_MODS_DISABLE ?? "") {
    const off = new Set([...config.disabled, ...envDisable.split(",").map((id) => id.trim()).filter(Boolean)]);
    const base = config.profile === "lite" ? all.filter((id) => LITE_MODULES.includes(id)) : all;
    return new Set([...base, ...config.enabled.filter((id) => all.includes(id))].filter((id) => !off.has(id)));
}
/**
 * Applies `/mods modules lite|full|on <id>...|off <id>...`; returns the new config, or throws with the usage.
 * Every id must be known: one unknown id rejects the whole change so nothing is applied halfway.
 */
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
