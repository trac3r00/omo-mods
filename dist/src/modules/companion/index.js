import { onAlert } from "../../shared/alerts.js";
import { companionStatePath, readCompanion, suggest, writeCompanion } from "./store.js";
function nextAction(alert) {
    switch (alert.kind) {
        case "blocked":
            return { next: "Answer the pending question in this session so work can continue." };
        case "stall":
            return { next: "Inspect the stalled tool or agent before deciding whether to pause.", command: "/activity" };
        case "cap":
            return { next: "Inspect the API cap and choose a subscription model for any further work.", command: "/usage" };
        case "incident":
            return alert.title.includes("resolved")
                ? { next: "The provider recovered; send a message if this session still needs to continue." }
                : { next: "Check provider status before retrying the failed turn.", command: "/usage" };
        case "paused":
            return { next: "Read the pause reason; resume yourself only when the cause is resolved." };
        case "stopped":
            return { next: "Review why work stopped and send a message only if it should resume." };
        case "freeze":
            return { next: "Inspect running jobs and reattach the Herdr window if it was ended.", command: "/activity" };
        case "backlog":
            return { next: "Review the task that backlog already started; do not launch it twice.", command: "/parallel list" };
        case "done":
            return { next: "Review the final output and its evidence before accepting the task; a settled run does not prove success." };
        case "busy":
        case "idle":
        case "switch":
        case "window":
        case "test":
            return undefined;
        default: {
            const unhandled = alert.kind;
            return unhandled;
        }
    }
}
export default function companionModule(pi, _hub) {
    let current;
    let unsubscribe;
    const worked = new Set();
    function record(alert, active) {
        const sessionId = active.sessionManager.getSessionId();
        if (alert.sessionId !== sessionId)
            return;
        const action = nextAction(alert);
        if (!action)
            return;
        const path = companionStatePath(active.agentDir, sessionId);
        const prior = readCompanion(path);
        const result = suggest(prior, sessionId, alert, action.next, action.command);
        if (!result.added)
            return;
        writeCompanion(path, result.state);
        if (active.hasUI && Date.now() >= prior.snoozedUntil) {
            active.ui.notify(`Companion: ${result.added.evidence.title}\n${result.added.next}${result.added.command ? ` ${result.added.command}` : ""}\n/companion list for evidence`, "info");
        }
    }
    function bindSession(ctx) {
        current = ctx;
        unsubscribe?.();
        // The shared alert bus has no emitter context. Never assign an unlabeled alert to the last active session.
        unsubscribe = onAlert((alert) => {
            if (current && alert.sessionId)
                record(alert, current);
        });
    }
    pi.on("session_start", async (_event, ctx) => bindSession(ctx));
    pi.on("session_resumed", async (_event, ctx) => bindSession(ctx));
    pi.on("agent_end", async (event, ctx) => {
        const sessionId = ctx.sessionManager.getSessionId();
        worked.delete(sessionId);
        if (!event.aborted && !event.willRetry && event.messages.some((message) => message.role === "toolResult"))
            worked.add(sessionId);
    });
    pi.on("agent_settled", async (_event, ctx) => {
        const sessionId = ctx.sessionManager.getSessionId();
        if (!worked.delete(sessionId))
            return;
        const entryId = ctx.sessionManager.getLeafId();
        if (!entryId)
            return;
        const sessionFile = ctx.sessionManager.getSessionFile();
        record({
            kind: "done", title: "OmO run settled",
            body: `Session entry ${entryId} settled after tool activity. The final result needs review.`,
            at: Date.now(), sessionId, entryId, cwd: ctx.cwd, ...(sessionFile ? { sessionFile } : {}),
        }, ctx);
    });
    pi.on("session_shutdown", async () => {
        unsubscribe?.();
        unsubscribe = undefined;
        current = undefined;
        worked.clear();
    });
    pi.registerCommand("companion", {
        description: "Opt-in evidence-linked next actions from existing OmO events; never runs tasks or models",
        argumentHint: "[on|off|status|list|dismiss <n|all>|snooze <minutes|off>]",
        getArgumentCompletions: (prefix) => ["on", "off", "status", "list", "dismiss", "snooze"].filter((word) => word.startsWith(prefix.trim())).map((word) => ({ value: word, label: word })),
        handler: async (args, ctx) => {
            bindSession(ctx);
            const path = companionStatePath(ctx.agentDir, ctx.sessionManager.getSessionId());
            const state = readCompanion(path);
            const [verb = "status", ...rest] = args.trim().split(/\s+/).filter(Boolean);
            const usage = "usage: /companion [on|off|status|list|dismiss <n|all>|snooze <minutes|off>]";
            switch (verb) {
                case "on":
                case "off": {
                    if (rest.length)
                        return ctx.ui.notify(usage, "error");
                    writeCompanion(path, { ...state, enabled: verb === "on" });
                    return ctx.ui.notify(`Companion ${verb}: suggestions ${verb === "on" ? "enabled" : "disabled"} for this session. No work starts automatically.`, "info");
                }
                case "status":
                    if (rest.length)
                        return ctx.ui.notify(usage, "error");
                    return ctx.ui.notify(`Companion ${state.enabled ? "on" : "off"} · ${state.suggestions.length} suggestion(s) · ${state.snoozedUntil > Date.now() ? `snoozed until ${new Date(state.snoozedUntil).toISOString()}` : "not snoozed"}\nGlobal alerts without a source session are ignored; tool-backed settlement is attributed from its native session.`, "info");
                case "list":
                    if (rest.length)
                        return ctx.ui.notify(usage, "error");
                    return ctx.ui.notify(state.suggestions.length
                        ? state.suggestions.map((item, index) => `${index + 1}. ${item.evidence.title} (${item.evidence.kind}, ${new Date(item.evidence.at).toISOString()})\n   Source: ${item.sessionId}${item.evidence.sessionFile ? ` · ${item.evidence.sessionFile}` : ""}\n   Evidence: ${item.evidence.body}${item.evidence.link ? `\n   ${item.evidence.link}` : ""}\n   Next: ${item.next}${item.command ? ` ${item.command}` : ""}`).join("\n")
                        : "No companion suggestions. /companion on enables event-linked advice.", "info");
                case "dismiss": {
                    const index = Number(rest[0]) - 1;
                    if (rest.length !== 1 || (rest[0] !== "all" && (!Number.isInteger(index) || !state.suggestions[index])))
                        return ctx.ui.notify("usage: /companion dismiss <n|all> (see /companion list)", "error");
                    const suggestions = rest[0] === "all" ? [] : state.suggestions.filter((_, i) => i !== index);
                    writeCompanion(path, { ...state, suggestions });
                    return ctx.ui.notify(`Dismissed ${state.suggestions.length - suggestions.length} suggestion(s).`, "info");
                }
                case "snooze": {
                    const minutes = Number(rest[0]);
                    if (rest.length !== 1 || (rest[0] !== "off" && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)))
                        return ctx.ui.notify("usage: /companion snooze <1-1440 minutes|off>", "error");
                    writeCompanion(path, { ...state, snoozedUntil: rest[0] === "off" ? 0 : Date.now() + minutes * 60_000 });
                    return ctx.ui.notify(rest[0] === "off" ? "Companion snooze off." : `Companion snoozed for ${minutes} minute(s); suggestions still collect.`, "info");
                }
                default:
                    return ctx.ui.notify(usage, "error");
            }
        },
    });
}
