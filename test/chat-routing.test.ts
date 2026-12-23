import { afterEach, expect, jest, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { ChatBridge } from "../src/modules/chat/bridge.ts";
import chatModule from "../src/modules/chat/index.ts";
import { Inbox, PresenceBoard } from "../src/modules/chat/presence.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	try {
		for (const cleanup of cleanups.splice(0)) await cleanup();
	} finally {
		jest.useRealTimers();
	}
});

function terminal() {
	jest.useFakeTimers();
	const agentDir = mkdtempSync(join(import.meta.dir, ".chat-"));
	const dir = join(agentDir, "omo-mods", "chat");
	const board = new PresenceBoard(join(dir, "presence"));
	const inbox = new Inbox(join(dir, "inbox"));
	const bridge = new ChatBridge({} as never, agentDir, board, inbox);
	const path = join(agentDir, "a.jsonl");
	const presence = { pid: process.pid, sessionFile: path, sessionId: "a", cwd: agentDir, busy: true, beat: Date.now() };
	board.write(presence);
	cleanups.push(async () => {
		await bridge.shutdown();
		rmSync(agentDir, { recursive: true, force: true });
	});
	return { agentDir, path, presence, board, inbox, bridge };
}

test("terminal refuses queued sends and aborts after a session switch", async () => {
	const { agentDir, path, bridge } = terminal();
	const handlers = new Map<string, (event: object, ctx: object) => Promise<void>>();
	const delivered: string[] = [];
	const warnings: string[] = [];
	let session = "a";
	const ctx = {
		mode: "tui", agentDir, cwd: agentDir, isIdle: () => true,
		sessionManager: { getSessionId: () => session, getSessionFile: () => path },
		abort: () => delivered.push("abort"), ui: { notify: (message: string) => warnings.push(message) },
	};
	chatModule({
		on: (name: string, handler: (event: object, ctx: object) => Promise<void>) => handlers.set(name, handler),
		sendUserMessage: (text: string) => delivered.push(text),
	} as never, { register() {} } as never);
	try {
		await handlers.get("session_start")?.({}, ctx);
		const { chat } = await bridge.open({ path });
		await bridge.send({ chat, text: "first" });
		jest.advanceTimersByTime(1500);
		await bridge.send({ chat, text: "second" });
		await bridge.abort({ chat });
		session = "b";
		jest.advanceTimersByTime(1500);
		expect(delivered).toEqual(["first"]);
		expect(warnings).toHaveLength(2);
	} finally {
		await handlers.get("session_shutdown")?.({}, ctx);
	}
});

test("a stale terminal page reports a changed owner before enqueue", async () => {
	const { path, board, presence, bridge, inbox } = terminal();
	const { chat } = await bridge.open({ path });
	board.write({ ...presence, sessionId: "b" });
	await expect(bridge.send({ chat, text: "stale" })).rejects.toThrow(/session/i);
	await expect(bridge.abort({ chat })).rejects.toThrow(/session/i);
	expect(inbox.take(process.pid)).toEqual([]);
});

test("busy terminal expires only after the last listener has been gone for the idle window", async () => {
	const { path, bridge, board, presence } = terminal();
	const { chat } = await bridge.open({ path });
	const unsubscribe = bridge.subscribe(chat, () => {});
	jest.setSystemTime(Date.now() + 21 * 60_000);
	board.write({ ...presence, beat: Date.now() });
	jest.advanceTimersByTime(60_000);
	unsubscribe();
	jest.advanceTimersByTime(60_000);
	await expect(bridge.history({ chat })).resolves.toMatchObject({ messages: [] });
	jest.setSystemTime(Date.now() + 21 * 60_000);
	jest.advanceTimersByTime(60_000);
	await expect(bridge.history({ chat })).rejects.toThrow("no longer open");
});

test.each([false, true])("lost send response delivers once, switch chat: %s", async (switchChat) => {
	const { path, bridge, inbox, board, presence } = terminal();
	const { chat } = await bridge.open({ path });
	const second = join(presence.cwd, "b.jsonl");
	board.write({ ...presence, sessionFile: second, sessionId: "b" });
	const other = await bridge.open({ path: second });
	board.write(presence);
	const requests: string[] = [];
	const input = { value: "once", style: {} };
	const list = { querySelector: () => null, insertAdjacentHTML() {}, lastElementChild: {} };
	const page = {
		RENDER: {}, HANDLERS: [], esc: String,
		document: { addEventListener() {}, getElementById: (id: string) => id === "chat-input" ? input : id === "chat-msgs" ? list : null },
		setInterval() {}, setTimeout: (fn: () => void) => fn(), crypto, toast() {},
		async api(_url: string, body: { chat: string }) {
			requests.push(body.chat);
			await bridge.send(body);
			if (requests.length === 1) {
				if (switchChat) ui.chat = other.chat;
				throw new Error("fetch failed");
			}
		},
	};
	const script = readFileSync(join(import.meta.dir, "../src/hub/tabs/chat.js"), "utf8");
	const { ui, send }: { ui: { chat: string }; send: () => Promise<void> } =
		runInNewContext(`${script}\nchatUI.busy = true; ({ ui: chatUI, send: chatSend })`, page);
	ui.chat = chat;
	await send();
	expect(requests).toEqual([chat, chat]);
	ui.chat = chat;
	input.value = "once";
	await send();
	expect(inbox.take(process.pid)).toHaveLength(2);
});

test.each([
	{ lostResponseFirst: false, sentTo: ["closed", "reopened"] },
	{ lostResponseFirst: true, sentTo: ["closed", "closed"] },
])("a closed chat reopens for a send only when it cannot have arrived already: %j", async ({ lostResponseFirst, sentTo }) => {
	const requests: string[] = [];
	const bubble = { classList: { add() {} }, dataset: {}, insertAdjacentHTML() {} };
	const input = { value: "hello", style: {} };
	const list = { querySelector: () => null, insertAdjacentHTML() {}, lastElementChild: bubble };
	const page = {
		RENDER: {}, HANDLERS: [], esc: String,
		document: { addEventListener() {}, getElementById: (id: string) => id === "chat-input" ? input : id === "chat-msgs" ? list : null },
		setInterval() {}, setTimeout: (fn: () => void) => fn(), crypto, toast() {},
		async api(_url: string, body: { chat: string }) {
			requests.push(body.chat);
			if (lostResponseFirst && requests.length === 1) throw new Error("fetch failed");
			if (body.chat === "closed") throw new Error("this chat is no longer open; pick it again from the list");
		},
	};
	const script = readFileSync(join(import.meta.dir, "../src/hub/tabs/chat.js"), "utf8");
	const send: () => Promise<void> = runInNewContext(`${script}
chatOpen = async () => { chatUI.chat = "reopened"; };
Object.assign(chatUI, { busy: true, chat: "closed", reopenTarget: { path: "a.jsonl" } }); chatSend`, page);
	await send();
	expect(requests).toEqual([...sentTo]);
});
