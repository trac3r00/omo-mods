import { statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "../../shared/data.js";
import { dashboardDir } from "./config.js";
import { todoProgress } from "./log.js";
import { agentLabel } from "./render.js";
export const feedName = (taskId) => `${taskId.replace(/[^\w.-]/g, "_")}.json`;
const terminal = (task) => task.state !== "running" && task.state !== "queued";
/** Each owner only prunes files it published. Transcript stamps avoid serializing unchanged logs. */
export class AgentFeeds {
    stamps = new Map();
    manifest;
    names = "";
    publish(dataDir, tasks, now, owner = "default") {
        const manifest = join(dashboardDir(dataDir), "feed-owners", `${owner.replace(/[^\w.-]/g, "_")}.json`);
        if (this.manifest !== manifest) {
            this.stamps.clear();
            this.manifest = manifest;
            this.names = "";
            const old = readJson(manifest, []);
            if (Array.isArray(old))
                for (const name of old) {
                    if (typeof name === "string" && /^[\w.-]+\.json$/.test(name))
                        this.stamps.set(join(dashboardDir(dataDir), "feeds", name), "");
                }
        }
        const selected = [...tasks.filter((task) => !terminal(task)),
            ...tasks.filter(terminal).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 10)];
        const paths = new Set(selected.map((task) => join(dashboardDir(dataDir), "feeds", feedName(task.id))));
        for (const path of this.stamps.keys()) {
            if (paths.has(path))
                continue;
            try {
                unlinkSync(path);
            }
            catch (error) {
                if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
                    throw error;
            }
            this.stamps.delete(path);
        }
        const names = JSON.stringify(selected.map((task) => feedName(task.id)).sort());
        if (this.names !== names) {
            writeJsonAtomic(manifest, JSON.parse(names));
            this.names = names;
        }
        return selected.map((task) => {
            const path = join(dashboardDir(dataDir), "feeds", feedName(task.id));
            const stat = task.sessionFile ? statSync(task.sessionFile, { throwIfNoEntry: false }) : undefined;
            const stamp = `${task.state}:${task.updatedAt}:${task.sessionFile}:${stat?.mtimeMs}:${stat?.size}:${stat?.ino}`;
            if (this.stamps.get(path) !== stamp || task.state === "running") {
                const view = task.view;
                const progress = todoProgress(view?.todos ?? []);
                const usage = view?.usage;
                const doc = {
                    taskId: task.id, name: agentLabel(task), state: task.state, updatedAt: now,
                    ...(view?.sessionId || task.childSessionId ? { sessionId: view?.sessionId ?? task.childSessionId } : {}),
                    ...(task.sessionFile ? { sessionFile: task.sessionFile } : {}),
                    ...(task.agentType || task.category ? { agent: task.agentType || task.category } : {}),
                    ...(task.model ?? usage?.model ? { model: task.model ?? usage?.model } : {}),
                    ...(task.startedAt !== undefined ? { startedAt: task.startedAt } : {}),
                    ...(task.endedAt !== undefined ? { endedAt: task.endedAt } : {}),
                    ...(usage ? { usage: { input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cost: usage.costUsd,
                            ...(usage.contextTokens !== undefined ? { contextTokens: usage.contextTokens } : {}),
                            ...(task.contextWindow !== undefined ? { contextWindow: task.contextWindow } : {}) } } : {}),
                    todos: view?.todos ?? [],
                    ...(progress.total ? { progress: progress.done / progress.total } : {}),
                    events: [...(view?.events ?? (task.output ? [{ id: "output", at: task.updatedAt, kind: "text", text: task.output.slice(0, 3000) }] : []))].slice(-249),
                };
                doc.events.push({ id: `status-${task.state}-${task.updatedAt}`, at: task.updatedAt, kind: "status", text: task.state });
                while (Buffer.byteLength(JSON.stringify(doc)) > 300_000 && doc.events.length > 1)
                    doc.events.shift();
                // Todo state is engine-owned and can itself be large; keep the newest phases/tasks within the document budget.
                if (Buffer.byteLength(JSON.stringify(doc)) > 300_000)
                    doc.todos = doc.todos.map((phase) => ({ name: phase.name.slice(0, 200), tasks: phase.tasks.map((item) => ({ ...item, content: item.content.slice(0, 1000) })).slice(-100) })).slice(-20);
                while (Buffer.byteLength(JSON.stringify(doc)) > 300_000 && doc.todos.length)
                    doc.todos.shift();
                writeJsonAtomic(path, doc);
                this.stamps.set(path, stamp);
            }
            return { ...task, feed: feedName(task.id) };
        });
    }
}
