import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { isRecord } from "../usage/util.js";
import { statsFromRecord } from "./detail.js";
const run = promisify(execFile);
const STALE_AFTER_MS = 6 * 3_600_000;
const RECENT_DONE_MS = 2 * 3_600_000;
function ms(value) {
    if (typeof value !== "string")
        return undefined;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
}
export function taskFromRecord(raw, fileMtime, now) {
    if (!isRecord(raw) || typeof raw.task_id !== "string")
        return undefined;
    const status = raw.status;
    const updatedAt = ms(raw.updated_at) ?? fileMtime;
    const socket = isRecord(raw.host_session) && typeof raw.host_session.socket === "string" ? raw.host_session.socket : undefined;
    const hostGone = socket !== undefined && !existsSync(socket);
    let state;
    if (status === "running" || status === "starting")
        state = hostGone || now - updatedAt > STALE_AFTER_MS ? "stale" : "running";
    else if (status === "queued" || status === "pending")
        state = "queued";
    else if (status === "completed" || status === "succeeded")
        state = "done";
    else if (status === "cancelled" || status === "canceled")
        state = "cancelled";
    else
        state = "failed";
    const model = isRecord(raw.resolved_model) ? `${raw.resolved_model.display ?? raw.resolved_model.model_id ?? ""}`.trim() : undefined;
    const modelKey = isRecord(raw.resolved_model) && typeof raw.resolved_model.provider === "string" && typeof raw.resolved_model.model_id === "string" ? `${raw.resolved_model.provider}/${raw.resolved_model.model_id}` : undefined;
    const stats = statsFromRecord(raw.run_stats);
    const startedAt = ms(raw.started_at);
    return {
        id: raw.task_id,
        name: typeof raw.name === "string" ? raw.name : raw.task_id,
        summary: typeof raw.task_summary === "string" ? raw.task_summary : "",
        state,
        ...(typeof raw.category === "string" ? { category: raw.category } : {}),
        ...(model ? { model } : {}),
        ...(startedAt === undefined ? {} : { startedAt }),
        updatedAt,
        depth: typeof raw.depth === "number" ? raw.depth : 1,
        sessions: [raw.parent_session_id, raw.root_session_id].filter((id) => typeof id === "string"),
        ...(stats ? { stats } : {}),
        ...(typeof raw.host_pid === "number" ? { hostPid: raw.host_pid } : {}),
        ...(typeof raw.child_session_id === "string" ? { childSessionId: raw.child_session_id } : {}),
        ...(modelKey ? { modelKey } : {}),
    };
}
/** Running tasks get what they are doing right now; finished ones keep only their recorded stats. */
export function withLive(tasks, source) {
    if (!source)
        return tasks;
    return tasks.map((task) => {
        if (task.state !== "running" || !task.childSessionId)
            return task;
        const live = source.locator.live(task.childSessionId, source.contextWindow(task.modelKey));
        return live ? { ...task, live } : task;
    });
}
/** OmO 5 keeps task records per project (`<cwd>/.omo/senpi-task`, as its own Herdr reporter reads them); older engines kept one global store. */
export function taskDirs(cwd = process.cwd()) {
    if (process.env.OMO_TASK_DIR)
        return [process.env.OMO_TASK_DIR];
    return [join(cwd, ".omo", "senpi-task", "tasks"), join(homedir(), ".omo", "senpi-task", "tasks")];
}
export function collectTasks(now, dirs = taskDirs()) {
    const tasks = new Map();
    for (const dir of typeof dirs === "string" ? [dirs] : dirs) {
        if (!existsSync(dir))
            continue;
        for (const name of readdirSync(dir)) {
            if (!name.endsWith(".json"))
                continue;
            const path = join(dir, name);
            try {
                const task = taskFromRecord(JSON.parse(readFileSync(path, "utf8")), statSync(path).mtimeMs, now);
                if (!task || tasks.has(task.id))
                    continue;
                const finished = task.state === "done" || task.state === "failed" || task.state === "cancelled";
                if (finished && now - task.updatedAt > RECENT_DONE_MS)
                    continue;
                tasks.set(task.id, task);
            }
            catch {
                // A task file mid-write is picked up on the next refresh.
            }
        }
    }
    const order = { running: 0, queued: 1, failed: 2, done: 3, cancelled: 4, stale: 5 };
    return [...tasks.values()].sort((a, b) => order[a.state] - order[b.state] || b.updatedAt - a.updatedAt);
}
export async function collectAgents() {
    if (process.env.HERDR_ENV !== "1")
        return { agents: [], error: "not running inside Herdr" };
    try {
        const { stdout } = await run("herdr", ["agent", "list"], { timeout: 4_000 });
        const parsed = JSON.parse(stdout);
        const list = isRecord(parsed) && isRecord(parsed.result) && Array.isArray(parsed.result.agents) ? parsed.result.agents : [];
        return {
            agents: list.flatMap((a) => isRecord(a) && typeof a.pane_id === "string"
                ? [
                    {
                        paneId: a.pane_id,
                        agent: typeof a.agent === "string" ? a.agent : "agent",
                        status: typeof a.agent_status === "string" ? a.agent_status : "unknown",
                        title: typeof a.display_agent === "string" ? a.display_agent : typeof a.title === "string" ? a.title : "",
                        ...(typeof a.cwd === "string" ? { cwd: a.cwd } : {}),
                        focused: a.focused === true,
                        ...(typeof a.workspace_id === "string" ? { workspace: a.workspace_id } : {}),
                    },
                ]
                : []),
        };
    }
    catch (error) {
        return { agents: [], error: error instanceof Error ? error.message.split("\n")[0] : String(error) };
    }
}
export async function collectActivity(now = Date.now(), live) {
    const { agents, error } = await collectAgents();
    return { at: now, tasks: withLive(collectTasks(now), live), agents, herdr: process.env.HERDR_ENV === "1", ...(error ? { herdrError: error } : {}) };
}
