import { readFileSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { errorText, isRecord, writeJsonAtomic } from "./data.ts";

export type ModuleProfile = "full" | "lite";

/** `<data>/modules.json`: a profile plus per-module overrides on top of it. */
export interface ModulesConfig {
	profile: ModuleProfile;
	enabled: string[];
	disabled: string[];
}

/** What `lite` keeps: account routing, the Herdr dashboard, the console and the safety fixes; `/mods modules on <id>` adds others. */
export const LITE_MODULES: readonly string[] = ["guard", "usage", "model-blacklist", "daybreak", "dashboard", "herdr", "redaction", "eval-errors", "handoff", "artifacts", "console"];

const DEFAULTS: ModulesConfig = { profile: "full", enabled: [], disabled: [] };
const SAFE: ModulesConfig = { profile: "lite", enabled: [], disabled: [] };

/**
 * Where `modules.json` came from. `default`: no file. `last-good`: the file is broken and the copy kept by the last
 * clean load or save stands in. `safe`: the file is broken and no copy exists, so the `lite` set loads, never `full`.
 */
export type ModulesConfigSource = "file" | "default" | "last-good" | "safe";

export interface ModulesConfigLoad {
	config: ModulesConfig;
	source: ModulesConfigSource;
	/** Set when `modules.json` exists but cannot be used; meant for the user. */
	problem?: string;
}

export function modulesConfigPath(dataDir: string): string {
	return join(dataDir, "modules.json");
}

function lastGoodPath(dataDir: string): string {
	return join(dataDir, "modules.last-good.json");
}

function ids(value: unknown): string[] {
	return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string" && /^[a-z-]+$/.test(id)))] : [];
}

function normalize(config: ModulesConfig): ModulesConfig {
	return { profile: config.profile, enabled: ids(config.enabled), disabled: ids(config.disabled) };
}

/** Reads one config file: `undefined` when it does not exist, a reason string when it exists but cannot be used. */
function inspect(path: string): ModulesConfig | string | undefined {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		return `cannot be read (${errorText(error)})`;
	}
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (error) {
		return `is not valid JSON (${errorText(error)})`;
	}
	if (!isRecord(raw)) return "is not a JSON object";
	if (raw.profile !== undefined && raw.profile !== "full" && raw.profile !== "lite") return `has profile ${JSON.stringify(raw.profile)}, not "full" or "lite"`;
	for (const key of ["enabled", "disabled"] as const) {
		const list = raw[key];
		if (list !== undefined && !(Array.isArray(list) && list.every((id) => typeof id === "string"))) return `has "${key}" that is not a list of module ids`;
	}
	return { profile: raw.profile === "lite" ? "lite" : "full", enabled: ids(raw.enabled), disabled: ids(raw.disabled) };
}

export function loadModulesConfig(dataDir: string): ModulesConfigLoad {
	const path = modulesConfigPath(dataDir);
	const found = inspect(path);
	if (found === undefined) return { config: { ...DEFAULTS }, source: "default" };
	if (typeof found !== "string") return { config: found, source: "file" };
	const good = inspect(lastGoodPath(dataDir));
	const fallback = good !== undefined && typeof good !== "string" ? good : undefined;
	return {
		config: fallback ?? { ...SAFE },
		source: fallback ? "last-good" : "safe",
		problem: `omo-mods: ${path} ${found}. Loaded ${fallback ? "the last working module selection" : "the lite profile"} instead. ` +
			`Fix the file, or change modules with /mods modules: the broken file is then kept as ${basename(path)}.broken-<time>.`,
	};
}

export function readModulesConfig(dataDir: string): ModulesConfig {
	return loadModulesConfig(dataDir).config;
}

/** Keeps a copy of a config that loaded or saved cleanly; a later broken `modules.json` falls back to it. */
export function rememberModulesConfig(dataDir: string, config: ModulesConfig): void {
	const value = normalize(config);
	const kept = inspect(lastGoodPath(dataDir));
	if (kept !== undefined && JSON.stringify(kept) === JSON.stringify(value)) return;
	writeJsonAtomic(lastGoodPath(dataDir), value);
}

/**
 * Saves the config. A `modules.json` that exists but cannot be used is renamed aside first, never overwritten, so a
 * hand edit with one typo survives; returns that backup path. A failed rename aborts the save.
 */
export function writeModulesConfig(dataDir: string, config: ModulesConfig, now = Date.now()): string | undefined {
	const path = modulesConfigPath(dataDir);
	let backup: string | undefined;
	if (typeof inspect(path) === "string") {
		backup = `${path}.broken-${now}`;
		renameSync(path, backup);
	}
	writeJsonAtomic(path, normalize(config));
	rememberModulesConfig(dataDir, config);
	return backup;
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

/** Apply every module id or reject the whole change if any id is unknown. */
export function changeModules(config: ModulesConfig, words: readonly string[], all: readonly string[]): ModulesConfig {
	const [verb, ...ids] = words;
	const usage = `usage: /mods modules [list|lite|full|on <id>...|off <id>...]; ids: ${all.join(", ")}`;
	if ((verb === "lite" || verb === "full") && ids.length === 0) return { profile: verb, enabled: [], disabled: [] };
	if ((verb === "on" || verb === "off") && ids.length > 0) {
		const unknown = ids.filter((id) => !all.includes(id));
		if (unknown.length) throw new Error(`unknown module${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}; ${usage}`);
		const targets = new Set(ids);
		const enabled = config.enabled.filter((x) => !targets.has(x));
		const disabled = config.disabled.filter((x) => !targets.has(x));
		return verb === "on" ? { ...config, enabled: [...enabled, ...targets], disabled } : { ...config, enabled, disabled: [...disabled, ...targets] };
	}
	throw new Error(usage);
}
