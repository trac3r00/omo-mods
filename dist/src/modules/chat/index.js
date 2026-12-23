import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadEngine } from "../../shared/engine.js";
import { health } from "../../shared/health.js";
import { extensionDataDir, isSessionHost } from "../../shared/paths.js";
import { safeInterval } from "../../shared/timers.js";
import { Inbox, PresenceBoard } from "./presence.js";
const BEAT_MS = 20_000;
const INBOX_MS = 1_500;
const MAX_ACTION_BODY = 24 * 1024 * 1024;
export function createChatSection(getBridge, home) {
    return {
        id: "chat",
        title: "Chat",
        maxBody: MAX_ACTION_BODY,
        state: async () => {
            try {
                const sessions = await (await getBridge()).sessions();
                const folders = [...new Set([home(), ...sessions.map((s) => s.cwd)].filter((c) => !!c && existsSync(c)))].slice(0, 12);
                return { sessions, folders, home: home() ?? "", userHome: homedir() };
            }
            catch (error) {
                return { unavailable: error instanceof Error ? error.message : String(error) };
            }
        },
        action: async (name, body) => {
            const b = await getBridge();
            switch (name) {
                case "sessions":
                    return { sessions: await b.sessions(true) };
                case "open":
                    return b.open(body);
                case "send":
                    return b.send(body);
                case "abort":
                    return b.abort(body);
                case "history":
                    return b.history(body);
                case "model":
                    return b.model(body);
                case "answer":
                    return b.answer(body);
                case "close":
                    return b.close(body);
                default:
                    throw new Error(`unknown chat action ${name}`);
            }
        },
        stream: async (params, emit, signal) => {
            const unsubscribe = (await getBridge()).subscribe(params.get("chat") ?? "", (event) => emit("chat", event));
            signal.addEventListener("abort", unsubscribe, { once: true });
        },
    };
}
export default function chatModule(pi, hub) {
    let ctxRef;
    let board;
    let inbox;
    let beat;
    let drain;
    let bridge;
    let registered = false;
    let agentDir;
    const present = () => {
        const ctx = ctxRef;
        if (!ctx || !board)
            return;
        const file = ctx.sessionManager.getSessionFile?.();
        board.write({
            pid: process.pid,
            sessionId: ctx.sessionManager.getSessionId(),
            ...(file ? { sessionFile: file } : {}),
            cwd: ctx.cwd,
            ...(ctx.sessionManager.getSessionName?.() ? { name: ctx.sessionManager.getSessionName?.() } : {}),
            busy: !ctx.isIdle(),
            beat: Date.now(),
        });
    };
    const takeInbox = () => {
        const ctx = ctxRef;
        if (!ctx || !inbox)
            return;
        for (const command of inbox.take(process.pid)) {
            if (!command.sessionId || command.sessionId !== ctx.sessionManager.getSessionId()) {
                ctx.ui.notify(`Chat ${command.kind} refused: the terminal session changed.`, "warning");
                continue;
            }
            if (command.kind === "abort")
                ctx.abort("user");
            else
                pi.sendUserMessage(command.text, ctx.isIdle() ? undefined : { deliverAs: "steer" });
        }
    };
    const getBridge = () => {
        bridge ??= Promise.all([import("./bridge.js"), loadEngine()]).then(([{ ChatBridge: Bridge }, engine]) => new Bridge(engine, join(agentDir ?? "", "sessions"), board, inbox));
        bridge.catch((error) => {
            health.recordError("chat bridge", error);
            bridge = undefined;
        });
        return bridge;
    };
    pi.on("session_start", async (_event, ctx) => {
        ctxRef = ctx;
        agentDir = ctx.agentDir;
        const dir = join(extensionDataDir(ctx.agentDir), "chat");
        board ??= new PresenceBoard(join(dir, "presence"));
        inbox ??= new Inbox(join(dir, "inbox"));
        if (!registered) {
            registered = true;
            hub.register(createChatSection(getBridge, () => ctxRef?.cwd));
        }
        if (ctx.mode !== "tui" || isSessionHost())
            return;
        present();
        beat ??= safeInterval("chat presence", present, BEAT_MS);
        drain ??= safeInterval("chat inbox", takeInbox, INBOX_MS);
    });
    pi.on("agent_start", async () => {
        if (beat)
            present();
    });
    pi.on("agent_settled", async () => {
        if (beat)
            present();
    });
    pi.on("session_shutdown", async () => {
        if (beat)
            clearInterval(beat);
        if (drain)
            clearInterval(drain);
        beat = drain = undefined;
        board?.remove(process.pid);
        if (bridge)
            await (await bridge.catch(() => undefined))?.shutdown();
        bridge = undefined;
    });
}
