import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LITE_MODULES, readModulesConfig } from "../../shared/modules-config.ts";
import { isRecord } from "../usage/util.ts";
import { anthropicSetupState } from "../anthropic/store.ts";
import type { AnthropicPolicy } from "../anthropic/config.ts";

export interface SetupAnthropicState {
	catalog: Array<{ id: string; name: string }>;
	policies: Array<AnthropicPolicy & { keyPresent: boolean }>;
	watchdogs: { streamStartTimeoutMs?: number; idleTimeoutMs?: number };
}
export interface SetupState {
	paths: { omoConfig: string; settings: string; auth: string; models: string };
	defaults: { provider?: string; model?: string; thinking?: string };
	presets: Array<{ name: string; model: string; reasoning?: string }>;
	agents: Array<{ name: string; models: string[] }>;
	categories: Array<{ name: string; models: string[] }>;
	providers: Array<{ id: string; type: string; accounts: Array<{ name: string; label?: string; blocked: boolean }>; pinned?: string }>;
	customProviders: Array<{ id: string; baseUrl?: string; api?: string; models: number; hasKey: boolean }>;
	modules: { profile: "full" | "lite"; available: Array<{ id: string; description: string; enabled: boolean }> };
	remote: { available: boolean; text: string };
	anthropic: SetupAnthropicState;
	errors: string[];
}

