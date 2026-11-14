import { join } from "node:path";
import { defaultCoreExec, type CoreExec, parseAppLs } from "../../shared/herdr-core.ts";
import { isRecord, readJson, writeJsonAtomic } from "../usage/util.ts";
import { dashboardDir } from "./config.ts";
import { agentLabel, type SubagentView } from "./render.ts";

/** Uses the same app transport as the Herdr core adapter; terminal tabs remain the legacy fallback. */
export async function openAgentMonitor(task: SubagentView, deps: {
	dataDir: string;
	owner: string;
	fallback(): Promise<unknown>;
	exec?: CoreExec;
}): Promise<void> {
	const exec = deps.exec ?? defaultCoreExec;
	let listing: string;
	try { listing = await exec("app", ["ls"]); }
	catch { await deps.fallback(); return; }
	const owner = parseAppLs(listing).find((pane) => pane.terminal === deps.owner);
	if (!owner) { await deps.fallback(); return; }
	const statePath = join(dashboardDir(deps.dataDir), "native-agents", `${deps.owner.replace(/[^\w.-]/g, "_")}.json`);
	const state = readJson<Record<string, unknown>>(statePath, {});
	const tabs = new Map<string, string>();
	const raw: unknown = JSON.parse(listing);
	let ownedTabs: unknown[] = [];
	for (const space of isRecord(raw) && Array.isArray(raw.spaces) ? raw.spaces : []) {
		if (isRecord(space) && space.id === owner.spaceId && Array.isArray(space.tabs)) ownedTabs = space.tabs;
	}
	for (const [taskId, tabId] of Object.entries(state)) {
		if (typeof tabId === "string" && ownedTabs.some((tab) => isRecord(tab) && tab.id === tabId)) tabs.set(taskId, tabId);
	}
	// Recover existing native tabs even if a previous writer stopped after creating the tab.
	const existing = ownedTabs.find((tab) => isRecord(tab) && tab.mod === "omo-agent-view" && isRecord(tab.props) && tab.props.taskId === task.id && tab.props.owner === deps.owner);
	const known = tabs.get(task.id) ?? (isRecord(existing) && typeof existing.id === "string" ? existing.id : undefined);
	const appDo = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
		const result: unknown = JSON.parse(await exec("app", ["do", name, JSON.stringify(args)]));
		if (!isRecord(result) || typeof result.error === "string") throw new Error(isRecord(result) ? String(result.error) : "Invalid Herdr.app response");
		return result;
	};
	if (known) {
		await appDo("tab.select", { id: known });
		tabs.set(task.id, known);
	} else {
		const created = await appDo("tab.new", { name: agentLabel(task), space: owner.spaceId, mod: "omo-agent-view", props: { taskId: task.id, owner: deps.owner, machine: null } });
		if (typeof created.tab !== "string") throw new Error("Herdr.app did not report the monitor tab");
		tabs.set(task.id, created.tab);
	}
	writeJsonAtomic(statePath, Object.fromEntries(tabs));
}
