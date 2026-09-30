import { basename, join } from "node:path";
import { ALERT_KINDS, emitAlert, isAlertKind, onAlert } from "../../shared/alerts.js";
import { health } from "../../shared/health.js";
import { extensionDataDir } from "../../shared/paths.js";
import { formatDuration, isRecord } from "../usage/util.js";
import { chatLink } from "../remote/index.js";
import { DEFAULT_PUSH, Dedupe, maskTopic, readNotifyConfig, runHook, sendNtfy, sendPushover, writeNotifyConfig } from "./deliver.js";
export function notifyConfigPath(agentDir) {
    return join(extensionDataDir(agentDir), "notify", "config.json");
}
export async function deliver(config, alert, push = true) {
    const jobs = [];
    if (push && config.push.includes(alert.kind)) {
        if (config.ntfy)
            jobs.push({ channel: "ntfy", run: () => sendNtfy(config.ntfy, alert) });
        if (config.pushover)
            jobs.push({ channel: "pushover", run: () => sendPushover(config.pushover, alert) });
    }
    const hook = config.hooks[alert.kind];
    if (hook)
        jobs.push({ channel: `hook:${alert.kind}`, run: () => runHook(hook, alert) });
    return Promise.all(jobs.map(async (job) => {
        try {
            await job.run();
            return { channel: job.channel };
        }
        catch (error) {
            health.recordError(`notify ${job.channel}`, error);
            return { channel: job.channel, error: error instanceof Error ? error.message : String(error) };
        }
    }));
}
export function describeNotify(config) {
    const channels = [
        config.ntfy ? `ntfy ${config.ntfy.server.replace(/^https?:\/\//, "")}/${maskTopic(config.ntfy.topic)}${config.ntfy.token ? " (token)" : ""}` : "",
        config.pushover ? "Pushover" : "",
    ].filter(Boolean);
    const hooks = Object.entries(config.hooks).map(([kind, command]) => `  ${kind}: ${command}`);
    return [
        `Phone: ${channels.length ? channels.join(" · ") : "not set up (/notify ntfy <topic>)"}`,
        `Sent to phone: ${config.push.join(", ") || "nothing"}`,
        `"done" only for turns over ${config.doneAfterSeconds}s`,
        hooks.length ? `Hooks:\n${hooks.join("\n")}` : "Hooks: none (/notify hook <event> <command>)",
    ].join("\n");
}
const USAGE = [
    "/notify                         show setup",
    "/notify ntfy <topic> [server]   push through ntfy (default https://ntfy.sh)",
    "/notify ntfy-token <token>      access token for a protected topic",
    "/notify pushover <user> <token> push through Pushover",
    "/notify off <ntfy|pushover>     remove a channel",
    "/notify events <a,b,c|default>  which events reach the phone",
    "/notify hook <event> <command>  run a shell command on an event (off to remove)",
    "/notify done-after <seconds>    shortest turn worth a \"done\" push",
    "/notify test                    send a test alert everywhere",
    `events: ${ALERT_KINDS.join(", ")}`,
].join("\n");
export default function notifyModule(pi, _hub) {
    let path;
    let ctxRef;
    let turnStartedAt;
    const dedupe = new Dedupe();
    const where = () => {
        if (!ctxRef)
            return {};
        const file = ctxRef.sessionManager.getSessionFile?.();
        const entryId = ctxRef.sessionManager.getLeafId();
        return { sessionId: ctxRef.sessionManager.getSessionId(), cwd: ctxRef.cwd, ...(file ? { sessionFile: file } : {}), ...(entryId ? { entryId } : {}) };
    };
    const withLink = async (alert) => {
        const link = ctxRef ? await chatLink(extensionDataDir(ctxRef.agentDir), alert.sessionId).catch(() => undefined) : undefined;
        return link ? { ...alert, link } : alert;
    };
    const label = () => ctxRef?.sessionManager.getSessionName?.() || (ctxRef ? basename(ctxRef.cwd) : "OmO");
    let unsubscribeBlocked;
    let unsubscribeAlerts;
    function bindSession(ctx) {
        ctxRef = ctx;
        path = notifyConfigPath(ctx.agentDir);
        unsubscribeAlerts?.();
        unsubscribeAlerts = onAlert((alert) => {
            if (!path)
                return;
            const config = readNotifyConfig(path);
            const push = dedupe.fresh(alert);
            void withLink({ ...where(), ...alert }).then((full) => deliver(config, full, push));
        });
        unsubscribeBlocked?.();
        unsubscribeBlocked = pi.events.on("herdr:blocked", (data) => {
            if (!isRecord(data) || data.active !== true)
                return;
            const what = typeof data.label === "string" && data.label ? data.label : "a question";
            emitAlert({ ...where(), kind: "blocked", title: `OmO needs you · ${label()}`, body: `Waiting on ${what}.`, urgent: true });
        });
    }
    pi.on("session_start", async (_event, ctx) => bindSession(ctx));
    pi.on("session_resumed", async (_event, ctx) => bindSession(ctx));
    pi.on("session_shutdown", async () => {
        unsubscribeAlerts?.();
        unsubscribeBlocked?.();
        unsubscribeAlerts = undefined;
        unsubscribeBlocked = undefined;
        ctxRef = undefined;
        path = undefined;
        turnStartedAt = undefined;
    });
    pi.on("agent_start", async (_event, ctx) => {
        bindSession(ctx);
        turnStartedAt = Date.now();
        emitAlert({ ...where(), kind: "busy", title: `OmO working · ${label()}`, body: "A turn started." });
    });
    pi.on("agent_settled", async (_event, ctx) => {
        ctxRef = ctx;
        const started = turnStartedAt;
        turnStartedAt = undefined;
        emitAlert({ ...where(), kind: "idle", title: `OmO idle · ${label()}`, body: "Ready for the next message." });
        if (started === undefined || !path)
            return;
        const ran = Date.now() - started;
        if (ran < readNotifyConfig(path).doneAfterSeconds * 1_000)
            return;
        emitAlert({ ...where(), kind: "done", title: `OmO finished · ${label()}`, body: `The turn finished after ${ran < 60_000 ? `${Math.max(1, Math.round(ran / 1_000))}s` : formatDuration(ran)}.` });
    });
    pi.registerCommand("notify", {
        description: "Phone push (ntfy, Pushover) and shell hooks for OmO events (omo-extension)",
        argumentHint: "[ntfy <topic> [server]|pushover <user> <token>|events <list>|hook <event> <cmd>|test|off <channel>]",
        getArgumentCompletions: (prefix) => ["ntfy", "ntfy-token", "pushover", "off", "events", "hook", "done-after", "test"].filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
        handler: async (args, ctx) => {
            bindSession(ctx);
            const configPath = notifyConfigPath(ctx.agentDir);
            const config = readNotifyConfig(configPath);
            const [verb = "", ...rest] = args.trim().split(/\s+/).filter(Boolean);
            const save = (next, message) => {
                writeNotifyConfig(configPath, next);
                ctx.ui.notify(message, "info");
            };
            try {
                switch (verb) {
                    case "":
                        return ctx.ui.notify(describeNotify(config), "info");
                    case "ntfy": {
                        const [topic, server = "https://ntfy.sh"] = rest;
                        if (!topic || !/^[\w-]{1,64}$/.test(topic))
                            throw new Error("usage: /notify ntfy <topic> [server]  (topic: letters, digits, - and _)");
                        if (!/^https?:\/\//.test(server))
                            throw new Error("the ntfy server must start with http:// or https://");
                        return save({ ...config, ntfy: { server, topic, ...(config.ntfy?.token ? { token: config.ntfy.token } : {}) } }, `ntfy set: ${server.replace(/^https?:\/\//, "")}/${maskTopic(topic)} · /notify test to check`);
                    }
                    case "ntfy-token": {
                        if (!config.ntfy)
                            throw new Error("set a topic first: /notify ntfy <topic>");
                        const [token] = rest;
                        const { token: _old, ...ntfy } = config.ntfy;
                        return save({ ...config, ntfy: token && token !== "off" ? { ...ntfy, token } : ntfy }, token && token !== "off" ? "ntfy token saved" : "ntfy token removed");
                    }
                    case "pushover": {
                        const [user, token] = rest;
                        if (!user || !token)
                            throw new Error("usage: /notify pushover <user key> <app token>");
                        return save({ ...config, pushover: { user, token } }, "Pushover set · /notify test to check");
                    }
                    case "off": {
                        const [channel] = rest;
                        if (channel !== "ntfy" && channel !== "pushover")
                            throw new Error("usage: /notify off <ntfy|pushover>");
                        const { [channel]: _removed, ...next } = config;
                        return save({ ...next, push: config.push, hooks: config.hooks, doneAfterSeconds: config.doneAfterSeconds }, `${channel} removed`);
                    }
                    case "events": {
                        const list = rest.join(",");
                        if (list === "default")
                            return save({ ...config, push: DEFAULT_PUSH }, `Phone gets: ${DEFAULT_PUSH.join(", ")}`);
                        const kinds = list.split(",").map((k) => k.trim()).filter(Boolean);
                        const unknown = kinds.filter((k) => !isAlertKind(k));
                        if (kinds.length === 0 || unknown.length)
                            throw new Error(`unknown event ${unknown.join(", ") || "(none)"}; events: ${ALERT_KINDS.join(", ")}`);
                        return save({ ...config, push: kinds }, `Phone gets: ${kinds.join(", ")}`);
                    }
                    case "hook": {
                        const [kind, ...command] = rest;
                        if (!kind || !isAlertKind(kind) || command.length === 0)
                            throw new Error(`usage: /notify hook <event> <command|off>; events: ${ALERT_KINDS.join(", ")}`);
                        const hooks = { ...config.hooks };
                        if (command.join(" ") === "off")
                            delete hooks[kind];
                        else
                            hooks[kind] = command.join(" ");
                        return save({ ...config, hooks }, hooks[kind] ? `On ${kind}: ${hooks[kind]}` : `Hook for ${kind} removed`);
                    }
                    case "done-after": {
                        const seconds = Number(rest[0]);
                        if (!Number.isFinite(seconds) || seconds < 0)
                            throw new Error("usage: /notify done-after <seconds>");
                        return save({ ...config, doneAfterSeconds: seconds }, `"done" is sent for turns over ${seconds}s`);
                    }
                    case "test": {
                        const results = await deliver(config, await withLink({ kind: "test", title: `OmO test · ${label()}`, body: "Notifications from omo-extension reach you.", at: Date.now(), ...where() }));
                        if (results.length === 0)
                            return ctx.ui.notify("Nothing is set up to receive a test. /notify ntfy <topic> to start.", "warning");
                        return ctx.ui.notify(results.map((r) => `${r.channel}: ${r.error ? `failed · ${r.error}` : "sent"}`).join("\n"), results.some((r) => r.error) ? "warning" : "info");
                    }
                    default:
                        return ctx.ui.notify(USAGE, "info");
                }
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
