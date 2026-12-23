import { execFile } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { RpcClient } from "@code-yeongyu/senpi";
import type { Engine } from "../../shared/engine.ts";
import { omoCommand } from "../../shared/paths.ts";
import { safeInterval } from "../../shared/timers.ts";
import { isRecord } from "../../shared/data.ts";
import { type Inbox, type Presence, type PresenceBoard } from "./presence.ts";
import { type ChatEvent, type ChatMessage, type Dialog, imageFromDataUrl, type PaletteEntry, projectCommands, projectEvent, projectMessage, projectMessages } from "./project.ts";

const run = promisify(execFile);
const IDLE_CLOSE_MS = 20 * 60_000;
const LIST_CACHE_MS = 20_000;
const MAX_IMAGES = 4;
export const PAGE_MESSAGES = 150;

export function lastPage<T>(all: readonly T[], before = all.length): { messages: T[]; earlier: number } {
	const end = Math.max(0, Math.min(before, all.length));
	const start = Math.max(0, end - PAGE_MESSAGES);
	return { messages: all.slice(start, end), earlier: start };
}

export interface SessionRow {
	path: string;
	id: string;
	cwd: string;
	title: string;
	modified: number;
	messages: number;
	where: "terminal" | "host" | "saved";
}

export interface OpenedChat {
	chat: string;
	kind: "host" | "terminal";
	title: string;
	cwd: string;
	path?: string;
	busy: boolean;
	model?: string;
	messages: ChatMessage[];
	earlier: number;
	palette: PaletteEntry[];
	models: Array<{ provider: string; id: string; reasoning: boolean }>;
	dialogs: Dialog[];
}

export interface ChatHello {
	type: "hello";
	busy: boolean;
	/** When the running turn started, so a reconnecting page can show the real elapsed time. */
	since?: number;
	partial: string;
	thinking: string;
	tool?: string;
	dialogs: Dialog[];
}

type Listener = (event: ChatEvent | ChatHello) => void;

interface ChatHandle {
	id: string;
	kind: "host" | "terminal";
	listeners: Set<Listener>;
	sends: Map<string, Promise<{ ok: true }>>;
	lastUsed: number;
	busy: boolean;
	since?: number;
	partial: string;
	thinking: string;
	tool?: string;
	dialogs: Map<string, Dialog>;
	close(): Promise<void>;
}

interface HostChat extends ChatHandle {
	kind: "host";
	client: RpcClient;
	path?: string;
}

interface TerminalChat extends ChatHandle {
	kind: "terminal";
	pid: number;
	sessionId: string;
	file: string;
	offset: number;
	timer?: ReturnType<typeof setInterval>;
}

export function readTranscript(file: string, from = 0): { messages: ChatMessage[]; offset: number } {
	if (!existsSync(file)) return { messages: [], offset: from };
	const size = statSync(file).size;
	if (size <= from) return { messages: [], offset: from };
	const fd = openSync(file, "r");
	try {
		const buffer = Buffer.alloc(size - from);
		readSync(fd, buffer, 0, buffer.length, from);
		const text = buffer.toString("utf8");
		const end = text.lastIndexOf("\n");
		if (end === -1) return { messages: [], offset: from };
		const messages: ChatMessage[] = [];
		for (const line of text.slice(0, end).split("\n")) {
			try {
				const entry: unknown = JSON.parse(line);
				if (isRecord(entry) && entry.type === "message") {
					const message = projectMessage(entry.message);
					if (message) messages.push(message);
				}
			} catch {
				// Only complete lines are read; a line that is not JSON is not a transcript entry to render.
			}
		}
		return { messages, offset: from + Buffer.byteLength(text.slice(0, end + 1)) };
	} finally {
		closeSync(fd);
	}
}

export class ChatBridge {
	private readonly chats = new Map<string, HostChat | TerminalChat>();
	private readonly board: PresenceBoard;
	private readonly inbox: Inbox;
	private socket: string | undefined;
	private control: RpcClient | undefined;
	private listCache: { at: number; rows: SessionRow[] } | undefined;
	private gc: ReturnType<typeof setInterval> | undefined;

	private readonly engine: Engine;
	private readonly sessionsRoot: string;

