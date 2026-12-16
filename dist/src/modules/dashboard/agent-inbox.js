import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isRecord, writeJsonAtomic } from "../../shared/data.js";
export function inboxDir(dataDir, ownerPane) {
    return join(dataDir, "dashboard", "inbox", ownerPane.replace(/[^\w.-]/g, "_"));
}
export function postMessage(dir, taskId, text, now = Date.now()) {
    const id = `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    mkdirSync(dir, { recursive: true });
    writeJsonAtomic(join(dir, `${id}.msg.json`), { id, taskId, text, at: now });
    return id;
}
export function pendingMessages(dir) {
    let names;
    try {
        names = readdirSync(dir);
    }
    catch {
        return [];
    }
    const messages = [];
    for (const name of names) {
        if (!name.endsWith(".msg.json"))
            continue;
        try {
            const raw = JSON.parse(readFileSync(join(dir, name), "utf8"));
            if (isRecord(raw) && typeof raw.id === "string" && typeof raw.taskId === "string" && typeof raw.text === "string" && typeof raw.at === "number") {
                messages.push({ id: raw.id, taskId: raw.taskId, text: raw.text, at: raw.at });
            }
        }
        catch {
            continue;
        }
    }
    return messages.sort((a, b) => a.at - b.at);
}
export function writeReceipt(dir, receipt) {
    writeJsonAtomic(join(dir, `${receipt.id}.receipt.json`), receipt);
    rmSync(join(dir, `${receipt.id}.msg.json`), { force: true });
}
export function takeReceipt(dir, id) {
    const path = join(dir, `${id}.receipt.json`);
    try {
        const raw = JSON.parse(readFileSync(path, "utf8"));
        rmSync(path, { force: true });
        if (!isRecord(raw) || raw.id !== id || typeof raw.ok !== "boolean")
            return undefined;
        return {
            id,
            ok: raw.ok,
            ...(raw.via === "agent" || raw.via === "session" ? { via: raw.via } : {}),
            ...(typeof raw.error === "string" ? { error: raw.error } : {}),
            at: typeof raw.at === "number" ? raw.at : Date.now(),
        };
    }
    catch {
        return undefined;
    }
}
export function deliveryTarget(taskDirs, taskId) {
    if (!/^[\w-]+$/.test(taskId))
        return undefined;
    for (const dir of taskDirs) {
        let raw;
        try {
            raw = JSON.parse(readFileSync(join(dir, `${taskId}.json`), "utf8"));
        }
        catch {
            continue;
        }
        if (!isRecord(raw) || raw.task_id !== taskId)
            continue;
        return {
            name: typeof raw.name === "string" ? raw.name : taskId,
            live: ["running", "starting", "queued", "pending"].includes(String(raw.status)),
            ...(typeof raw.run_start_epoch === "number" ? { runEpoch: raw.run_start_epoch } : {}),
        };
    }
    return undefined;
}
/** Runs no longer accept messages directly once they ended or moved to a new run; OmO's task_send still reaches them. */
const ENDED_RUN = /eval_handle_(stale|not_found)/;
export function relayPrompt(message, target) {
    return `Send this message to the subagent "${target.name}" (${message.taskId}) with task_send, word for word, then carry on with what you were doing:\n\n${message.text}`;
}
export async function deliver(message, deps) {
    const at = (deps.now ?? Date.now)();
    const target = deps.task(message.taskId);
    if (!target)
        return { id: message.id, ok: false, error: "this subagent is not in the session's task list", at };
    const relay = async () => {
        await deps.viaSession(relayPrompt(message, target));
        return { id: message.id, ok: true, via: "session", at };
    };
    if (!target.live || !deps.sender || target.runEpoch === undefined)
        return relay();
    try {
        await deps.sender.send({ kind: "agent", id: message.taskId, run_epoch: target.runEpoch }, message.text, { ownerSessionId: deps.ownerSessionId });
        return { id: message.id, ok: true, via: "agent", at };
    }
    catch (error) {
        const text = error instanceof Error ? `${error.code ?? ""} ${error.message}` : String(error);
        if (ENDED_RUN.test(text))
            return relay();
        return { id: message.id, ok: false, error: error instanceof Error ? error.message.split("\n")[0] ?? "send failed" : String(error), at };
    }
}
