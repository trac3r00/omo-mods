import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { isRecord, readJson } from "../../shared/data.ts";

export interface RosterDag {
	id: string;
	name?: string;
	state: string;
	startedAt?: number;
	endedAt?: number;
	progress: number;
	nodes: Array<{ id: string; name?: string; state: string; taskId?: string; agent?: string }>;
}

function timestamp(raw: unknown): number | undefined {
	const value = typeof raw === "string" ? Date.parse(raw) : Number.NaN;
	return Number.isFinite(value) ? value : undefined;
}

/** Native schemaVersion 1 checkpoints, not wake-channel liveness (which cannot tell success). */
export function rosterDags(taskDirs: readonly string[], sessionId: string, now = Date.now()): RosterDag[] {
	const runs = new Map<string, RosterDag>();
	for (const tasks of taskDirs) {
		const dir = join(dirname(tasks), "dag", "runs");
		if (!existsSync(dir)) continue;
		for (const file of readdirSync(dir).filter((name) => name.endsWith(".json")).sort()) {
			const raw = readJson<unknown>(join(dir, file), undefined);
			if (!isRecord(raw) || raw.schemaVersion !== 1 || raw.parentSessionId !== sessionId || typeof raw.runId !== "string" || typeof raw.status !== "string" || !Array.isArray(raw.nodes)) continue;
			const startedAt = timestamp(raw.startedAt);
			const endedAt = timestamp(raw.completedAt);
			const updatedAt = timestamp(raw.updatedAt) ?? timestamp(raw.createdAt);
			if (["completed", "failed", "cancelled"].includes(raw.status) && (updatedAt === undefined || now - updatedAt > 2 * 3_600_000)) continue;
			if (runs.has(raw.runId)) continue;
			runs.set(raw.runId, {
				id: raw.runId, ...(typeof raw.name === "string" ? { name: raw.name } : {}), state: raw.status,
				progress: raw.nodes.length ? raw.nodes.filter((node) => isRecord(node) && ["completed", "succeeded", "done", "failed", "cancelled", "skipped"].includes(String(node.state))).length / raw.nodes.length : 0,
				...(startedAt !== undefined ? { startedAt } : {}), ...(endedAt !== undefined ? { endedAt } : {}),
				nodes: raw.nodes.flatMap((node) => {
					if (!isRecord(node) || typeof node.id !== "string" || typeof node.state !== "string") return [];
					const route = isRecord(node.route) ? node.route : undefined;
					const agent = route?.kind === "category" ? route.category : route?.kind === "agent" ? route.agent : undefined;
					return [{
						id: node.id, state: node.state,
						...(typeof node.label === "string" ? { name: node.label } : {}),
						...(typeof node.taskId === "string" ? { taskId: node.taskId } : {}),
						...(typeof agent === "string" ? { agent } : {}),
					}];
				}),
			});
		}
	}
	return [...runs.values()];
}