	constructor(engine: Engine, sessionsRoot: string, board: PresenceBoard, inbox: Inbox) {
		this.engine = engine;
		this.sessionsRoot = sessionsRoot;
		this.board = board;
		this.inbox = inbox;
	}

	private async listDisk(): Promise<Awaited<ReturnType<Engine["SessionManager"]["listAll"]>>> {
		let folders: string[];
		try {
			folders = readdirSync(this.sessionsRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(this.sessionsRoot, d.name));
		} catch {
			return [];
		}
		const lists = await Promise.all(folders.map((folder) => this.engine.SessionManager.listAll(folder).catch(() => [])));
		return lists.flat();
	}

	private async hostSocket(): Promise<string> {
		if (this.socket) return this.socket;
		const { command, args } = omoCommand();
		const { stdout } = await run(command, [...args, "host", "ensure", "--policy", "never"], { timeout: 60_000 });
		const answer: unknown = JSON.parse(stdout.trim().split("\n").at(-1) ?? "{}");
		if (!isRecord(answer) || typeof answer.socket !== "string") throw new Error("omo host ensure did not report a socket");
		if (Array.isArray(answer.capabilities) && !answer.capabilities.includes("multi_session")) throw new Error("the OmO host does not support multiple sessions");
		this.socket = answer.socket;
		return this.socket;
	}

	private async controlClient(): Promise<RpcClient> {
		if (this.control) return this.control;
		const client = new this.engine.RpcClient({ socketPath: await this.hostSocket(), onDisconnect: () => (this.control = undefined) });
		await client.start();
		this.control = client;
		return client;
	}

	async sessions(force = false): Promise<SessionRow[]> {
		const now = Date.now();
		if (!force && this.listCache && now - this.listCache.at < LIST_CACHE_MS) return this.annotate(this.listCache.rows, now);
		const infos = await this.listDisk();
		const rows = infos
			.map((info) => ({
				path: info.path,
				id: info.id,
				cwd: info.cwd,
				title: (info.name || info.firstMessage || "untitled").replace(/\s+/g, " ").slice(0, 100),
				modified: info.modified instanceof Date ? info.modified.getTime() : Number(info.modified),
				messages: info.messageCount,
				where: "saved" as const,
			}))
			.sort((a, b) => b.modified - a.modified)
			.slice(0, 150);
		this.listCache = { at: now, rows };
		return this.annotate(rows, now);
	}

	private async annotate(rows: readonly SessionRow[], now: number): Promise<SessionRow[]> {
		const hosted = new Set<string>();
		try {
			for (const s of await (await this.controlClient()).listSessions()) if (s.sessionPath) hosted.add(s.sessionPath);
		} catch {
			// Without a host every session is still readable; only the live badge is missing.
		}
		return rows.map((row) => ({ ...row, where: this.board.owner(row.path, row.id, now) ? "terminal" : hosted.has(row.path) ? "host" : "saved" }));
	}

	private chat(id: unknown): HostChat | TerminalChat {
		const chat = typeof id === "string" ? this.chats.get(id) : undefined;
		if (!chat) throw new Error("this chat is no longer open; pick it again from the list");
		chat.lastUsed = Date.now();
		return chat;
	}

	private emit(chat: ChatHandle, event: ChatEvent): void {
		if (event.type === "busy") {
			chat.busy = true;
			chat.since = Date.now();
			chat.partial = "";
			chat.thinking = "";
			chat.tool = undefined;
		} else if (event.type === "idle") {
			chat.busy = false;
			chat.since = undefined;
			chat.tool = undefined;
		} else if (event.type === "text") chat.partial += event.delta;
		else if (event.type === "thinking") chat.thinking += event.delta;
		else if (event.type === "tool-start") chat.tool = event.name;
		else if (event.type === "tool-end") chat.tool = undefined;
		else if (event.type === "message") {
			chat.partial = "";
			chat.thinking = "";
		}
		else if (event.type === "dialog") chat.dialogs.set(event.dialog.id, event.dialog);
		else if (event.type === "dialog-closed") chat.dialogs.delete(event.id);
		for (const listener of chat.listeners) listener(event);
	}