/** Parses JSON with `//` and `/* *\/` comments and trailing commas. */
export function parseJsonc(text: string): unknown {
	let out = "";
	let i = 0;
	while (i < text.length) {
		const c = text[i] as string;
		if (c === '"') {
			let j = i + 1;
			while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
			out += text.slice(i, j + 1);
			i = j + 1;
		} else if (c === "/" && text[i + 1] === "/") {
			while (i < text.length && text[i] !== "\n") i++;
		} else if (c === "/" && text[i + 1] === "*") {
			const end = text.indexOf("*/", i + 2);
			i = end === -1 ? text.length : end + 2;
		} else {
			out += c;
			i++;
		}
	}
	return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

function str(value: unknown): string | undefined {
	return typeof value === "string" && value !== "" ? value : undefined;
}

function strings(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
}

function byName<T extends { name: string }>(items: T[]): T[] {
	return items.sort((a, b) => a.name.localeCompare(b.name));
}

function load(path: string, label: string, errors: string[], parse: (text: string) => unknown = JSON.parse): Record<string, unknown> {
	try {
		const parsed = parse(readFileSync(path, "utf8"));
		if (isRecord(parsed)) return parsed;
		errors.push(`${label} is not a JSON object`);
	} catch (error) {
		const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
		errors.push(missing ? `${label} not found` : `${label} is not valid JSON`);
	}
	return {};
}

function named(value: unknown): Array<[string, Record<string, unknown>]> {
	return isRecord(value) ? Object.entries(value).filter((e): e is [string, Record<string, unknown>] => isRecord(e[1])) : [];
}

export function readSetupState(o: { agentDir: string; home: string; dataDir: string; moduleInfo: readonly { id: string; description: string }[]; remoteText?: string; remoteAvailable?: boolean; anthropicCatalog?: readonly { id: string; name: string }[] }): SetupState {
	const errors: string[] = [];
	const jsonc = join(o.home, ".omo", "omo.jsonc");
	const json = join(o.home, ".omo", "omo.json");
	let omoPath = jsonc;
	try {
		readFileSync(jsonc);
	} catch {
		try {
			readFileSync(json);
			omoPath = json;
		} catch {
			// neither exists: load() reports the missing omo.jsonc
		}
	}
	const paths = { omoConfig: omoPath, settings: join(o.agentDir, "settings.json"), auth: join(o.agentDir, "auth.json"), models: join(o.agentDir, "models.json") };
	const omo = load(paths.omoConfig, "omo.jsonc", errors, parseJsonc);
	const settings = load(paths.settings, "settings.json", errors);
	const auth = load(paths.auth, "auth.json", errors);
	const models = load(paths.models, "models.json", errors);
	const anthropic: SetupAnthropicState = { catalog: (o.anthropicCatalog ?? []).map(({ id, name }) => ({ id, name })), policies: [], watchdogs: {} };
	try {
		const managed = anthropicSetupState(o.agentDir);
		anthropic.policies = managed.policies;
		anthropic.watchdogs = managed.watchdogs;
	} catch (error) {
		errors.push(`Anthropic setup: ${error instanceof Error ? error.message : String(error)}`);
	}

	const providers: SetupState["providers"] = Object.entries(auth)
		.filter((e): e is [string, Record<string, unknown>] => isRecord(e[1]))
		.map(([id, entry]) => {
			const list = Array.isArray(entry.accounts) ? entry.accounts.filter(isRecord) : [];
			const accounts = list.length
				? list.map((a, n) => ({
						name: str(a.name) ?? `account-${n + 1}`,
						...(str(a.displayName) ? { label: str(a.displayName) as string } : {}),
						blocked: typeof a.blockedUntil === "number" && a.blockedUntil > Date.now(),
					}))
				: [{ name: "default", blocked: false }];
			const pinned = str(entry.pinned);
			return { id, type: str(entry.type) ?? "unknown", accounts, ...(pinned ? { pinned } : {}) };
		})
		.sort((a, b) => a.id.localeCompare(b.id));
	// Providers OmO can use without an auth.json entry (an API key in the environment, e.g. ZAI_API_KEY): the
	// usage catalog marks their models available, so they are signed in too and belong in this list.
	const catalog = load(join(o.dataDir, "usage", "models.json"), "usage models", []);
	const signedIn = new Set(providers.map((p) => p.id));
	for (const model of Object.values(catalog)) {
		if (!isRecord(model) || model.available !== true) continue;
		const id = str(model.provider);
		if (!id || signedIn.has(id) || id.endsWith("-subscription")) continue;
		signedIn.add(id);
		providers.push({ id, type: "env", accounts: [{ name: "default", blocked: false }] });
	}
	providers.sort((a, b) => a.id.localeCompare(b.id));

	const customProviders = named(models.providers)
		.map(([id, p]) => ({ id, ...(str(p.baseUrl) ? { baseUrl: str(p.baseUrl) as string } : {}), ...(str(p.api) ? { api: str(p.api) as string } : {}), models: Array.isArray(p.models) ? p.models.length : 0, hasKey: str(p.apiKey) !== undefined }))
		.sort((a, b) => a.id.localeCompare(b.id));

	const config = readModulesConfig(o.dataDir);
	const available = o.moduleInfo.map((m) => {
		const base = config.profile === "lite" ? LITE_MODULES.includes(m.id) : true;
		return { id: m.id, description: m.description, enabled: (base || config.enabled.includes(m.id)) && !config.disabled.includes(m.id) };
	});

	const defaults: SetupState["defaults"] = {};
	for (const [key, field] of [["provider", "defaultProvider"], ["model", "defaultModel"], ["thinking", "defaultThinkingLevel"]] as const) {
		const v = str(settings[field]);
		if (v) defaults[key] = v;
	}

	return {
		paths,
		defaults,
		presets: byName(named(omo.models).map(([name, p]) => ({ name, model: str(p.model) ?? "", ...(str(p.reasoning) ? { reasoning: str(p.reasoning) as string } : {}) }))),
		agents: byName(named(omo.agents).map(([name, a]) => ({ name, models: strings(a.models) }))),
		categories: byName(named(omo.categories).map(([name, c]) => ({ name, models: strings(c.models) }))),
		providers,
		customProviders,
		modules: { profile: config.profile, available },
		remote: { available: o.remoteAvailable ?? false, text: o.remoteText ?? "" },
		anthropic,
		errors,
	};
}
