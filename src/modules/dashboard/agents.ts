import type { TaskActivity } from "../activity/collect.ts";
import type { Herdr } from "../../shared/herdr.ts";
import { type AgentSlot, agentPaneCommand, readSlots, withSlotsLock, writeSlots } from "./config.ts";
import { type BackgroundJob, isJobKey, jobGlyph, jobKey, opensOwnTab } from "./jobs.ts";
import type { NativeAgentTabs } from "./monitor-tab.ts";

export interface TilerDeps {
	herdr: Herdr;
	dataDir: string;
	ownerPane: string;
	now?: () => number;
	/** Herdr.app: subagents get native omo-agent-view tabs (no process per tab); jobs keep terminal tabs. */
	native?: NativeAgentTabs;
}

const LABEL_MAX = 28;

/** The tab label: the agent's state glyph and its name, short enough for Herdr's tab bar. */
export function agentTabLabel(task: Pick<TaskActivity, "id" | "name" | "summary" | "state">): string {
	const name = task.name && task.name !== task.id ? task.name : task.summary || task.id;
	const glyph = task.state === "running" ? "▶" : task.state === "done" ? "✓" : task.state === "failed" ? "✗" : "·";
	const text = `${glyph} ${name}`;
	return text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX - 1)}…` : text;
}

export function jobTabLabel(job: BackgroundJob): string {
	const text = `${jobGlyph(job)} ${job.description}`;
	return text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX - 1)}…` : text;
}

/**
 * Each subagent gets its own background tab in the session's workspace, so the session's own tab keeps
 * its layout no matter how many agents run. Herdr.app's Agents panel lists them.
 */
async function openTab(deps: TilerDeps, label: string): Promise<{ paneId: string; tabId: string }> {
	const { workspaceId } = await deps.herdr.paneInfo(deps.ownerPane).catch(() => ({}) as { workspaceId?: string });
	const opened = await deps.herdr.openTab({ label, command: agentPaneCommand(deps.ownerPane), ...(workspaceId ? { workspace: workspaceId } : {}) });
	return opened;
}

/** Closes the slot's tab, or its pane for a slot opened by a version that tiled agents in the column. */
async function closeSlot(deps: TilerDeps, slot: AgentSlot): Promise<void> {
	if (slot.native && slot.tabId) await deps.native?.close(slot.tabId);
	else if (slot.tabId) await deps.herdr.closeTab(slot.tabId);
	else await deps.herdr.close(slot.paneId);
}

async function living(deps: TilerDeps, slots: readonly AgentSlot[]): Promise<AgentSlot[]> {
	const tabs = slots.some((slot) => slot.native) ? await deps.native?.live().catch(() => undefined) : undefined;
	const alive = await Promise.all(slots.map(async (slot) => slot.native ? Boolean(slot.tabId && tabs?.has(slot.tabId)) : deps.herdr.alive(slot.paneId)));
	return slots.filter((_, index) => alive[index]);
}

/** A subagent's native tab where Herdr.app can open one, else a terminal tab running the agent view. */
async function openSlot(deps: TilerDeps, key: string, label: string): Promise<Pick<AgentSlot, "paneId" | "tabId" | "native">> {
	if (deps.native && !isJobKey(key)) {
		try {
			const tabId = await deps.native.open(key, label);
			return { paneId: `native:${tabId}`, tabId, native: true };
		} catch { /* falls back to a terminal tab below */ }
	}
	return openTab(deps, label);
}

/** Reopen finished work pinned, or focus the already live tab without duplicating it. */
export async function showAgentPane(deps: TilerDeps, task: TaskActivity): Promise<void> {
	await withSlotsLock(deps.dataDir, deps.ownerPane, async () => {
		const slots = await living(deps, readSlots(deps.dataDir, deps.ownerPane));
		let slot = slots.find((entry) => entry.taskId === task.id);
		if (!slot) {
			const opened = await openTab(deps, agentTabLabel(task));
			slot = { ...opened, taskId: task.id, assignedAt: deps.now?.() ?? Date.now(), pinned: true };
			slots.push(slot);
		} else slot.pinned = true;
		writeSlots(deps.dataDir, deps.ownerPane, slots);
		if (slot.tabId) await deps.herdr.focusTab(slot.tabId);
		else await deps.herdr.focusAgent(slot.paneId);
	});
}

/**
 * Gives every running subagent of the session, and every live monitor or background command, its own
 * tab and closes the tab as soon as that work ends, so no finished screen lingers to be mistaken for
 * live work. Subagents come first when tabs run short. A tab the person reopened for finished work
 * (`pinned`) stays until they close it; tabs closed by hand are forgotten. New tabs open only below
 * `max`. Returns the panes opened (with the task or job key each shows) and the panes closed.
 */
export async function syncAgentPanes(deps: TilerDeps, tasks: readonly TaskActivity[], max: number, jobs: readonly BackgroundJob[] = []): Promise<{ opened: string[]; assigned: string[]; closed: string[] }> {
	const now = deps.now?.() ?? Date.now();
	const running = new Map<string, string>([
		...tasks.filter((task) => task.state === "running").map((task) => [task.id, agentTabLabel(task)] as const),
		...jobs.filter(opensOwnTab).map((job) => [jobKey(job), jobTabLabel(job)] as const),
	]);
	const retained = (slot: AgentSlot): boolean => slot.pinned === true && (!isJobKey(slot.taskId) || slot.job !== undefined || jobs.some((job) => jobKey(job) === slot.taskId));
	const known = readSlots(deps.dataDir, deps.ownerPane);
	const waiting = [...running.keys()].filter((id) => !known.some((slot) => slot.taskId === id));
	const finished = known.filter((slot) => !retained(slot) && (!slot.taskId || !running.has(slot.taskId)));
	if (waiting.length === 0 && finished.length === 0 && known.length === 0) return { opened: [], assigned: [], closed: [] };
	return withSlotsLock(deps.dataDir, deps.ownerPane, async () => {
		let slots = await living(deps, readSlots(deps.dataDir, deps.ownerPane));
		const closed: string[] = [];
		for (const slot of slots.filter((s) => !retained(s) && (!s.taskId || !running.has(s.taskId)))) {
			await closeSlot(deps, slot);
			closed.push(slot.paneId);
		}
		slots = slots.filter((slot) => !closed.includes(slot.paneId));
		writeSlots(deps.dataDir, deps.ownerPane, slots);
		const opened: string[] = [];
		const assigned: string[] = [];
		const pending = [...running].filter(([key]) => !slots.some((slot) => slot.taskId === key));
		for (const [key, label] of pending) {
			if (slots.length >= max) break;
			const { paneId, tabId, native } = await openSlot(deps, key, label);
			slots.push({ paneId, tabId, taskId: key, assignedAt: now, ...(native ? { native } : {}) });
			opened.push(paneId);
			assigned.push(key);
			writeSlots(deps.dataDir, deps.ownerPane, slots);
		}
		return { opened, assigned, closed };
	});
}

export async function closeAgentPanes(deps: TilerDeps): Promise<number> {
	return withSlotsLock(deps.dataDir, deps.ownerPane, async () => {
		const slots = await living(deps, readSlots(deps.dataDir, deps.ownerPane));
		writeSlots(deps.dataDir, deps.ownerPane, []);
		for (const slot of slots) await closeSlot(deps, slot);
		return slots.length;
	});
}
