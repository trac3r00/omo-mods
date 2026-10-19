import { basename, join } from "node:path";
import { emitAlert } from "../../shared/alerts.js";
import { health } from "../../shared/health.js";
import { inHerdr } from "../../shared/herdr.js";
import { socketSend } from "../../shared/herdr-socket.js";
import { extensionDataDir } from "../../shared/paths.js";
import { safeInterval } from "../../shared/timers.js";
import { classifySample, FreezeDetector, freezeSummary } from "./freeze.js";
import { handleFreeze, herdrDir, probeClients, readHerdrConfig, sampleProcess, takeLease, writeHerdrConfig } from "./runtime.js";
const WATCH_MS = 10_000;
export async function doctorReport() {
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
    let renameAttempted = false;
    let lastLabel;
    const detector = new FreezeDetector({ clients: () => probeClients(), sample: (pid) => sampleProcess(pid), now: Date.now });
    async function rename(ctx, name) {
        const workspaceId = process.env.HERDR_WORKSPACE_ID;
        const socketPath = process.env.HERDR_SOCKET_PATH;
        const label = (name || basename(ctx.cwd)).replace(/[\x00-\x1f\x7f\s]+/g, " ").trim().slice(0, 32).trim();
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
    pi.on("session_start", async (event, ctx) => {
        ctxRef = ctx;
        dataDir = extensionDataDir(ctx.agentDir);
        if (ctx.mode === "tui" && inHerdr() && ((event.reason === "startup" && !renameAttempted) || event.reason === "new")) {
            renameAttempted = true;
            await rename(ctx, ctx.sessionManager.getSessionName?.());
        }
        if (ctx.mode !== "tui" || !inHerdr() || process.platform !== "darwin" || watcher)
            return;
        watcher = safeInterval("herdr freeze watchdog", tick, WATCH_MS);
    });
    pi.on("session_info_changed", async (event, ctx) => {
        if (ctx.mode !== "tui" || !inHerdr() || !ctxRef)
            return;
        await rename(ctx, event.name);
    });
    pi.on("session_shutdown", async () => {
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
                ctx.ui.notify([`Freeze watchdog: ${policy}${watcher ? "" : " (not running in this session)"}`, "Status reporting to Herdr: omo-mods reporter", "/herdr doctor checks the window now"].join("\n"), "info");
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
