import { basename, join } from "node:path";
import { emitAlert } from "../../shared/alerts.js";
import { health } from "../../shared/health.js";
import { defaultRunner, inHerdr } from "../../shared/herdr.js";
import { coreFrontend, coreRunner, hasApp, inHerdrCore, inLegacyHerdr } from "../../shared/herdr-core.js";
import { socketSend } from "../../shared/herdr-socket.js";
import { extensionDataDir } from "../../shared/paths.js";
import { safeInterval } from "../../shared/timers.js";
import { installAppMods } from "./app-mods.js";
import { RemotePaneArranger } from "./arranger.js";
import { classifySample, FreezeDetector, freezeSummary } from "./freeze.js";
import { registerRenderTool } from "./render.js";
import { handleFreeze, herdrDir, probeClients, readHerdrConfig, sampleProcess, takeLease, writeHerdrConfig } from "./runtime.js";
const WATCH_MS = 10_000;
function coreName(frontend) {
    return frontend === "hc" ? "herdr-core (hc, no window)" : `${frontend} (herdr-core)`;
}
/** Herdr.app and Doriterm draw their windows themselves instead of attaching a terminal client, so the legacy freeze checks do not apply there. */
export async function coreDoctorReport(run = coreRunner(), frontend = coreFrontend(process.env.HC_TERMINAL_ID)) {
    const lines = [`${coreName(await frontend)}: the freeze watchdog only watches the terminal herdr client, so it is off here.`];
    const core = await run(["--version"]).then((v) => v.trim(), (error) => `not reachable (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
    lines.push(`herdr-core: ${core}`);
    const own = process.env.HC_TERMINAL_ID;
    if (own) {
        const pane = await run(["pane", "get", own]).then(() => "live", (error) => `unavailable (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
        lines.push(`This session's terminal ${own}: ${pane}`);
    }
    return lines.join("\n");
}
export async function doctorReport() {
    if (inHerdrCore())
        return coreDoctorReport();
    const clients = await probeClients();
    if (clients.length === 0)
        return "No attached Herdr window found (Herdr not running, or not macOS).";
    const lines = [];
    for (const client of clients) {
        const verdict = classifySample(await sampleProcess(client.pid).catch(() => ""));
        const state = verdict.mainSamples === 0 ? "could not sample" : verdict.blocked ? `FROZEN (${verdict.cause})` : "responsive";
        lines.push(`Herdr window pid ${client.pid}${client.tty ? ` on ${client.tty}` : ""}: ${state} · unread socket bytes ${client.recvQ} · process state ${client.stat}`);
        if (verdict.blocked)
            lines.push(`  main thread: ${verdict.frames.slice(-4).join(" › ")}`);
    }
    return lines.join("\n");
}
export default function herdrModule(pi, _hub) {
    let dataDir;
    let ctxRef;
    let watcher;
    let arrangerTimer;
    let arranger;
    let renameAttempted = false;
    let lastLabel;
    const detector = new FreezeDetector({ clients: () => probeClients(), sample: (pid) => sampleProcess(pid), now: Date.now });
    registerRenderTool(pi, () => dataDir);
    async function rename(ctx, name) {
        const label = (name || basename(ctx.cwd)).replace(/[\x00-\x1f\x7f\s]+/g, " ").trim().slice(0, 32).trim();
        if (inHerdrCore()) {
            const own = process.env.HC_TERMINAL_ID;
            if (!own || !label || label === lastLabel)
                return;
            const pane = JSON.parse(await defaultRunner(["pane", "get", own]));
            const space = typeof pane === "object" && pane !== null ? pane.result?.pane?.workspace_id : undefined;
            if (typeof space !== "string")
                return;
            await defaultRunner(["workspace", "rename", space, label]);
            lastLabel = label;
            return;
        }
        const workspaceId = process.env.HERDR_WORKSPACE_ID;
        const socketPath = process.env.HERDR_SOCKET_PATH;
        if (!workspaceId || !socketPath || !label || label === lastLabel)
            return;
        if (await socketSend(socketPath)("workspace.rename", { workspace_id: workspaceId, label }))
            lastLabel = label;
    }
    async function tick() {
        if (!dataDir || !health.enabled("herdr"))
            return;
        const policy = readHerdrConfig(dataDir).freeze;
        if (policy === "off")
            return;
        if (!takeLease(join(herdrDir(dataDir), "watchdog.json"), process.pid, Date.now()))
            return;
        for (const event of await detector.step()) {
            const handled = await handleFreeze(dataDir, event, policy);
            health.recordError("herdr window froze", new Error(`${freezeSummary(event)} Evidence: ${handled.evidence}`));
            emitAlert({ kind: "freeze", title: "Herdr window froze", body: `${freezeSummary(event)} ${handled.freed ? "Freed by ending the stuck notification helper." : handled.reattached ? "Re-attached." : handled.ended ? "Ended the frozen window; run herdr to re-attach." : "Left running."}`, urgent: !handled.freed && !handled.reattached });
            ctxRef?.ui.notify(`${freezeSummary(event)} ${handled.freed ? "Freed it by ending the stuck notification helper." : handled.reattached ? "Re-attached." : handled.ended ? "Ended the frozen window; run herdr to re-attach." : ""}`.trim(), "warning");
        }
    }
    let renaming;
    pi.on("session_start", async (event, ctx) => {
        ctxRef = ctx;
        dataDir = extensionDataDir(ctx.agentDir);
        const title = ctx.sessionManager.getSessionName?.();
        // A reload, resume or fork keeps the space name unless the session already has a task title: the space may have
        // been named by hand, but a titled session whose space was never renamed (e.g. the module arrived by reload) catches up.
        const catchUp = Boolean(title) && (event.reason === "reload" || event.reason === "resume" || event.reason === "fork");
        if (ctx.mode === "tui" && inHerdr() && ((event.reason === "startup" && !renameAttempted) || event.reason === "new" || catchUp)) {
            renameAttempted = true;
            // Not awaited: OmO runs session_start handlers one after another, so a socket round trip here held up every later module.
            renaming = rename(ctx, title).catch((error) => health.recordError("herdr workspace rename", error));
        }
        // The arranger serves the window, not this session's terminal: the shared RPC host has no HC_TERMINAL_ID.
        // It only uses hc/herdr-app, so engine-seam health (renaming/reporting/watchdog) does not gate it.
        if (ctx.mode === "tui" && hasApp() && event.reason === "startup") {
            try {
                installAppMods(dataDir);
            }
            catch (error) {
                health.recordError("herdr-app panels install", error);
            }
        }
        if (ctx.mode === "tui" && hasApp() && !arrangerTimer) {
            arranger = new RemotePaneArranger(dataDir);
            arrangerTimer = safeInterval("herdr remote pane arranger", () => arranger?.tick(), 3_000);
        }
        if (ctx.mode !== "tui" || !inLegacyHerdr() || process.platform !== "darwin" || watcher)
            return;
        watcher = safeInterval("herdr freeze watchdog", tick, WATCH_MS);
    });
    pi.on("session_info_changed", async (event, ctx) => {
        if (ctx.mode !== "tui" || !inHerdr() || !ctxRef)
            return;
        // The startup rename runs unawaited; let it land first so it cannot overwrite the task title with the folder name.
        await renaming;
        await rename(ctx, event.name);
    });
    pi.on("session_shutdown", async () => {
        if (arrangerTimer)
            clearInterval(arrangerTimer);
        arrangerTimer = undefined;
        await arranger?.settled();
        arranger = undefined;
        await renaming;
        renaming = undefined;
        if (watcher)
            clearInterval(watcher);
        watcher = undefined;
        ctxRef = undefined;
    });
    pi.registerCommand("herdr", {
        description: "Herdr window health: freeze watchdog and diagnosis (omo-mods)",
        argumentHint: "[doctor|freeze recover|freeze notify|freeze off]",
        getArgumentCompletions: (prefix) => ["doctor", "freeze recover", "freeze notify", "freeze off"].filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
        handler: async (args, ctx) => {
            dataDir ??= extensionDataDir(ctx.agentDir);
            const words = args.trim().split(/\s+/).filter(Boolean);
            try {
                if (words[0] === "freeze" && (words[1] === "recover" || words[1] === "notify" || words[1] === "off")) {
                    writeHerdrConfig(dataDir, { freeze: words[1] });
                    return ctx.ui.notify(`Herdr freeze watchdog: ${words[1]}`, "info");
                }
                if (words[0] === "doctor")
                    return ctx.ui.notify(await doctorReport(), "info");
                const policy = readHerdrConfig(dataDir).freeze;
                ctx.ui.notify((inHerdrCore()
                    ? await coreFrontend(process.env.HC_TERMINAL_ID).then((frontend) => [`${coreName(frontend)}: freeze watchdog not needed (it watches the terminal herdr client)`, `Status reporting to ${frontend === "hc" ? "herdr-core" : frontend}: omo-mods reporter (OSC 7501)`, "/herdr doctor checks herdr-core now"])
                    : [`Freeze watchdog: ${policy}${watcher ? "" : " (not running in this session)"}`, "Status reporting to Herdr: omo-mods reporter", "/herdr doctor checks the window now"]).join("\n"), "info");
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
