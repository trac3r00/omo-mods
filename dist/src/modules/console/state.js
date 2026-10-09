import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LITE_MODULES, readModulesConfig } from "../../shared/modules-config.js";
import { isRecord } from "../usage/util.js";
import { anthropicSetupState } from "../anthropic/store.js";
/** Parses JSON with `//` and `/* *\/` comments and trailing commas. */
export function parseJsonc(text) {
    let out = "";
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === '"') {
            let j = i + 1;
            while (j < text.length && text[j] !== '"')
                j += text[j] === "\\" ? 2 : 1;
            out += text.slice(i, j + 1);
            i = j + 1;
        }
        else if (c === "/" && text[i + 1] === "/") {
            while (i < text.length && text[i] !== "\n")
                i++;
        }
        else if (c === "/" && text[i + 1] === "*") {
            const end = text.indexOf("*/", i + 2);
            i = end === -1 ? text.length : end + 2;
        }
        else {
            out += c;
            i++;
        }
    }
    return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}
function str(value) {
    return typeof value === "string" && value !== "" ? value : undefined;
}
function strings(value) {
    return Array.isArray(value) ? value.filter((x) => typeof x === "string") : [];
}
function byName(items) {
    return items.sort((a, b) => a.name.localeCompare(b.name));
}
function load(path, label, errors, parse = JSON.parse) {
    try {
        const parsed = parse(readFileSync(path, "utf8"));
        if (isRecord(parsed))
            return parsed;
        errors.push(`${label} is not a JSON object`);
    }
    catch (error) {
        const missing = error.code === "ENOENT";
        errors.push(missing ? `${label} not found` : `${label} is not valid JSON`);
    }
    return {};
}
function named(value) {
    return isRecord(value) ? Object.entries(value).filter((e) => isRecord(e[1])) : [];
}
export function readSetupState(o) {
    const errors = [];
    const jsonc = join(o.home, ".omo", "omo.jsonc");
    const json = join(o.home, ".omo", "omo.json");
    let omoPath = jsonc;
    try {
        readFileSync(jsonc);
    }
    catch {
        try {
            readFileSync(json);
            omoPath = json;
        }
        catch {
            // neither exists: load() reports the missing omo.jsonc
        }
    }
    const paths = { omoConfig: omoPath, settings: join(o.agentDir, "settings.json"), auth: join(o.agentDir, "auth.json"), models: join(o.agentDir, "models.json") };
    const omo = load(paths.omoConfig, "omo.jsonc", errors, parseJsonc);
    const settings = load(paths.settings, "settings.json", errors);
    const auth = load(paths.auth, "auth.json", errors);
    const models = load(paths.models, "models.json", errors);
    const anthropic = { catalog: (o.anthropicCatalog ?? []).map(({ id, name }) => ({ id, name })), policies: [], watchdogs: {} };
    try {
        const managed = anthropicSetupState(o.agentDir);
        anthropic.policies = managed.policies;
        anthropic.watchdogs = managed.watchdogs;
    }
    catch (error) {
        errors.push(`Anthropic setup: ${error instanceof Error ? error.message : String(error)}`);
    }
    const providers = Object.entries(auth)
        .filter((e) => isRecord(e[1]))
        .map(([id, entry]) => {
        const list = Array.isArray(entry.accounts) ? entry.accounts.filter(isRecord) : [];
        const accounts = list.length
            ? list.map((a, n) => ({
                name: str(a.name) ?? `account-${n + 1}`,
                ...(str(a.displayName) ? { label: str(a.displayName) } : {}),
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
        if (!isRecord(model) || model.available !== true)
            continue;
        const id = str(model.provider);
        if (!id || signedIn.has(id) || id.endsWith("-subscription"))
            continue;
        signedIn.add(id);
        providers.push({ id, type: "env", accounts: [{ name: "default", blocked: false }] });
    }
    providers.sort((a, b) => a.id.localeCompare(b.id));
    const customProviders = named(models.providers)
        .map(([id, p]) => ({ id, ...(str(p.baseUrl) ? { baseUrl: str(p.baseUrl) } : {}), ...(str(p.api) ? { api: str(p.api) } : {}), models: Array.isArray(p.models) ? p.models.length : 0, hasKey: str(p.apiKey) !== undefined }))
        .sort((a, b) => a.id.localeCompare(b.id));
    const config = readModulesConfig(o.dataDir);
    const available = o.moduleInfo.map((m) => {
        const base = config.profile === "lite" ? LITE_MODULES.includes(m.id) : true;
        return { id: m.id, description: m.description, enabled: (base || config.enabled.includes(m.id)) && !config.disabled.includes(m.id) };
    });
    const defaults = {};
    for (const [key, field] of [["provider", "defaultProvider"], ["model", "defaultModel"], ["thinking", "defaultThinkingLevel"]]) {
        const v = str(settings[field]);
        if (v)
            defaults[key] = v;
    }
    return {
        paths,
        defaults,
        presets: byName(named(omo.models).map(([name, p]) => ({ name, model: str(p.model) ?? "", ...(str(p.reasoning) ? { reasoning: str(p.reasoning) } : {}) }))),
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
