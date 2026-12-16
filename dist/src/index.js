import { MODULE_INFO, MODULE_LOADERS } from "./modules/registry.js";
import { health } from "./shared/health.js";
import { errorText } from "./shared/data.js";
import { changeModules, enabledModules, loadModulesConfig, moduleRows, rememberModulesConfig, writeModulesConfig } from "./shared/modules-config.js";
import { extensionDataDir, extensionPackageRoot, resolveAgentDir } from "./shared/paths.js";
import { isEarly } from "./shared/early-start.js";
import { refreshOmoVersionInfo } from "./shared/version.js";
export const MODULES = MODULE_INFO;
const TABS = ["chat", "usage", "skills", "activity", "setup"];
export default async function omoMods(pi) {
    const dataDir = extensionDataDir(resolveAgentDir());
    const moduleIds = MODULE_INFO.map(({ id }) => id);
    const modules = loadModulesConfig(dataDir);
    if (modules.source === "file") {
        try {
            rememberModulesConfig(dataDir, modules.config);
        }
        catch (error) {
            health.recordError("modules.json backup", error);
        }
    }
    if (modules.problem)
        health.recordError("modules.json", modules.problem);
    const enabled = enabledModules(moduleIds, modules.config);
    const loaded = new Map();
    // What this session actually reached per module, for /mods modules list. Only a failure is ever overwritten.
    const runtime = new Map();
    const fail = (id, stage, error) => {
        health.recordError(`module ${id}`, error);
        runtime.set(id, { state: "failed", stage, message: errorText(error) });
    };
    await Promise.all(MODULE_INFO.filter(({ id }) => enabled.has(id)).map(async ({ id }) => {
        try {
            const module = await MODULE_LOADERS[id]?.(enabled);
            if (module)
                loaded.set(id, module.default);
            else
                fail(id, "import", "no loader registered");
        }
        catch (error) {
            fail(id, "import", error);
        }
    }));
    let hubInstance;
    let hubLoading;
    let hubDataDir = dataDir;
    const sections = new Map();
    const getHub = () => {
        if (hubInstance)
            return Promise.resolve(hubInstance);
        hubLoading ??= import("./hub/hub.js").then(({ Hub }) => {
            hubInstance = new Hub();
            hubInstance.configure(hubDataDir);
            for (const section of sections.values())
                hubInstance.register(section);
            return hubInstance;
        });
        return hubLoading;
    };
    const hub = {
        configure: (dir) => {
            hubDataDir = dir;
            hubInstance?.configure(dir);
        },
        register: (section) => {
            sections.set(section.id, section);
            hubInstance?.register(section);
        },
        open: async (tab) => (await getHub()).open(tab),
        close: async () => {
            if (hubLoading)
                await hubLoading;
            await hubInstance?.close();
            hubInstance = undefined;
            hubLoading = undefined;
        },
    };
    pi.on("session_start", async (_event, ctx) => {
        hub.configure(extensionDataDir(ctx.agentDir));
        if (modules.problem && ctx.hasUI)
            ctx.ui.notify(modules.problem, "warning");
        void refreshOmoVersionInfo().catch(() => undefined);
    });
    pi.on("session_shutdown", async () => {
        await hub.close();
    });
    // Handler options (e.g. `{ previewSafe: true }`) must reach OmO: it skips its prompt-cache prewarm while any
    // before_agent_start handler looks preview-unsafe.
    const hostOn = pi.on.bind(pi);
    // A run that began before /reload can settle after it, and OmO then hands the retired generation's handlers a ctx that
    // throws StaleExtensionContextError on first use. That session is gone, so there is nothing left for the handler to do;
    // OmO's own UI queue drops the same error. Every other error still reaches OmO.
    const ignoreStale = (error) => {
        if (error instanceof Error && error.name === "StaleExtensionContextError")
            return undefined;
        throw error;
    };
    const on = (event, handler, options) => hostOn(event, (...args) => {
        try {
            const result = handler(...args);
            return result instanceof Promise ? result.catch(ignoreStale) : result;
        }
        catch (error) {
            return ignoreStale(error);
        }
    }, options);
    const starts = [];
    const modulePi = (id) => new Proxy(pi, {
        get(target, key) {
            if (key === "on") {
                return (event, handler, options) => {
                    if (event === "session_start")
                        starts.push({ id, handler, options });
                    else
                        on(event, handler, options);
                };
            }
            const value = Reflect.get(target, key);
            return typeof value === "function" ? value.bind(target) : value;
        },
    });
    // One module that cannot start (an OmO update moved what it needs) must not take every other module down with it.
    for (const { id } of MODULE_INFO) {
        try {
            const init = loaded.get(id);
            if (!init)
                continue;
            await init(modulePi(id), hub);
            runtime.set(id, { state: "running" });
        }
        catch (error) {
            fail(id, "init", error);
        }
    }
    for (const { id, handler, options } of [...starts.filter((entry) => isEarly(entry.handler)), ...starts.filter((entry) => !isEarly(entry.handler))]) {
        on("session_start", async (...args) => {
            await new Promise((resolve) => setImmediate(resolve));
            try {
                return await handler(...args);
            }
            catch (error) {
                if (error instanceof Error && error.name === "StaleExtensionContextError")
                    throw error;
                fail(id, "startup", error);
            }
        }, options);
    }
    if (enabled.has("dashboard")) {
        let dashboardLog;
        pi.on("tool_result", async (event) => {
            dashboardLog ??= await import("./modules/dashboard/log.js");
            const output = dashboardLog.backgroundOutput(event);
            if (output)
                pi.appendEntry(dashboardLog.JOB_OUTPUT_ENTRY, output);
        });
    }
    const command = (name, description) => pi.registerCommand(name, {
        description,
        argumentHint: "[chat|usage|skills|activity|setup|health|update|reload|modules]",
        getArgumentCompletions: (prefix) => [...TABS, "health", "update", "reload", "modules"].filter((t) => t.startsWith(prefix.trim())).map((t) => ({ value: t, label: t })),
        handler: async (args, ctx) => {
            const words = args.trim().split(/\s+/).filter(Boolean);
            if (words[0] === "modules") {
                try {
                    const { config, problem } = loadModulesConfig(dataDir);
                    if (words.length === 1 || words[1] === "list") {
                        const desired = enabledModules(moduleIds, config);
                        const differs = desired.size !== enabled.size || [...desired].some((id) => !enabled.has(id));
                        const rows = moduleRows(moduleIds, desired, runtime);
                        return ctx.ui.notify(`${problem ? `${problem}\n` : ""}Profile: ${config.profile}\n${rows.join("\n")}${differs ? "\n(reload to apply)" : ""}`, problem ? "warning" : "info");
                    }
                    const updated = changeModules(config, words.slice(1), moduleIds);
                    const backup = writeModulesConfig(dataDir, updated);
                    return ctx.ui.notify(`Saved. /mods reload to apply.${backup ? `\nThe broken modules.json was kept as ${backup}.` : ""}`, "info");
                }
                catch (error) {
                    return ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
                }
            }
            if (args.trim() === "health") {
                const { healthReport } = await import("./modules/guard/index.js");
                return ctx.ui.notify(healthReport(), "info");
            }
            if (args.trim() === "reload") {
                await ctx.reload();
                return;
            }
            if (args.trim() === "update") {
                const { gitUpdateCheckout, packageVersion, updateExtension } = await import("./modules/update.js");
                await updateExtension({
                    root: extensionPackageRoot(), version: packageVersion, gitUpdate: gitUpdateCheckout,
                    reload: () => ctx.reload(), notify: (text, level) => ctx.ui.notify(text, level),
                });
                return;
            }
            hub.configure(extensionDataDir(ctx.agentDir));
            const tab = TABS.includes(args.trim()) ? args.trim() : "usage";
            try {
                const url = await hub.open(tab);
                const { openInBrowser } = await import("./shared/open.js");
                openInBrowser(url);
                ctx.ui.notify(`OmO Mods dashboard: ${url}`, "info");
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
    command("mods", "Open the OmO Mods console (chat, usage, skills, activity, setup); /mods modules, /mods health, /mods update, /mods reload");
}
