import { join } from "node:path";
import { isRecord, readJson, writeJsonAtomic } from "../modules/usage/util.ts";

export type ModuleProfile = "full" | "lite";

/** `<data>/modules.json`: a profile plus per-module overrides on top of it. */
export interface ModulesConfig {
	profile: ModuleProfile;
	enabled: string[];
	disabled: string[];
}

/** What `lite` keeps: account routing, the Herdr dashboard, the console and the safety fixes; `/mods modules on <id>` adds others. */
export const LITE_MODULES: readonly string[] = ["guard", "usage", "model-blacklist", "daybreak", "dashboard", "herdr", "todo", "handoff", "artifacts", "console"];

const DEFAULTS: ModulesConfig = { profile: "full", enabled: [], disabled: [] };

export function modulesConfigPath(dataDir: string): string {
	return join(dataDir, "modules.json");
}

function ids(value: unknown): string[] {
	return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string" && /^[a-z-]+$/.test(id)))] : [];
}

export function readModulesConfig(dataDir: string): ModulesConfig {
	const raw = readJson<unknown>(modulesConfigPath(dataDir), {});
	if (!isRecord(raw)) return { ...DEFAULTS };
	return { profile: raw.profile === "lite" ? "lite" : "full", enabled: ids(raw.enabled), disabled: ids(raw.disabled) };
}

export function writeModulesConfig(dataDir: string, config: ModulesConfig): void {
	writeJsonAtomic(modulesConfigPath(dataDir), { profile: config.profile, enabled: ids(config.enabled), disabled: ids(config.disabled) });
}

/** Module ids that load: the profile's set, plus `enabled`, minus `disabled`, minus the `OMO_MODS_DISABLE` list. */
export function enabledModules(all: readonly string[], config: ModulesConfig, envDisable = process.env.OMO_MODS_DISABLE ?? ""): Set<string> {
	const off = new Set([...config.disabled, ...envDisable.split(",").map((id) => id.trim()).filter(Boolean)]);
	const base = config.profile === "lite" ? all.filter((id) => LITE_MODULES.includes(id)) : all;
	return new Set([...base, ...config.enabled.filter((id) => all.includes(id))].filter((id) => !off.has(id)));
}

/** What one enabled module did when this session loaded it; a module that is not enabled has no entry. */
export type ModuleRuntime = { state: "running" } | { state: "failed"; stage: "import" | "init" | "startup"; message: string };

/**
 * One `/mods modules list` row per module: the runtime state this session actually reached, plus what a reload will
 * change once the config says otherwise. A failure is shown on one line so a message cannot add rows.
 */
export function moduleRows(ids: readonly string[], desired: ReadonlySet<string>, runtime: ReadonlyMap<string, ModuleRuntime>): string[] {
	return ids.map((id) => {
		const now = runtime.get(id);
		const want = desired.has(id);
		if (now?.state === "failed") return `${id}: failed at ${now.stage}: ${now.message.replace(/\s+/g, " ")}${want ? "" : "; off after reload"}`;
		if (now) return `${id}: on${want ? "" : ", off after reload"}`;
		return `${id}: off${want ? ", on after reload" : ""}`;
	});
}

/** Applies `/mods modules lite|full|on <id>|off <id>`; returns the new config, or throws with the usage. */
export function changeModules(config: ModulesConfig, words: readonly string[], all: readonly string[]): ModulesConfig {
	const [verb, id] = words;
	if ((verb === "lite" || verb === "full") && id === undefined) return { profile: verb, enabled: [], disabled: [] };
	if ((verb === "on" || verb === "off") && id && all.includes(id)) {
		const enabled = config.enabled.filter((x) => x !== id);
		const disabled = config.disabled.filter((x) => x !== id);
		return verb === "on" ? { ...config, enabled: [...enabled, id], disabled } : { ...config, enabled, disabled: [...disabled, id] };
	}
	throw new Error(`usage: /mods modules [list|lite|full|on <id>|off <id>]; ids: ${all.join(", ")}`);
}
