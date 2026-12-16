import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { isRecord, readJson } from "../../shared/data.js";
/** Merge native DAG nodes, including routes that failed before a child task existed. */
export function addWorkflowTasks(tasks, taskDir, now) {
    const runs = join(dirname(taskDir), "dag", "runs");
    if (!existsSync(runs))
        return;
    for (const file of readdirSync(runs).filter((name) => name.endsWith(".json"))) {
        const path = join(runs, file);
        const raw = readJson(path, undefined);
        if (!isRecord(raw) || raw.schemaVersion !== 1 || typeof raw.runId !== "string" || typeof raw.parentSessionId !== "string" || !Array.isArray(raw.nodes))
            continue;
        const updated = typeof raw.updatedAt === "string" ? Date.parse(raw.updatedAt) : Number.NaN;
        const updatedAt = Number.isFinite(updated) ? updated : statSync(path).mtimeMs;
        if (raw.status !== "running" && raw.status !== "paused" && now - updatedAt > 2 * 3_600_000)
            continue;
        for (const node of raw.nodes) {
            if (!isRecord(node) || typeof node.id !== "string")
                continue;
            const existing = typeof node.taskId === "string" ? tasks.get(node.taskId) : undefined;
            if (existing?.dagRunId === raw.runId && existing.dagNodeId === node.id && existing.sessions.includes(raw.parentSessionId)) {
                tasks.set(existing.id, { ...existing, ...(typeof raw.name === "string" ? { dagName: raw.name } : {}) });
                continue;
            }
            let state;
            switch (node.state) {
                case "running":
                    state = "running";
                    break;
                case "pending":
                case "queued":
                    state = "queued";
                    break;
                case "completed":
                    state = "done";
                    break;
                case "failed":
                    state = "failed";
                    break;
                case "cancelled":
                case "skipped":
                    state = "cancelled";
                    break;
                default: continue;
            }
            const route = isRecord(node.route) ? node.route : undefined;
            const error = isRecord(node.error) ? node.error : undefined;
            const started = typeof node.startedAt === "string" ? Date.parse(node.startedAt) : typeof node.createdAt === "string" ? Date.parse(node.createdAt) : Number.NaN;
            const id = `dag:${raw.runId}:${node.id}`;
            tasks.set(id, {
                id, name: node.id, summary: typeof node.label === "string" ? node.label : node.id,
                state, updatedAt, depth: 1,
                sessions: [raw.parentSessionId, ...(typeof raw.rootSessionId === "string" ? [raw.rootSessionId] : [])],
                dagRunId: raw.runId, dagNodeId: node.id,
                ...(typeof raw.name === "string" ? { dagName: raw.name } : {}),
                ...(route?.kind === "category" && typeof route.category === "string" ? { category: route.category } : {}),
                ...(Number.isFinite(started) ? { startedAt: started } : {}),
                ...(typeof error?.message === "string" ? { output: `${typeof error.code === "string" ? `${error.code}: ` : ""}${error.message}` } : typeof node.output === "string" ? { output: node.output } : {}),
            });
        }
    }
}
