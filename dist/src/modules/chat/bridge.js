import { execFile } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { omoCommand } from "../../shared/paths.js";
import { safeInterval } from "../../shared/timers.js";
import { isRecord } from "../../shared/data.js";
import {} from "./presence.js";
import { imageFromDataUrl, projectCommands, projectEvent, projectMessage, projectMessages } from "./project.js";
const run = promisify(execFile);
const IDLE_CLOSE_MS = 20 * 60_000;
const LIST_CACHE_MS = 20_000;
const MAX_IMAGES = 4;
export const PAGE_MESSAGES = 150;
export function lastPage(all, before = all.length) {
    const end = Math.max(0, Math.min(before, all.length));
    const start = Math.max(0, end - PAGE_MESSAGES);
    return { messages: all.slice(start, end), earlier: start };
}
export function readTranscript(file, from = 0) {
    if (!existsSync(file))
        return { messages: [], offset: from };
    const size = statSync(file).size;
    if (size <= from)
        return { messages: [], offset: from };
    const fd = openSync(file, "r");
    try {
        const buffer = Buffer.alloc(size - from);
        readSync(fd, buffer, 0, buffer.length, from);
        const text = buffer.toString("utf8");
        const end = text.lastIndexOf("\n");
        if (end === -1)
            return { messages: [], offset: from };
        const messages = [];
        for (const line of text.slice(0, end).split("\n")) {
            try {
                const entry = JSON.parse(line);
                if (isRecord(entry) && entry.type === "message") {
                    const message = projectMessage(entry.message);
                    if (message)
                        messages.push(message);
                }
            }
            catch {
                // Only complete lines are read; a line that is not JSON is not a transcript entry to render.
            }
        }
        return { messages, offset: from + Buffer.byteLength(text.slice(0, end + 1)) };
    }
    finally {
        closeSync(fd);
    }
}
export class ChatBridge {
    chats = new Map();
    board;
    inbox;
    socket;
    control;
    listCache;
    gc;
    engine;
    sessionsRoot;
    constructor(engine, sessionsRoot, board, inbox) {
        this.engine = engine;
        this.sessionsRoot = sessionsRoot;
        this.board = board;
        this.inbox = inbox;
    }
    async listDisk() {
        let folders;
        try {
            folders = readdirSync(this.sessionsRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(this.sessionsRoot, d.name));
        }
        catch {
            return [];
        }
        const lists = await Promise.all(folders.map((folder) => this.engine.SessionManager.listAll(folder).catch(() => [])));
        return lists.flat();
    }
    async hostSocket() {
        if (this.socket)
            return this.socket;
        const { command, args } = omoCommand();
        const { stdout } = await run(command, [...args, "host", "ensure", "--policy", "never"], { timeout: 60_000 });
        const answer = JSON.parse(stdout.trim().split("\n").at(-1) ?? "{}");
        if (!isRecord(answer) || typeof answer.socket !== "string")
            throw new Error("omo host ensure did not report a socket");
        if (Array.isArray(answer.capabilities) && !answer.capabilities.includes("multi_session"))
            throw new Error("the OmO host does not support multiple sessions");
        this.socket = answer.socket;
        return this.socket;
    }
    async controlClient() {
        if (this.control)
            return this.control;
        const client = new this.engine.RpcClient({ socketPath: await this.hostSocket(), onDisconnect: () => (this.control = undefined) });
        await client.start();
        this.control = client;
        return client;
    }
    async sessions(force = false) {
        const now = Date.now();
        if (!force && this.listCache && now - this.listCache.at < LIST_CACHE_MS)
            return this.annotate(this.listCache.rows, now);
        const infos = await this.listDisk();
        const rows = infos
            .map((info) => ({
            path: info.path,
            id: info.id,
            cwd: info.cwd,
            title: (info.name || info.firstMessage || "untitled").replace(/\s+/g, " ").slice(0, 100),
            modified: info.modified instanceof Date ? info.modified.getTime() : Number(info.modified),
            messages: info.messageCount,
            where: "saved",
        }))
            .sort((a, b) => b.modified - a.modified)
            .slice(0, 150);
        this.listCache = { at: now, rows };
        return this.annotate(rows, now);
    }
    async annotate(rows, now) {
        const hosted = new Set();
        try {
            for (const s of await (await this.controlClient()).listSessions())
                if (s.sessionPath)
                    hosted.add(s.sessionPath);
        }
        catch {
            // Without a host every session is still readable; only the live badge is missing.
        }
        return rows.map((row) => ({ ...row, where: this.board.owner(row.path, row.id, now) ? "terminal" : hosted.has(row.path) ? "host" : "saved" }));
    }
    chat(id) {
        const chat = typeof id === "string" ? this.chats.get(id) : undefined;
        if (!chat)
            throw new Error("this chat is no longer open; pick it again from the list");
        chat.lastUsed = Date.now();
        return chat;
    }
    emit(chat, event) {
        if (event.type === "busy") {
            chat.busy = true;
            chat.since = Date.now();
            chat.partial = "";
            chat.thinking = "";
            chat.tool = undefined;
        }
        else if (event.type === "idle") {
            chat.busy = false;
            chat.since = undefined;
            chat.tool = undefined;
        }
        else if (event.type === "text")
            chat.partial += event.delta;
        else if (event.type === "thinking")
            chat.thinking += event.delta;
        else if (event.type === "tool-start")
            chat.tool = event.name;
        else if (event.type === "tool-end")
            chat.tool = undefined;
        else if (event.type === "message") {
            chat.partial = "";
            chat.thinking = "";
        }
        else if (event.type === "dialog")
            chat.dialogs.set(event.dialog.id, event.dialog);
        else if (event.type === "dialog-closed")
            chat.dialogs.delete(event.id);
        for (const listener of chat.listeners)
            listener(event);
    }
    async open(body) {
        const path = typeof body.path === "string" && body.path ? body.path : undefined;
        const cwd = typeof body.cwd === "string" && body.cwd ? body.cwd : undefined;
        if (!path && !cwd)
            throw new Error("choose a session or a folder");
        if (cwd && !path && !(existsSync(cwd) && statSync(cwd).isDirectory()))
            throw new Error(`not a folder: ${cwd}`);
        this.gc ??= safeInterval("chat.collect", () => this.collect(), 60_000);
        const owner = path ? this.board.owner(path, undefined, Date.now()) : undefined;
        if (owner && path)
            return this.openTerminal(path, owner);
        return this.openHost(path, cwd);
    }
    async openTerminal(file, { pid, sessionId, cwd, name, busy }) {
        const existing = [...this.chats.values()].find((c) => c.kind === "terminal" && c.file === file && c.pid === pid && c.sessionId === sessionId);
        const { messages, offset } = readTranscript(file);
        const id = existing?.id ?? `t-${Math.random().toString(36).slice(2, 10)}`;
        if (existing)
            existing.lastUsed = Date.now();
        if (!existing) {
            const chat = {
                id,
                kind: "terminal",
                pid,
                sessionId,
                file,
                offset,
                listeners: new Set(),
                sends: new Map(),
                lastUsed: Date.now(),
                busy,
                partial: "",
                thinking: "",
                dialogs: new Map(),
                close: async () => {
                    if (chat.timer)
                        clearInterval(chat.timer);
                },
            };
            chat.timer = safeInterval("chat.terminal-poll", () => this.pollTerminal(chat), 1_500);
            this.chats.set(id, chat);
        }
        return { chat: id, kind: "terminal", title: name || "terminal session", cwd, path: file, busy, ...lastPage(messages), palette: [], models: [], dialogs: [] };
    }
    terminalOwner(chat) {
        const owner = this.board.owner(chat.file, undefined, Date.now());
        return owner?.pid === chat.pid && owner.sessionId && owner.sessionId === chat.sessionId ? owner : undefined;
    }
    enqueue(chat, command) {
        if (!this.terminalOwner(chat))
            throw new Error("The terminal session changed or ended. Open it again from the list.");
        this.inbox.push(chat.pid, { ...command, sessionId: chat.sessionId, at: Date.now() });
    }
    pollTerminal(chat) {
        if (chat.listeners.size === 0)
            return;
        const { messages, offset } = readTranscript(chat.file, chat.offset);
        chat.offset = offset;
        for (const message of messages)
            this.emit(chat, { type: "message", message });
        const owner = this.terminalOwner(chat);
        const busy = owner?.busy ?? false;
        if (busy !== chat.busy)
            this.emit(chat, { type: busy ? "busy" : "idle" });
        if (!owner)
            this.emit(chat, { type: "notice", level: "warning", text: "The terminal session ended. Open it again from the list to continue it here." });
    }
    async openHost(path, cwd) {
        const existing = path ? [...this.chats.values()].find((c) => c.kind === "host" && c.path === path) : undefined;
        const client = existing?.client ?? new this.engine.RpcClient({ socketPath: await this.hostSocket(), onDisconnect: () => this.drop(id) });
        const id = existing?.id ?? `h-${Math.random().toString(36).slice(2, 10)}`;
        let chat = existing;
        if (!chat) {
            const created = {
                id,
                kind: "host",
                client,
                listeners: new Set(),
                sends: new Map(),
                lastUsed: Date.now(),
                busy: false,
                partial: "",
                thinking: "",
                dialogs: new Map(),
                close: async () => {
                    try {
                        await client.closeSession();
                    }
                    finally {
                        await client.stop();
                    }
                },
            };
            chat = created;
            await client.start();
            client.onEvent((event) => {
                const projected = projectEvent(event);
                if (projected)
                    this.emit(created, projected);
            });
            await client.setClientInfo(100, ["question"]);
            const opened = await client.openSession({ ...(path ? { sessionPath: path } : {}), ...(cwd ? { cwd } : {}), retain_on_disconnect: true, auto_title: true });
            created.path = opened.state.sessionFile ?? path;
            created.busy = opened.state.isStreaming === true;
            this.chats.set(id, created);
        }
        const [state, messages, commands, models] = await Promise.all([chat.client.getState(), chat.client.getMessages(), chat.client.getCommands(), chat.client.getAvailableModels()]);
        return {
            chat: id,
            kind: "host",
            title: state.sessionName || (path ? "session" : "new chat"),
            cwd: state.cwd ?? cwd ?? "",
            ...(chat.path ? { path: chat.path } : {}),
            busy: state.isStreaming === true,
            ...(state.model ? { model: `${state.model.provider}/${state.model.id}` } : {}),
            ...lastPage(projectMessages(messages)),
            palette: projectCommands(commands),
            models: models.map((m) => ({ provider: m.provider, id: m.id, reasoning: m.reasoning })),
            dialogs: [...chat.dialogs.values()],
        };
    }
    async send(body) {
        const chat = this.chat(body.chat);
        const id = body.requestId;
        if (typeof id !== "string" || !id)
            return this.deliver(chat, body);
        const pending = chat.sends.get(id);
        if (pending)
            return pending;
        const delivery = this.deliver(chat, body);
        chat.sends.set(id, delivery);
        try {
            return await delivery;
        }
        catch (error) {
            chat.sends.delete(id);
            throw error;
        }
    }
    async deliver(chat, body) {
        const text = typeof body.text === "string" ? body.text.trim() : "";
        const images = (Array.isArray(body.images) ? body.images : []).slice(0, MAX_IMAGES).map(imageFromDataUrl).filter((i) => i !== undefined);
        if (!text && images.length === 0)
            throw new Error("nothing to send");
        if (chat.kind === "terminal") {
            if (images.length)
                throw new Error("images can only be sent to chats that run here, not to a terminal session");
            this.enqueue(chat, { kind: "prompt", text });
            return { ok: true };
        }
        const mode = body.mode === "steer" || body.mode === "followUp" ? body.mode : undefined;
        await chat.client.prompt(text, { ...(images.length ? { images } : {}), ...(chat.busy ? { streamingBehavior: mode ?? "steer" } : {}) });
        return { ok: true };
    }
    async history(body) {
        const chat = this.chat(body.chat);
        const before = typeof body.before === "number" ? body.before : Number.POSITIVE_INFINITY;
        const all = chat.kind === "host" ? projectMessages(await chat.client.getMessages()) : readTranscript(chat.file).messages;
        return lastPage(all, before);
    }
    async abort(body) {
        const chat = this.chat(body.chat);
        if (chat.kind === "terminal")
            this.enqueue(chat, { kind: "abort" });
        else
            await chat.client.abort();
        return { ok: true };
    }
    async model(body) {
        const chat = this.chat(body.chat);
        if (chat.kind !== "host")
            throw new Error("change the model in that terminal session itself");
        if (typeof body.provider !== "string" || typeof body.id !== "string")
            throw new Error("provider and id required");
        const model = await chat.client.setModel(body.provider, body.id);
        return { model: `${model.provider}/${model.id}` };
    }
    async answer(body) {
        const chat = this.chat(body.chat);
        if (chat.kind !== "host" || typeof body.id !== "string")
            throw new Error("no such question");
        const id = body.id;
        const reply = isRecord(body.reply) ? body.reply : {};
        const response = reply.cancelled === true
            ? { type: "extension_ui_response", id, cancelled: true }
            : typeof reply.confirmed === "boolean"
                ? { type: "extension_ui_response", id, confirmed: reply.confirmed }
                : isRecord(reply.answers)
                    ? { type: "extension_ui_response", id, answers: reply.answers, ...(typeof reply.comment === "string" ? { comment: reply.comment } : {}) }
                    : { type: "extension_ui_response", id, value: String(reply.value ?? "") };
        await chat.client.sendExtensionUIResponse(response);
        chat.dialogs.delete(id);
        return { ok: true };
    }
    async close(body) {
        const chat = this.chat(body.chat);
        this.chats.delete(chat.id);
        await chat.close();
        return { ok: true };
    }
    subscribe(id, listener) {
        const chat = this.chat(id);
        chat.listeners.add(listener);
        listener({ type: "hello", busy: chat.busy, ...(chat.since ? { since: chat.since } : {}), partial: chat.partial, thinking: chat.thinking, ...(chat.tool ? { tool: chat.tool } : {}), dialogs: [...chat.dialogs.values()] });
        return () => {
            if (chat.listeners.delete(listener) && !chat.listeners.size)
                chat.lastUsed = Date.now();
        };
    }
    drop(id) {
        const chat = this.chats.get(id);
        if (!chat)
            return;
        this.chats.delete(id);
        for (const listener of chat.listeners)
            listener({ type: "notice", level: "error", text: "Lost the connection to the OmO host. Open the chat again to continue." });
        this.socket = undefined;
    }
    async collect() {
        const now = Date.now();
        for (const chat of [...this.chats.values()]) {
            if (chat.listeners.size > 0 || (chat.kind === "host" && chat.busy) || now - chat.lastUsed < IDLE_CLOSE_MS)
                continue;
            this.chats.delete(chat.id);
            await chat.close().catch(() => undefined);
        }
    }
    async shutdown() {
        if (this.gc)
            clearInterval(this.gc);
        for (const chat of [...this.chats.values()])
            await chat.close().catch(() => undefined);
        this.chats.clear();
        await this.control?.stop().catch(() => undefined);
        this.control = undefined;
    }
}