	async open(body: Record<string, unknown>): Promise<OpenedChat> {
		const path = typeof body.path === "string" && body.path ? body.path : undefined;
		const cwd = typeof body.cwd === "string" && body.cwd ? body.cwd : undefined;
		if (!path && !cwd) throw new Error("choose a session or a folder");
		if (cwd && !path && !(existsSync(cwd) && statSync(cwd).isDirectory())) throw new Error(`not a folder: ${cwd}`);
		this.gc ??= safeInterval("chat.collect", () => this.collect(), 60_000);
		const owner = path ? this.board.owner(path, undefined, Date.now()) : undefined;
		if (owner && path) return this.openTerminal(path, owner);
		return this.openHost(path, cwd);
	}

	private async openTerminal(file: string, { pid, sessionId, cwd, name, busy }: Presence): Promise<OpenedChat> {
		const existing = [...this.chats.values()].find((c): c is TerminalChat => c.kind === "terminal" && c.file === file && c.pid === pid && c.sessionId === sessionId);
		const { messages, offset } = readTranscript(file);
		const id = existing?.id ?? `t-${Math.random().toString(36).slice(2, 10)}`;
		if (existing) existing.lastUsed = Date.now();
		if (!existing) {
			const chat: TerminalChat = {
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
					if (chat.timer) clearInterval(chat.timer);
				},
			};
			chat.timer = safeInterval("chat.terminal-poll", () => this.pollTerminal(chat), 1_500);
			this.chats.set(id, chat);
		}
		return { chat: id, kind: "terminal", title: name || "terminal session", cwd, path: file, busy, ...lastPage(messages), palette: [], models: [], dialogs: [] };
	}

	private terminalOwner(chat: TerminalChat): Presence | undefined {
		const owner = this.board.owner(chat.file, undefined, Date.now());
		return owner?.pid === chat.pid && owner.sessionId && owner.sessionId === chat.sessionId ? owner : undefined;
	}

	private enqueue(chat: TerminalChat, command: { kind: "prompt"; text: string } | { kind: "abort" }): void {
		if (!this.terminalOwner(chat)) throw new Error("The terminal session changed or ended. Open it again from the list.");
		this.inbox.push(chat.pid, { ...command, sessionId: chat.sessionId, at: Date.now() });
	}

	private pollTerminal(chat: TerminalChat): void {
		if (chat.listeners.size === 0) return;
		const { messages, offset } = readTranscript(chat.file, chat.offset);
		chat.offset = offset;
		for (const message of messages) this.emit(chat, { type: "message", message });
		const owner = this.terminalOwner(chat);
		const busy = owner?.busy ?? false;
		if (busy !== chat.busy) this.emit(chat, { type: busy ? "busy" : "idle" });
		if (!owner) this.emit(chat, { type: "notice", level: "warning", text: "The terminal session ended. Open it again from the list to continue it here." });
	}

	private async openHost(path: string | undefined, cwd: string | undefined): Promise<OpenedChat> {
		const existing = path ? [...this.chats.values()].find((c): c is HostChat => c.kind === "host" && c.path === path) : undefined;
		const client = existing?.client ?? new this.engine.RpcClient({ socketPath: await this.hostSocket(), onDisconnect: () => this.drop(id) });
		const id = existing?.id ?? `h-${Math.random().toString(36).slice(2, 10)}`;
		let chat = existing;
		if (!chat) {
			const created: HostChat = {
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
					} finally {
						await client.stop();
					}
				},
			};
			chat = created;
			await client.start();
			client.onEvent((event) => {
				const projected = projectEvent(event);
				if (projected) this.emit(created, projected);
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

	async send(body: Record<string, unknown>): Promise<{ ok: true }> {
		const chat = this.chat(body.chat);
		const id = body.requestId;
		if (typeof id !== "string" || !id) return this.deliver(chat, body);
		const pending = chat.sends.get(id);
		if (pending) return pending;
		const delivery = this.deliver(chat, body);
		chat.sends.set(id, delivery);
		try {
			return await delivery;
		} catch (error) {
			chat.sends.delete(id);
			throw error;
		}
	}

	private async deliver(chat: HostChat | TerminalChat, body: Record<string, unknown>): Promise<{ ok: true }> {
		const text = typeof body.text === "string" ? body.text.trim() : "";
		const images = (Array.isArray(body.images) ? body.images : []).slice(0, MAX_IMAGES).map(imageFromDataUrl).filter((i) => i !== undefined);
		if (!text && images.length === 0) throw new Error("nothing to send");
		if (chat.kind === "terminal") {
			if (images.length) throw new Error("images can only be sent to chats that run here, not to a terminal session");
			this.enqueue(chat, { kind: "prompt", text });
			return { ok: true };
		}
		const mode = body.mode === "steer" || body.mode === "followUp" ? body.mode : undefined;
		await chat.client.prompt(text, { ...(images.length ? { images } : {}), ...(chat.busy ? { streamingBehavior: mode ?? "steer" } : {}) });
		return { ok: true };
	}

	async history(body: Record<string, unknown>): Promise<{ messages: ChatMessage[]; earlier: number }> {
		const chat = this.chat(body.chat);
		const before = typeof body.before === "number" ? body.before : Number.POSITIVE_INFINITY;
		const all = chat.kind === "host" ? projectMessages(await chat.client.getMessages()) : readTranscript(chat.file).messages;
		return lastPage(all, before);
	}

	async abort(body: Record<string, unknown>): Promise<{ ok: true }> {
		const chat = this.chat(body.chat);
		if (chat.kind === "terminal") this.enqueue(chat, { kind: "abort" });
		else await chat.client.abort();
		return { ok: true };
	}

	async model(body: Record<string, unknown>): Promise<{ model: string }> {
		const chat = this.chat(body.chat);
		if (chat.kind !== "host") throw new Error("change the model in that terminal session itself");
		if (typeof body.provider !== "string" || typeof body.id !== "string") throw new Error("provider and id required");
		const model = await chat.client.setModel(body.provider, body.id);
		return { model: `${model.provider}/${model.id}` };
	}

	async answer(body: Record<string, unknown>): Promise<{ ok: true }> {
		const chat = this.chat(body.chat);
		if (chat.kind !== "host" || typeof body.id !== "string") throw new Error("no such question");
		const id = body.id;
		const reply = isRecord(body.reply) ? body.reply : {};
		const response =
			reply.cancelled === true
				? { type: "extension_ui_response" as const, id, cancelled: true as const }
				: typeof reply.confirmed === "boolean"
					? { type: "extension_ui_response" as const, id, confirmed: reply.confirmed }
					: isRecord(reply.answers)
						? { type: "extension_ui_response" as const, id, answers: reply.answers as Record<string, { selected: string[]; text?: string }>, ...(typeof reply.comment === "string" ? { comment: reply.comment } : {}) }
						: { type: "extension_ui_response" as const, id, value: String(reply.value ?? "") };
		await chat.client.sendExtensionUIResponse(response);
		chat.dialogs.delete(id);
		return { ok: true };
	}

	async close(body: Record<string, unknown>): Promise<{ ok: true }> {
		const chat = this.chat(body.chat);
		this.chats.delete(chat.id);
		await chat.close();
		return { ok: true };
	}

	subscribe(id: string, listener: Listener): () => void {
		const chat = this.chat(id);
		chat.listeners.add(listener);
		listener({ type: "hello", busy: chat.busy, ...(chat.since ? { since: chat.since } : {}), partial: chat.partial, thinking: chat.thinking, ...(chat.tool ? { tool: chat.tool } : {}), dialogs: [...chat.dialogs.values()] });
		return () => {
			if (chat.listeners.delete(listener) && !chat.listeners.size) chat.lastUsed = Date.now();
		};
	}

	private drop(id: string): void {
		const chat = this.chats.get(id);
		if (!chat) return;
		this.chats.delete(id);
		for (const listener of chat.listeners) listener({ type: "notice", level: "error", text: "Lost the connection to the OmO host. Open the chat again to continue." });
		this.socket = undefined;
	}

	private async collect(): Promise<void> {
		const now = Date.now();
		for (const chat of [...this.chats.values()]) {
			if (chat.listeners.size > 0 || (chat.kind === "host" && chat.busy) || now - chat.lastUsed < IDLE_CLOSE_MS) continue;
			this.chats.delete(chat.id);
			await chat.close().catch(() => undefined);
		}
	}

	async shutdown(): Promise<void> {
		if (this.gc) clearInterval(this.gc);
		for (const chat of [...this.chats.values()]) await chat.close().catch(() => undefined);
		this.chats.clear();
		await this.control?.stop().catch(() => undefined);
		this.control = undefined;
	}
}
