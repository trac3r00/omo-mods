import type { TaskActivity } from "../activity/collect.ts";
import type { Herdr } from "../../shared/herdr.ts";
import { type AgentSlot, agentPaneCommand, navigatorPaneSpec, readSlots, withSlotsLock, writeSlots } from "./config.ts";
import { type BackgroundJob, isJobKey, jobGlyph, jobKey, opensOwnTab } from "./jobs.ts";

export interface TilerDeps {
	herdr: Herdr;
	dataDir: string;
	ownerPane: string;
	/** Opens the agent column (clock and the OmO Agents roster) on first use, so the tabs have a place to be checked from. */
	roster?: () => Promise<string | undefined>;
	now?: () => number;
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

/** What a tab shows: a subagent's task id or a background job's key, and whether it closes by itself when the work ends. */
interface TabTarget {
	key: string;
	label: string;
	closesWhenDone: boolean;
	job?: BackgroundJob;
}

/**
 * Each subagent gets its own background tab in the session's workspace, so the session's own tab keeps
 * its layout no matter how many agents run: the roster in the agent column is where they are checked
 * on and opened from.
 */
async function openTab(deps: TilerDeps, label: string): Promise<{ paneId: string; tabId: string }> {
	const { workspaceId } = await deps.herdr.paneInfo(deps.ownerPane).catch(() => ({}) as { workspaceId?: string });
	const opened = await deps.herdr.openTab({ label, command: agentPaneCommand(deps.ownerPane), ...(workspaceId ? { workspace: workspaceId } : {}) });
	// The agent's work stays usable without its navigator, so a failed split only costs the shortcut back.
	await deps.herdr.split(navigatorPaneSpec(deps.ownerPane, opened.paneId, NAVIGATOR_COLUMNS)).catch(() => undefined);
	return opened;
}

/** Starting width of an agent tab's navigator; the roster then keeps the agent column's width setting. */
const NAVIGATOR_COLUMNS = 48;

/** Closes the slot's tab, or its pane for a slot opened by a version that tiled agents in the column. */
async function closeSlot(deps: TilerDeps, slot: AgentSlot): Promise<void> {
	if (slot.tabId) await deps.herdr.closeTab(slot.tabId);
	else await deps.herdr.close(slot.paneId);
}

async function living(deps: TilerDeps, slots: readonly AgentSlot[]): Promise<AgentSlot[]> {
	const alive = await Promise.all(slots.map((slot) => deps.herdr.alive(slot.paneId)));
	return slots.filter((_, index) => alive[index]);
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
		if (pending.length > 0 && slots.length < max) await deps.roster?.();
		for (const [key, label] of pending) {
			if (slots.length >= max) break;
			const { paneId, tabId } = await openTab(deps, label);
			slots.push({ paneId, tabId, taskId: key, assignedAt: now });
			opened.push(paneId);
			assigned.push(key);
			writeSlots(deps.dataDir, deps.ownerPane, slots);
		}
		return { opened, assigned, closed };
	});
}

/**
 * Brings one agent's tab to the front on request, e.g. a click in the roster, opening it first when
 * needed. A finished agent's tab is pinned so the sync leaves it open; with every tab taken, the
 * oldest pinned one is reused, and if all tabs show running agents the request is refused rather
 * than hiding one.
 */
export function showAgentPane(deps: TilerDeps, task: TaskActivity, max: number): Promise<{ paneId: string; opened: boolean }> {
	return showTab(deps, { key: task.id, label: agentTabLabel(task), closesWhenDone: task.state === "running" }, max);
}

/** The same for a background job; one that never opens a tab by itself (an eval cell, a DAG run) stays pinned. */
export function showJobPane(deps: TilerDeps, job: BackgroundJob, max: number): Promise<{ paneId: string; opened: boolean }> {
	return showTab(deps, { key: jobKey(job), label: jobTabLabel(job), closesWhenDone: opensOwnTab(job), job }, max);
}

async function showTab(deps: TilerDeps, target: TabTarget, max: number): Promise<{ paneId: string; opened: boolean }> {
	const now = deps.now?.() ?? Date.now();
	const shown = await withSlotsLock(deps.dataDir, deps.ownerPane, async () => {
		const slots = await living(deps, readSlots(deps.dataDir, deps.ownerPane));
		const pinned = !target.closesWhenDone;
		const existing = slots.find((slot) => slot.taskId === target.key);
		if (existing) {
			existing.pinned ||= pinned;
			if (target.job) existing.job = target.job;
			writeSlots(deps.dataDir, deps.ownerPane, slots);
			return { slot: existing, opened: false };
		}
		if (slots.length < max) {
			const { paneId, tabId } = await openTab(deps, target.label);
			const slot: AgentSlot = { paneId, tabId, taskId: target.key, assignedAt: now, ...(pinned ? { pinned: true } : {}), ...(target.job ? { job: target.job } : {}) };
			slots.push(slot);
			writeSlots(deps.dataDir, deps.ownerPane, slots);
			return { slot, opened: true };
		}
		const reuse = slots.filter((slot) => slot.pinned).sort((a, b) => a.assignedAt - b.assignedAt)[0];
		if (!reuse) throw new Error(`all ${max} agent tabs show running agents · /dashboard subagents max N`);
		reuse.taskId = target.key;
		reuse.assignedAt = now;
		if (target.job) reuse.job = target.job;
		else delete reuse.job;
		if (pinned) reuse.pinned = true;
		else delete reuse.pinned;
		writeSlots(deps.dataDir, deps.ownerPane, slots);
		return { slot: reuse, opened: false };
	});
	if (shown.slot.tabId) await deps.herdr.focusTab(shown.slot.tabId);
	return { paneId: shown.slot.paneId, opened: shown.opened };
}

export async function closeAgentPanes(deps: TilerDeps): Promise<number> {
	return withSlotsLock(deps.dataDir, deps.ownerPane, async () => {
		const slots = await living(deps, readSlots(deps.dataDir, deps.ownerPane));
		writeSlots(deps.dataDir, deps.ownerPane, []);
		for (const slot of slots) await closeSlot(deps, slot);
		return slots.length;
	});
}
