import { spawn } from "node:child_process";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.js";
export const DEFAULT_PUSH = ["blocked", "done", "paused", "stopped", "stall", "freeze", "incident", "cap", "backlog", "test"];
export const DEFAULT_NOTIFY = { push: DEFAULT_PUSH, hooks: {}, doneAfterSeconds: 120 };
export function readNotifyConfig(path) {
    const stored = readJson(path, {});
    const doc = isRecord(stored) ? stored : {};
    return {
        ...DEFAULT_NOTIFY,
        ...doc,
        push: Array.isArray(doc.push) ? doc.push : DEFAULT_PUSH,
        hooks: isRecord(doc.hooks) ? doc.hooks : {},
    };
}
export function writeNotifyConfig(path, config) {
    writeJsonAtomic(path, config, 0o600);
}
const TAGS = {
    blocked: "question",
    done: "white_check_mark",
    paused: "pause_button",
    stopped: "stop_sign",
    stall: "hourglass",
    freeze: "ice_cube",
    incident: "warning",
    cap: "moneybag",
    backlog: "calendar",
    window: "chart_with_upwards_trend",
    switch: "arrows_counterclockwise",
    test: "bell",
};
export async function sendNtfy(target, alert, fetchImpl = fetch) {
    const tag = TAGS[alert.kind];
    const response = await fetchImpl(`${target.server.replace(/\/+$/, "")}/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(target.token ? { Authorization: `Bearer ${target.token}` } : {}) },
        body: JSON.stringify({ topic: target.topic, title: alert.title, message: alert.body, priority: alert.urgent ? 4 : 3, ...(tag ? { tags: [tag] } : {}), ...(alert.link ? { click: alert.link } : {}) }),
        signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok)
        throw new Error(`ntfy answered HTTP ${response.status}`);
}
export async function sendPushover(target, alert, fetchImpl = fetch) {
    const response = await fetchImpl("https://api.pushover.net/1/messages.json", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: target.token, user: target.user, title: alert.title, message: alert.body, priority: alert.urgent ? "1" : "0", ...(alert.link ? { url: alert.link, url_title: "Open in OmO" } : {}) }).toString(),
        signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok)
        throw new Error(`Pushover answered HTTP ${response.status}`);
}
export function runHook(command, alert, timeoutMs = 15_000) {
    return new Promise((resolve, reject) => {
        const child = spawn("sh", ["-c", command], {
            stdio: "ignore",
            env: {
                ...process.env,
                OMO_ALERT_KIND: alert.kind,
                OMO_ALERT_TITLE: alert.title,
                OMO_ALERT_BODY: alert.body,
                OMO_ALERT_URGENT: alert.urgent ? "1" : "0",
                OMO_ALERT_SESSION: alert.sessionId ?? "",
                OMO_ALERT_CWD: alert.cwd ?? "",
            },
        });
        const timer = setTimeout(() => {
            child.kill("SIGKILL");
            reject(new Error(`hook for ${alert.kind} timed out after ${timeoutMs / 1000}s`));
        }, timeoutMs);
        child.on("error", (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.on("exit", (code) => {
            clearTimeout(timer);
            if (code === 0)
                resolve();
            else
                reject(new Error(`hook for ${alert.kind} exited with ${code}`));
        });
    });
}
export class Dedupe {
    seen = new Map();
    windowMs;
    constructor(windowMs = 60_000) {
        this.windowMs = windowMs;
    }
    fresh(alert) {
        const key = `${alert.kind}\u0000${alert.title}\u0000${alert.body}`;
        const last = this.seen.get(key);
        this.seen.set(key, alert.at);
        for (const [k, at] of this.seen)
            if (alert.at - at > this.windowMs)
                this.seen.delete(k);
        return last === undefined || alert.at - last > this.windowMs;
    }
}
export function maskTopic(topic) {
    return topic.length <= 4 ? "****" : `${"*".repeat(Math.min(8, topic.length - 3))}${topic.slice(-3)}`;
}
