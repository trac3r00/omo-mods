import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { loadEngine } from "../../shared/engine.js";
import { health } from "../../shared/health.js";
import { extensionDataDir, extensionPackageRoot, isSessionHost, runningStandaloneOmo } from "../../shared/paths.js";
import { safeTimeout } from "../../shared/timers.js";
import { processAlive } from "../herdr/runtime.js";
import { errorText, isRecord, readJson, writeJsonAtomic } from "../../shared/data.js";
import { AsideRepl, asideAccountDir, asideMcpServer, bringAsideForward, ensureProvider, pointAsideAtOmo, restoreAsideModels, setAsideMcpServer } from "./aside-app.js";
import { asideCompat, describeCompat } from "./compat.js";
const DEFAULT_PORT = 47_951;
const CLOSE_GRACE_MS = 30_000;
const COMPAT_DELAY_MS = 5_000;
const RECENT_MESSAGES = 8;
const RECENT_CHARS = 600;
export function resolveFallbacks(chains, primary, registry) {
    if (!isRecord(chains))
        return [];
    const selectors = chains[`${primary.provider}/${primary.id}`] ?? chains[primary.id];
    if (!Array.isArray(selectors))
        return [];
    const models = [];
    for (const raw of selectors) {
        if (typeof raw !== "string")
            continue;
        const selector = raw.replace(/:(off|minimal|low|medium|high|xhigh|max)$/, "");
        const slash = selector.indexOf("/");
        const model = slash > 0
            ? registry.find(selector.slice(0, slash), selector.slice(slash + 1))
            : registry
                .getAvailable()
                .filter((m) => m.id === selector)
                .sort((a, b) => Number(b.provider === primary.provider) - Number(a.provider === primary.provider))[0];
        const seen = (m) => m.provider === model?.provider && m.id === model.id;
        if (model && !seen(primary) && !models.some(seen))
            models.push(model);
    }
    return models;
}
function messageText(content) {
    if (typeof content === "string")
        return content;
    if (!Array.isArray(content))
        return "";
    return content.map((part) => (isRecord(part) && part.type === "text" ? String(part.text) : "")).join("");
}
/** A skill invocation is stored as the whole expanded SKILL.md; only which skill and what the user asked matter here. */
export function compactSkillInvocation(text) {
    const skill = /<skill-instruction name="([^"]+)"/.exec(text)?.[1];
    if (!skill)
        return text;
    const request = /<user-request>\s*([\s\S]*?)\s*<\/user-request>/.exec(text)?.[1];
    return `[invoked $${skill}]${request ? ` ${request}` : ""}`;
}
export function recentConversation(entries, limit = RECENT_MESSAGES) {
    const lines = [];
    for (const entry of entries) {
        if (!isRecord(entry) || entry.type !== "message" || !isRecord(entry.message))
            continue;
        const role = entry.message.role;
        if (role !== "user" && role !== "assistant")
            continue;
        const text = compactSkillInvocation(messageText(entry.message.content).trim());
        if (text)
            lines.push(`[${role}] ${text.length > RECENT_CHARS ? `${text.slice(0, RECENT_CHARS)}...` : text}`);
    }
    return lines.slice(-limit).join("\n\n");
}
export function formatStats(stats) {
    const kinds = Object.entries(stats.byKind)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${n} ${k}`)
        .join(", ");
    const hit = stats.cacheHit === undefined ? "n/a" : `${Math.round(stats.cacheHit * 100)}%`;
    return `${stats.requests} model calls (${kinds || "none"}${stats.errors ? `, ${stats.errors} failed` : ""}); tokens in ${stats.input + stats.cacheRead + stats.cacheWrite} (cache hit ${hit}), out ${stats.output}`;
}
function token(dir) {
    const file = join(dir, "token");
    if (existsSync(file))
        return readFileSync(file, "utf8").trim();
    const value = randomBytes(24).toString("hex");
    writeFileSync(file, value, { mode: 0o600 });
    return value;
}
async function withRepl(fn) {
    const repl = await AsideRepl.open();
    try {
        return await fn(repl);
    }
    finally {
        repl.close();
    }
}
async function mcpCommand(words, ctx) {
    // The MCP server code (and the chat transcript reader under it) is loaded on the first /aside mcp, not at startup.
    const { readMcpConfig, SERVER_NAME, TOOLS, writeMcpConfig } = await import("./mcp.js");
    const dataDir = extensionDataDir(ctx.agentDir);
    const [action = "status", ...rest] = words;
    if (action === "install") {
        const folders = (rest.length ? rest : [ctx.cwd]).map((f) => resolve(ctx.cwd, f.replace(/^~(?=\/|$)/, homedir())));
        const missing = folders.filter((f) => !existsSync(f) || !statSync(f).isDirectory());
        if (missing.length)
            throw new Error(`not a folder: ${missing.join(", ")}`);
        const shared = [...new Set([...readMcpConfig(dataDir).folders, ...folders.map((f) => realpathSync(f))])];
        writeMcpConfig(dataDir, { folders: shared });
        const entry = {
            enabled: true,
            transport: "stdio",
            command: process.execPath,
            args: [join(extensionPackageRoot(), "bin", "omo-mods.ts"), "aside-mcp"],
            env: { HOME: homedir(), PATH: process.env.PATH ?? "", OMO_CODING_AGENT_DIR: ctx.agentDir, ...(runningStandaloneOmo() ? { BUN_BE_BUN: "1" } : {}) },
        };
        const tools = TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
        await withRepl((repl) => setAsideMcpServer(repl, SERVER_NAME, { entry, tools }));
        return `Aside's agent can now read (not run or change) OmO sessions in: ${shared.join(", ")}. Its tools: omo_folders, omo_sessions, omo_session_read. /aside mcp remove takes it back.`;
    }
    if (action === "remove") {
        await withRepl((repl) => setAsideMcpServer(repl, SERVER_NAME, undefined));
        writeMcpConfig(dataDir, { folders: [] });
        return "Removed OmO from Aside's MCP servers and stopped sharing every folder.";
    }
    if (action !== "status")
        throw new Error("use /aside mcp install [folders], /aside mcp status or /aside mcp remove");
    const { folders } = readMcpConfig(dataDir);
    const registered = await withRepl((repl) => asideMcpServer(repl, SERVER_NAME));
    const where = isRecord(registered) ? (registered.enabled === false ? "registered in Aside but turned off" : "registered in Aside") : "not registered in Aside";
    return `OmO MCP server: ${where}. Shared folders (read-only): ${folders.length ? folders.join(", ") : "none"}.`;
}
export default function asideModule(pi) {
    let dataDir;
    let active;
    let lingering;
    const closeLingering = async () => {
        if (!lingering)
            return;
        const { server, timer } = lingering;
        lingering = undefined;
        clearTimeout(timer);
        await server.close();
    };
    let starting = false;
    const stateFile = () => join(dataDir ?? "", "handoff.json");
    /** A handoff whose OmO process died left Aside pointed at a dead endpoint; put the user's models back. */
    const recover = async () => {
        const state = readJson(stateFile(), undefined);
        if (!state || state.pid === process.pid || processAlive(state.pid))
            return;
        await withRepl((repl) => restoreAsideModels(repl, state.saved));
        rmSync(stateFile(), { force: true });
    };
    const finish = async (reason, summary) => {
        const handoff = active;
        if (!handoff)
            return;
        active = undefined;
        handoff.session.ended = true;
        if (reason === "shutdown")
            await handoff.server.close();
        else
            lingering = { server: handoff.server, timer: safeTimeout("aside handoff close", closeLingering, CLOSE_GRACE_MS) };
        try {
            await withRepl((repl) => restoreAsideModels(repl, handoff.saved));
            rmSync(stateFile(), { force: true });
        }
        catch (error) {
            health.recordError("aside restore", error);
        }
        if (reason === "shutdown")
            return;
        const minutes = Math.max(1, Math.round((Date.now() - handoff.startedAt) / 60_000));
        const content = [
            `Back from Aside (${minutes} min, ${reason === "returned" ? "the user finished in Aside" : "ended with /aside end"}; ${formatStats(handoff.session.stats())}).`,
            summary ? `Summary from the Aside chat:\n${summary}` : "",
            `What happened in Aside:\n${handoff.session.digest() || "(nothing was said in Aside)"}`,
            `Full record, with every tool result untruncated: ${handoff.log}`,
            "This is context for the user's next message in the terminal, not a request. Requests marked as stopped or failed were not completed and must not be picked up unless the user asks again. Do not redo work Aside already did; open the full record only when something the task needs is cut off.",
        ]
            .filter(Boolean)
            .join("\n\n");
        pi.sendMessage({ customType: "aside-handoff", content, display: true });
        handoff.ui.setStatus("aside", undefined);
        handoff.ui.notify(`Back from Aside: ${formatStats(handoff.session.stats())}`, "info");
    };
    const start = async (ctx, brief) => {
        if (active)
            return "Aside is already connected to this OmO session. Tell the user to continue in Aside, or run /aside end to come back.";
        if (starting)
            return "Aside is still connecting; wait for it.";
        if (!dataDir)
            throw new Error("the session has not started yet");
        if (!ctx.model)
            throw new Error("select a model first; Aside will use this session's model");
        if (!health.enabled("aside"))
            throw new Error(`this OmO build lacks what the handoff needs (${health.all().find((c) => c.feature === "aside")?.detail}); see /mods health`);
        starting = true;
        try {
            // The handoff, OpenAI translation and provider server are loaded on the first handoff, not at startup.
            const [{ decideDream, HandoffSession }, { AssistantCache }, { startProviderServer }] = await Promise.all([import("./handoff.js"), import("./openai.js"), import("./server.js")]);
            mkdirSync(dataDir, { recursive: true, mode: 0o700 });
            const port = Number(process.env.OMO_ASIDE_PORT ?? DEFAULT_PORT);
            const secret = token(dataDir);
            const engine = await loadEngine();
            const chains = engine.SettingsManager.create(ctx.cwd, ctx.agentDir).getRawFallbackChains();
            const access = {
                model: () => ctx.model,
                thinking: () => pi.getThinkingLevel(),
                candidates: (primary) => resolveFallbacks(chains, primary, ctx.modelRegistry),
                stream: (model, context, options) => {
                    debug("context", { model: `${model.provider}/${model.id}`, sessionId: options.sessionId, reasoning: options.reasoning, context });
                    return ctx.modelRegistry.streamSimple(model, context, debugDir ? { ...options, onPayload: (payload) => void debug("payload", payload) } : options);
                },
            };
            const startedAt = Date.now();
            const stamp = new Date(startedAt).toISOString().replace(/[:.]/g, "-");
            const log = join(dataDir, `handoff-${stamp}.jsonl`);
            const debugDir = process.env.OMO_ASIDE_DEBUG ? join(dataDir, `debug-${stamp}`) : undefined;
            let debugSeq = 0;
            const debug = (kind, value) => {
                if (!debugDir)
                    return;
                mkdirSync(debugDir, { recursive: true, mode: 0o700 });
                writeFileSync(join(debugDir, `${String(++debugSeq).padStart(4, "0")}-${kind}.json`), JSON.stringify(value), { mode: 0o600 });
            };
            const session = new HandoffSession({ title: ctx.sessionManager.getSessionName?.() ?? "untitled", cwd: ctx.cwd, brief, recent: recentConversation(await ctx.sessionManager.getBranch()) }, access, new AssistantCache(), {
                onLine: (line) => appendFileSync(log, `${JSON.stringify({ type: "line", ...line })}\n`, { mode: 0o600 }),
                onMetric: (metric) => appendFileSync(log, `${JSON.stringify({ type: "metric", ...metric })}\n`, { mode: 0o600 }),
                onReturn: (summary) => void finish("returned", summary).catch((error) => health.recordError("aside handback", error)),
                resident: process.env.OMO_ASIDE_RESIDENT !== "0",
                deferDream: () => {
                    if (process.env.OMO_ASIDE_DREAM === "omo")
                        return false;
                    const ledgerFile = join(dataDir ?? "", "dream.json");
                    const asideState = readJson(join(asideAccountDir(), "memory", ".dream-state.json"), {});
                    const decision = decideDream(readJson(ledgerFile, {}), typeof asideState.lastDreamAt === "number" ? asideState.lastDreamAt : undefined, Date.now());
                    writeJsonAtomic(ledgerFile, decision.ledger);
                    return decision.defer;
                },
            });
            await closeLingering();
            let server;
            try {
                server = await startProviderServer({ port, token: secret, respond: session.respond, admit: session.admit, modelId: () => ctx.model?.id ?? "omo", onRequest: (body) => debug("request", body) });
            }
            catch (error) {
                const holder = readJson(stateFile(), undefined);
                if (error.code === "EADDRINUSE")
                    throw new Error(holder && processAlive(holder.pid) ? `Aside is connected to another OmO session (pid ${holder.pid}); run /aside end there first` : `port ${port} is in use; set OMO_ASIDE_PORT to a free port`);
                throw error;
            }
            let saved;
            try {
                ensureProvider(port, secret, { id: ctx.model.id, contextWindow: ctx.model.contextWindow, maxTokens: ctx.model.maxTokens });
                saved = await withRepl((repl) => pointAsideAtOmo(repl, ctx.model?.id ?? "omo"));
            }
            catch (error) {
                await server.close();
                throw error;
            }
            active = { ui: ctx.ui, session, server, saved, log, startedAt };
            writeJsonAtomic(stateFile(), { pid: process.pid, startedAt, saved, log });
            ctx.ui.setStatus("aside", "Aside \u21c4 OmO (/aside end)");
            bringAsideForward();
            const compat = checkAsideApp(ctx.model.id);
            return [
                ...(compat?.notes.length ? [`Aside compatibility: ${compat.notes.join("; ")}.`] : []),
                `Aside is now connected to this OmO session. Every Aside chat, and Aside's background calls, run on ${ctx.model.provider}/${ctx.model.id} through OmO (with this session's fallbacks), with Aside's own tools, computer use and memory.`,
                "Tell the user, in one or two lines: switch to Aside and start a new chat there (New chat, or Ask Aside with Option+Shift+B); when they are done, say so in that chat and it sends them back here with a summary. /aside end also returns.",
                "Do not start the handed-over task in the terminal.",
            ].join("\n");
        }
        finally {
            starting = false;
        }
    };
    const checkAsideApp = (modelId) => {
        if (!dataDir)
            return undefined;
        const report = asideCompat(dataDir);
        if (!report)
            return undefined;
        const verdict = describeCompat(report, modelId);
        health.set("aside-app", verdict.ok, verdict.detail);
        return verdict;
    };
    let compatTimer;
    pi.on("session_start", async (_event, ctx) => {
        dataDir = join(extensionDataDir(ctx.agentDir), "aside");
        if (isSessionHost())
            return;
        recover().catch((error) => health.recordError("aside recovery", error));
        if (compatTimer)
            clearTimeout(compatTimer);
        compatTimer = safeTimeout("aside compatibility check", () => {
            compatTimer = undefined;
            return checkAsideApp();
        }, COMPAT_DELAY_MS);
    });
    pi.on("session_shutdown", async () => {
        if (compatTimer)
            clearTimeout(compatTimer);
        compatTimer = undefined;
        await closeLingering();
        await finish("shutdown");
    });
    pi.registerTool({
        name: "aside_handoff",
        label: "Aside handoff",
        description: "Connect this OmO session to the Aside browser's chat: Aside's chats then run on this session's model through OmO (with Aside's tools, computer use and memory) until the user returns. Use when the user asks to continue in Aside.",
        parameters: {
            type: "object",
            properties: {
                brief: { type: "string", description: "What the user wants to do in Aside, with the context from this session that the Aside chat needs (goal, URLs, constraints, what counts as done)." },
            },
            required: ["brief"],
        },
        async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
            const brief = isRecord(params) && typeof params.brief === "string" ? params.brief : "";
            try {
                return { content: [{ type: "text", text: await start(ctx, brief) }], details: {} };
            }
            catch (error) {
                return { content: [{ type: "text", text: `Could not connect Aside: ${errorText(error)}` }], details: {}, isError: true };
            }
        },
    });
    pi.registerCommand("aside", {
        description: "Aside handoff: show whether Aside is connected to this session, or end it and come back (/aside end). /aside mcp install [folders] lets Aside's agent read OmO sessions in those folders (read-only).",
        argumentHint: "[status|end|mcp install [folders]|mcp status|mcp remove]",
        handler: async (args, ctx) => {
            const [sub, ...words] = args.trim().split(/\s+/).filter(Boolean);
            if (sub === "mcp") {
                try {
                    ctx.ui.notify(await mcpCommand(words, ctx), "info");
                }
                catch (error) {
                    ctx.ui.notify(`Aside MCP: ${errorText(error)}`, "error");
                }
                return;
            }
            if (args.trim() === "end") {
                if (!active)
                    return ctx.ui.notify("Aside is not connected to this session.", "info");
                ctx.ui.setStatus("aside", undefined);
                await finish("ended");
                return;
            }
            const compat = checkAsideApp(ctx.model?.id);
            const compatLine = compat ? ` Aside compatibility: ${compat.notes.length ? compat.notes.join("; ") : compat.detail}.` : "";
            ctx.ui.notify((active
                ? `Aside is connected since ${new Date(active.startedAt).toLocaleTimeString()}: ${formatStats(active.session.stats())}. Record: ${active.log}. /aside end brings it back.`
                : "Aside is not connected. Ask OmO to continue in Aside to hand this session over.") + compatLine, "info");
        },
    });
    pi.on("agent_start", async (_event, ctx) => {
        if (!active)
            ctx.ui.setStatus("aside", undefined);
    });
}
