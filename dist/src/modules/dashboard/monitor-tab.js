import { join } from "node:path";
import { defaultCoreExec, parseAppLs } from "../../shared/herdr-core.js";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.js";
import { dashboardDir } from "./config.js";
import { agentLabel } from "./render.js";
export function nativeAgentTabs(owner, exec = defaultCoreExec, dataDir) {
    const statePath = dataDir ? join(dashboardDir(dataDir), "native-agents", `${owner.replace(/[^\w.-]/g, "_")}.json`) : undefined;
    const appDo = async (name, args) => {
        const result = JSON.parse(await exec("app", ["do", name, JSON.stringify(args)]));
        if (!isRecord(result) || typeof result.error === "string")
            throw new Error(isRecord(result) ? String(result.error) : "Invalid Herdr.app response");
        return result;
    };
    return {
        async open(taskId, label) {
            const listing = await exec("app", ["ls"]);
            const space = parseAppLs(listing).find((pane) => pane.terminal === owner)?.spaceId;
            if (!space)
                throw new Error("The session's terminal is not in Herdr.app");
            const raw = JSON.parse(listing);
            const liveTabIds = new Set();
            for (const entry of isRecord(raw) && Array.isArray(raw.spaces) ? raw.spaces : []) {
                if (isRecord(entry) && entry.id === space && Array.isArray(entry.tabs)) {
                    for (const tab of entry.tabs)
                        if (isRecord(tab) && typeof tab.id === "string")
                            liveTabIds.add(tab.id);
                }
            }
            const state = statePath ? readJson(statePath, {}) : {};
            const tracked = typeof state[taskId] === "string" ? state[taskId] : undefined;
            if (tracked && liveTabIds.has(tracked))
                return tracked;
            const created = await appDo("tab.new", { name: label, space, mod: "omo-agent-view", props: { taskId, owner, machine: null }, focus: false });
            if (typeof created.tab !== "string")
                throw new Error("Herdr.app did not report the agent tab");
            if (statePath) {
                const next = {};
                for (const [k, v] of Object.entries(state))
                    if (typeof v === "string" && liveTabIds.has(v))
                        next[k] = v;
                next[taskId] = created.tab;
                writeJsonAtomic(statePath, next);
            }
            return created.tab;
        },
        async close(tabId) {
            await appDo("tab.close", { id: tabId });
            if (statePath) {
                const state = readJson(statePath, {});
                let changed = false;
                const next = {};
                for (const [k, v] of Object.entries(state)) {
                    if (v === tabId) {
                        changed = true;
                        continue;
                    }
                    if (typeof v === "string")
                        next[k] = v;
                }
                if (changed)
                    writeJsonAtomic(statePath, next);
            }
        },
        async live() {
            const raw = JSON.parse(await exec("app", ["ls"]));
            const ids = new Set();
            for (const space of isRecord(raw) && Array.isArray(raw.spaces) ? raw.spaces : []) {
                for (const tab of isRecord(space) && Array.isArray(space.tabs) ? space.tabs : [])
                    if (isRecord(tab) && typeof tab.id === "string")
                        ids.add(tab.id);
            }
            return ids;
        },
    };
}
/** Uses the same app transport as the Herdr core adapter; terminal tabs remain the legacy fallback. */
export async function openAgentMonitor(task, deps) {
    const exec = deps.exec ?? defaultCoreExec;
    let listing;
    try {
        listing = await exec("app", ["ls"]);
    }
    catch {
        await deps.fallback();
        return;
    }
    const owner = parseAppLs(listing).find((pane) => pane.terminal === deps.owner);
    if (!owner) {
        await deps.fallback();
        return;
    }
    const statePath = join(dashboardDir(deps.dataDir), "native-agents", `${deps.owner.replace(/[^\w.-]/g, "_")}.json`);
    const state = readJson(statePath, {});
    const tabs = new Map();
    const raw = JSON.parse(listing);
    let ownedTabs = [];
    for (const space of isRecord(raw) && Array.isArray(raw.spaces) ? raw.spaces : []) {
        if (isRecord(space) && space.id === owner.spaceId && Array.isArray(space.tabs))
            ownedTabs = space.tabs;
    }
    for (const [taskId, tabId] of Object.entries(state)) {
        if (typeof tabId === "string" && ownedTabs.some((tab) => isRecord(tab) && tab.id === tabId))
            tabs.set(taskId, tabId);
    }
    // Recover existing native tabs even if a previous writer stopped after creating the tab.
    const existing = ownedTabs.find((tab) => isRecord(tab) && tab.mod === "omo-agent-view" && isRecord(tab.props) && tab.props.taskId === task.id && tab.props.owner === deps.owner);
    const known = tabs.get(task.id) ?? (isRecord(existing) && typeof existing.id === "string" ? existing.id : undefined);
    const appDo = async (name, args) => {
        const result = JSON.parse(await exec("app", ["do", name, JSON.stringify(args)]));
        if (!isRecord(result) || typeof result.error === "string")
            throw new Error(isRecord(result) ? String(result.error) : "Invalid Herdr.app response");
        return result;
    };
    if (known) {
        await appDo("tab.select", { id: known });
        tabs.set(task.id, known);
    }
    else {
        const created = await appDo("tab.new", { name: agentLabel(task), space: owner.spaceId, mod: "omo-agent-view", props: { taskId: task.id, owner: deps.owner, machine: null } });
        if (typeof created.tab !== "string")
            throw new Error("Herdr.app did not report the monitor tab");
        tabs.set(task.id, created.tab);
    }
    writeJsonAtomic(statePath, Object.fromEntries(tabs));
}
