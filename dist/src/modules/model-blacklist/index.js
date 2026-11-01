import { extensionDataDir } from "../../shared/paths.js";
import { blacklistConfigPath, blockedBy, parseBlacklistConfig, readBlacklistConfig, writeBlacklistConfig } from "./config.js";
import { applyModelBlacklist } from "./runtime.js";
const policyKey = Symbol.for("omo-mods.model-blacklist.runtime-policies");
const existingPolicies = Reflect.get(globalThis, policyKey);
const runtimePolicies = existingPolicies instanceof WeakMap ? existingPolicies : new WeakMap();
Reflect.set(globalThis, policyKey, runtimePolicies);
export default function modelBlacklistModule(pi, _hub) {
    let active = [];
    let blocked = [];
    let failure;
    pi.on("session_start", async (_event, ctx) => {
        try {
            const dataDir = extensionDataDir(ctx.agentDir);
            let policy = runtimePolicies.get(ctx.modelRegistry.modelRuntime);
            if (!policy) {
                const models = ctx.modelRegistry.getAvailable();
                const saved = readBlacklistConfig(dataDir).models;
                const excluded = await applyModelBlacklist(ctx.modelRegistry, saved);
                policy = { models, active: saved, blocked: excluded };
                runtimePolicies.set(ctx.modelRegistry.modelRuntime, policy);
            }
            const models = policy.models;
            active = policy.active;
            blocked = policy.blocked;
            failure = undefined;
            ctx.ui.setStatus("omo-mods.model-blacklist", active.length > 0 ? `Models blocked: ${blocked.length}` : undefined);
            if ("setModelBlacklist" in ctx.ui && typeof ctx.ui.setModelBlacklist === "function") {
                ctx.ui.setModelBlacklist({
                    getModels: () => models,
                    getState: (model) => {
                        const id = `${model.provider}/${model.id}`;
                        const rule = blockedBy(id, readBlacklistConfig(dataDir).models);
                        return { blocked: rule !== undefined, activeBlocked: blockedBy(id, active) !== undefined, ...(rule ? { rule } : {}) };
                    },
                    toggle: (model) => {
                        const id = `${model.provider}/${model.id}`;
                        const exact = id.replace(/[\\*?[\]{}()!+@]/g, "\\$&");
                        const saved = readBlacklistConfig(dataDir).models;
                        const allow = blockedBy(id, saved) !== undefined;
                        const rules = saved.filter((rule) => rule !== exact && rule !== `!${exact}`);
                        if ((blockedBy(id, rules) !== undefined) === allow)
                            rules.push(allow ? `!${exact}` : exact);
                        writeBlacklistConfig(dataDir, { models: rules });
                    },
                });
            }
        }
        catch (error) {
            failure = error instanceof Error ? error.message : String(error);
            ctx.ui.setStatus("omo-mods.model-blacklist", "Model blacklist: error");
            ctx.ui.notify(failure, "error");
        }
    });
    pi.on("tool_call", (event) => {
        if (failure && ["task", "workpool", "workflow"].includes(event.toolName)) {
            return { block: true, reason: failure };
        }
    });
    pi.registerCommand("model-blacklist", {
        description: "List blocked models or save ordered exclusion patterns; restart OmO to apply",
        argumentHint: "[status|set <JSON array>|clear]",
        getArgumentCompletions: (prefix) => ["status", "set", "clear"]
            .filter((value) => value.startsWith(prefix.trim())).map((value) => ({ value, label: value })),
        handler: async (args, ctx) => {
            const dataDir = extensionDataDir(ctx.agentDir);
            const input = args.trim();
            try {
                if (input === "clear" || input.startsWith("set ")) {
                    const config = parseBlacklistConfig({ models: input === "clear" ? [] : JSON.parse(input.slice(4)) });
                    writeBlacklistConfig(dataDir, config);
                    ctx.ui.notify(`Saved ${config.models.length} model blacklist rules to ${blacklistConfigPath(dataDir)}.\nStart a fresh OmO process to apply; existing sessions keep their current catalog.`, "info");
                    return;
                }
                if (input !== "" && input !== "status") {
                    ctx.ui.notify("Usage: /model-blacklist [status|set <JSON array>|clear]", "error");
                    return;
                }
                const saved = readBlacklistConfig(dataDir).models;
                const pending = JSON.stringify(saved) !== JSON.stringify(active);
                const rows = blocked.map(({ model, rule }) => `${model} (${rule})`);
                ctx.ui.notify([
                    `Model blacklist: ${failure ? "error" : `${blocked.length} blocked`}`,
                    `Settings: ${blacklistConfigPath(dataDir)}`,
                    ...active.map((rule) => `Rule: ${rule}`),
                    ...rows,
                    ...(failure ? [failure] : []),
                    ...(pending ? ["Saved rules differ; start a fresh OmO process to apply."] : []),
                    ...(active.length > 0 ? ["Blocked models are removed from the catalog, including manual task selection."] : []),
                ].join("\n"), failure ? "error" : "info");
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
