import { emitAlert } from "../../shared/alerts.js";
import { health } from "../../shared/health.js";
import { Herdr, inHerdr } from "../../shared/herdr.js";
import { safeTimeout } from "../../shared/timers.js";
import { RESUME_NUDGE } from "../control/pause-gate.js";
import { classifyFailure, pausedErrorMessage, TURN_RETRY_SUPPRESSION_PREFIX } from "./classify.js";
import { operational, STATUS_PAGES, StatusCache, statusPageFor, statusSummary } from "./providers/status.js";
import { isRecord } from "../../shared/data.js";
const INCIDENT_RECHECK_MS = 60_000;
/**
 * Rewrites an outage-class failure so OmO neither retries it nor falls back to another
 * model: the engine skips both for errors carrying the no-turn-retry prefix. When the
 * provider's status page declares an incident, the paused session continues by itself
 * once the page reports it resolved.
 *
 * The freeze only pays for itself where a status page can lift it. Transient latency
 * (stream start/idle timeouts), pre-header connection failures, and providers with no status page (opengateway) keep the
 * engine's own retry and fallback chains instead of stopping the turn.
 */
export function registerServerErrorPause(pi, rt) {
    let pending;
    const cache = () => new StatusCache(rt.ready().store.path("status.json"));
    async function lookUpIncident(page, ctx) {
        const status = (await cache().refresh([page], Date.now(), 0))[page];
        if (!status)
            return;
        if (status.error) {
            if (ctx.hasUI)
                ctx.ui.notify(`${statusSummary(status)} · send a message to retry.`, "info");
            return;
        }
        if (operational(status)) {
            if (ctx.hasUI)
                ctx.ui.notify(`${STATUS_PAGES[page].title} reports no incident right now · send a message to retry.`, "info");
            return;
        }
        pending = { page, since: Date.now(), ctx };
        const autoResume = rt.ready().store.config().autoResumeAfterIncident;
        const body = `${statusSummary(status)}.${autoResume ? " OmO continues by itself once it is resolved." : ""}`;
        if (ctx.hasUI)
            ctx.ui.notify(body, "warning");
        emitAlert({ kind: "incident", title: `${STATUS_PAGES[page].title} incident`, body });
    }
    pi.on("message_end", async (event, ctx) => {
        const message = event.message;
        if (!isRecord(message) || message.role !== "assistant" || message.stopReason !== "error")
            return undefined;
        const errorMessage = typeof message.errorMessage === "string" ? message.errorMessage : undefined;
        if (!errorMessage || errorMessage.startsWith(TURN_RETRY_SUPPRESSION_PREFIX))
            return undefined;
        const { store } = rt.init(ctx).parts;
        if (!health.enabled("server-pause") || !store.config().pauseOnServerError)
            return undefined;
        const failure = classifyFailure(errorMessage, store.config().errorPatterns);
        if (failure !== "server")
            return undefined;
        const provider = typeof message.provider === "string" ? message.provider : undefined;
        // No response headers means the request never reached a healthy upstream;
        // leave transient connection recovery to the engine rather than freezing the turn.
        const preHeaderFailure = /upstream connect error or disconnect\/reset before headers/i.test(errorMessage);
        const page = !preHeaderFailure ? statusPageFor(provider) : undefined;
        if (!page) {
            const label = preHeaderFailure ? "pre-header connection failure" : "server error without a status page";
            store.appendEvent({ at: Date.now(), kind: "error", ...(provider ? { provider } : {}), reason: `${label} - not pausing: ${errorMessage.replace(/\s+/g, " ").slice(0, 140)}` });
            if (ctx.hasUI)
                ctx.ui.notify(`Provider ${provider ?? "server"} error; not pausing, so the engine can retry or switch models.`, "info");
            return undefined;
        }
        store.appendEvent({
            at: Date.now(),
            kind: "pause",
            ...(provider ? { provider } : {}),
            reason: errorMessage.replace(/\s+/g, " ").slice(0, 160),
        });
        if (ctx.hasUI)
            ctx.ui.notify("Paused: provider server error. Not switching account or model. Send a message to retry.", "warning");
        if (inHerdr())
            void new Herdr().notify("OmO paused on a server error", "The provider had an outage-type error. Send a message to retry.", "request");
        emitAlert({ kind: "paused", title: "OmO paused on a server error", body: "The provider had an outage-type error. Not switching account or model; send a message to retry.", urgent: true });
        safeTimeout("incident lookup", () => lookUpIncident(page, ctx), 0);
        const replacement = { ...message, errorMessage: pausedErrorMessage(errorMessage) };
        return { message: replacement };
    });
    pi.on("agent_end", (event, ctx) => {
        const last = event.messages.at(-1);
        if (event.aborted || last?.role !== "assistant" || last.stopReason !== "error" || !last.errorMessage || last.errorMessage.startsWith(TURN_RETRY_SUPPRESSION_PREFIX))
            return;
        const { store } = rt.init(ctx).parts;
        const config = store.config();
        if (!health.enabled("server-pause") || !config.pauseOnServerError)
            return;
        const failure = classifyFailure(last.errorMessage, config.errorPatterns);
        const connection = failure === "other" && /^connection error\.?$/i.test(last.errorMessage.trim());
        if (failure !== "timeout" && !connection)
            return;
        const retry = event.willRetry === true;
        const reason = connection ? "Provider connection failed" : "Provider stream timed out";
        store.appendEvent({ at: Date.now(), kind: retry ? "retry" : "error", provider: last.provider, reason });
        if (ctx.hasUI)
            ctx.ui.notify(`${reason}. ${retry ? "OmO will retry or switch models." : "No automatic retry confirmed. Check the last result before retrying."}`, retry ? "info" : "warning");
    });
    pi.on("agent_start", async () => {
        pending = undefined;
    });
    return {
        async check() {
            const watch = pending;
            if (!watch)
                return;
            const status = (await cache().refresh([watch.page], Date.now(), INCIDENT_RECHECK_MS))[watch.page];
            if (!operational(status) || pending !== watch)
                return;
            pending = undefined;
            const title = STATUS_PAGES[watch.page].title;
            if (!rt.ready().store.config().autoResumeAfterIncident) {
                if (watch.ctx.hasUI)
                    watch.ctx.ui.notify(`${title} reports the incident resolved · send a message to continue.`, "info");
                emitAlert({ kind: "incident", title: `${title} incident resolved`, body: "Send a message to continue." });
                return;
            }
            if (!watch.ctx.isIdle())
                return;
            if (watch.ctx.hasUI)
                watch.ctx.ui.notify(`${title} reports the incident resolved · continuing`, "info");
            emitAlert({ kind: "incident", title: `${title} incident resolved`, body: "OmO is continuing where it paused." });
            pi.sendUserMessage(RESUME_NUDGE);
        },
    };
}
