import { join } from "node:path";
import { writeJsonAtomic } from "../usage/util.js";
import { dashboardDir } from "./config.js";
import { todoProgress } from "./log.js";
import { agentLabel } from "./render.js";
/** Same fields and precedence as the former Agents roster, without terminal formatting. */
export function rosterAgents(tasks, dags = []) {
    return tasks.flatMap((task) => {
        if (task.state === "stale")
            return [];
        const usage = task.view?.usage;
        const tokens = usage && usage.turns > 0 ? usage.input + usage.output + usage.cacheRead + usage.cacheWrite : task.stats?.totalTokens;
        const cost = usage && usage.costUsd > 0 ? usage.costUsd : task.stats?.costUsd;
        const progress = task.view ? todoProgress(task.view.todos) : undefined;
        const tool = task.view?.feed.findLast((item) => item.kind === "tool" && item.status === "running");
        const activity = tool?.kind === "tool" ? [tool.name, tool.preview].filter(Boolean).join(" ") : task.view?.lastText ?? task.live?.tool;
        const dag = dags.find((run) => run.nodes.some((node) => node.taskId === task.id));
        const dagRunId = task.dagRunId ?? dag?.id;
        const dagNodeId = task.dagNodeId ?? dag?.nodes.find((node) => node.taskId === task.id)?.id;
        // updatedAt is not necessarily a completion timestamp; do not relabel it endedAt.
        return [{
                id: task.id, name: agentLabel(task), state: task.state, depth: task.depth,
                ...(task.agentType || task.category ? { agent: task.agentType || task.category } : {}),
                ...(task.model ? { model: task.model } : {}),
                ...(task.startedAt !== undefined ? { startedAt: task.startedAt } : {}),
                ...(task.endedAt !== undefined ? { endedAt: task.endedAt } : {}),
                ...(task.feed ? { feed: task.feed } : {}),
                ...(task.sessionFile ? { sessionFile: task.sessionFile } : {}),
                ...(progress?.total ? { progress: progress.done / progress.total } : {}),
                ...(dagRunId ? { dagRunId } : {}),
                ...(dagNodeId ? { dagNodeId } : {}),
                ...(activity ? { activity } : {}),
                ...(tokens !== undefined ? { tokens } : {}),
                ...(cost !== undefined ? { cost } : {}),
                ...(progress?.total ? { todo: { done: progress.done, total: progress.total } } : {}),
            }];
    });
}
export function rosterRunners(rows) {
    return rows.map((row) => ({
        id: `${row.runner}:${row.sessionId ?? row.repo}`, host: row.runner, name: row.title || row.repo,
        state: row.state ?? (!row.up ? "unreachable" : row.live ? "running" : "idle"), live: row.live,
        ...(row.failed !== undefined ? { failed: row.failed } : {}),
        ...(row.error ? { error: row.error } : {}),
        ...(row.logTail ? { logTail: row.logTail } : {}),
        ...(row.lastHeartbeatAt !== undefined ? { lastHeartbeatAt: row.lastHeartbeatAt } : {}),
        ...(row.workflow ? { activity: row.workflow } : {}),
        ...(row.todo ? { todo: { done: row.todo.done, total: row.todo.total }, ...(row.todo.total > 0 ? { progress: Math.max(0, Math.min(1, row.todo.done / row.todo.total)) } : {}) } : {}),
        updatedAt: row.lastAt,
        ...(row.sessionId ? { sessionId: row.sessionId, canResume: row.canResume ?? (row.up && !row.live) } : {}),
        ...(row.cwd ? { cwd: row.cwd } : {}),
        ...(row.terminal ? { terminal: row.terminal } : {}),
    }));
}
export function writeRoster(dataDir, ownerPane, snapshot) {
    writeJsonAtomic(join(dashboardDir(dataDir), "roster", `${ownerPane.replace(/[^\w.-]/g, "_")}.json`), snapshot);
}
