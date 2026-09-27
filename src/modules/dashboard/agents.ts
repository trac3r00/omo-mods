import type { TaskActivity } from "../activity/collect.ts";
import type { Herdr } from "../../shared/herdr.ts";
import { type AgentSlot, agentPaneCommand, readSlots, withSlotsLock, writeSlots } from "./config.ts";

/** Rows the roster keeps at the top of the agent column once agent panes stack below it. */
export const ROSTER_ROWS = 8;

export interface TilerDeps {
	herdr: Herdr;
	dataDir: string;
	ownerPane: string;
	/** The agent column's roster pane, opened on first use; agent panes stack below it. */
	roster?: () => Promise<string | undefined>;
	now?: () => number;
}

/**
 * Agent panes stack top to bottom inside the persistent column, so opening or closing one never
 * changes the session pane's width: the first splits off below the roster (which keeps a few rows),
 * later ones halve the tallest agent pane.
 */
async function openPane(deps: TilerDeps, slots: readonly AgentSlot[]): Promise<string | undefined> {
	const spec = { title: "OmO Agent", command: agentPaneCommand(deps.ownerPane), size: "panel" as const, direction: "down" as const };
	const roster = await deps.roster?.();
	if (slots.length === 0) {
		if (!roster) return (await deps.herdr.split({ ...spec, direction: "right" })).paneId;
		const height = (await deps.herdr.rects(roster))[roster]?.height ?? 40;
		if (height < ROSTER_ROWS + 8) return undefined;
		const share = Math.min(0.9, Math.max(0.5, (height - ROSTER_ROWS) / height));
		return (await deps.herdr.split({ ...spec, from: roster, ratio: share })).paneId;
	}
	const rects = await deps.herdr.rects(slots[0]?.paneId ?? "");
	const tallest = [...slots].sort((a, b) => (rects[b.paneId]?.height ?? 0) - (rects[a.paneId]?.height ?? 0))[0];
	if (!tallest || (rects[tallest.paneId]?.height ?? 0) < 16) return undefined;
	return (await deps.herdr.split({ ...spec, from: tallest?.paneId, ratio: 0.5 })).paneId;
}

async function living(deps: TilerDeps, slots: readonly AgentSlot[]): Promise<AgentSlot[]> {
	const alive = await Promise.all(slots.map((slot) => deps.herdr.alive(slot.paneId)));
	return slots.filter((_, index) => alive[index]);
}

/**
 * Gives every running subagent of the session a pane in the agent column and takes the pane away as
 * soon as its agent finishes, so no finished screen lingers to be mistaken for live work. A pane the
 * person reopened for a finished agent (`pinned`) stays until they close it; panes closed by hand are
 * forgotten. New panes open only below `max`. Returns the panes opened and closed.
 */
export async function syncAgentPanes(deps: TilerDeps, tasks: readonly TaskActivity[], max: number): Promise<{ opened: string[]; assigned: string[]; closed: string[] }> {
	const now = deps.now?.() ?? Date.now();
	const running = new Set(tasks.filter((task) => task.state === "running").map((task) => task.id));
	const known = readSlots(deps.dataDir, deps.ownerPane);
	const waiting = [...running].filter((id) => !known.some((slot) => slot.taskId === id));
	const finished = known.filter((slot) => !slot.pinned && (!slot.taskId || !running.has(slot.taskId)));
	if (waiting.length === 0 && finished.length === 0 && known.length === 0) return { opened: [], assigned: [], closed: [] };
	return withSlotsLock(deps.dataDir, deps.ownerPane, async () => {
		let slots = await living(deps, readSlots(deps.dataDir, deps.ownerPane));
		const closed: string[] = [];
		for (const slot of slots.filter((s) => !s.pinned && (!s.taskId || !running.has(s.taskId)))) {
			await deps.herdr.close(slot.paneId);
			closed.push(slot.paneId);
		}
		slots = slots.filter((slot) => !closed.includes(slot.paneId));
		writeSlots(deps.dataDir, deps.ownerPane, slots);
		const opened: string[] = [];
		const assigned: string[] = [];
		for (const taskId of [...running].filter((id) => !slots.some((slot) => slot.taskId === id))) {
			if (slots.length >= max) break;
			const paneId = await openPane(deps, slots);
			if (!paneId) break;
			slots.push({ paneId, taskId, assignedAt: now });
			opened.push(paneId);
			assigned.push(taskId);
			writeSlots(deps.dataDir, deps.ownerPane, slots);
		}
		return { opened, assigned, closed };
	});
}

/**
 * Opens (or finds) the pane for one agent on request, e.g. a click in the roster. A finished agent's
 * pane is pinned so the tiler leaves it open; with every pane taken, the oldest pinned one is reused,
 * and if all panes show running agents the request is refused rather than hiding one.
 */
export async function showAgentPane(deps: TilerDeps, task: TaskActivity, max: number): Promise<{ paneId: string; opened: boolean }> {
	const now = deps.now?.() ?? Date.now();
	return withSlotsLock(deps.dataDir, deps.ownerPane, async () => {
		const slots = await living(deps, readSlots(deps.dataDir, deps.ownerPane));
		const pinned = task.state !== "running";
		const existing = slots.find((slot) => slot.taskId === task.id);
		if (existing) {
			existing.pinned ||= pinned;
			writeSlots(deps.dataDir, deps.ownerPane, slots);
			return { paneId: existing.paneId, opened: false };
		}
		if (slots.length < max) {
			const paneId = await openPane(deps, slots);
			if (!paneId) throw new Error("not enough vertical space for another agent pane; enlarge the window or minimize an open view");
			slots.push({ paneId, taskId: task.id, assignedAt: now, ...(pinned ? { pinned: true } : {}) });
			writeSlots(deps.dataDir, deps.ownerPane, slots);
			return { paneId, opened: true };
		}
		const reuse = slots.filter((slot) => slot.pinned).sort((a, b) => a.assignedAt - b.assignedAt)[0];
		if (!reuse) throw new Error(`all ${max} agent panes show running agents · /dashboard subagents max N`);
		reuse.taskId = task.id;
		reuse.assignedAt = now;
		if (pinned) reuse.pinned = true;
		else delete reuse.pinned;
		writeSlots(deps.dataDir, deps.ownerPane, slots);
		return { paneId: reuse.paneId, opened: false };
	});
}

export async function closeAgentPanes(deps: TilerDeps): Promise<number> {
	return withSlotsLock(deps.dataDir, deps.ownerPane, async () => {
		const slots = await living(deps, readSlots(deps.dataDir, deps.ownerPane));
		writeSlots(deps.dataDir, deps.ownerPane, []);
		for (const slot of slots) await deps.herdr.close(slot.paneId);
		return slots.length;
	});
}
