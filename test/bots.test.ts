import { expect, test } from "bun:test";
import { Hub } from "../src/hub/hub.ts";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext, ExtensionToolContext, ToolDefinition } from "@code-yeongyu/senpi";
import { BotAdapters, type Bot } from "../src/modules/bots/adapters.ts";
import { BotDeliveries, type BotsSnapshot, type Delivery } from "../src/modules/bots/deliveries.ts";
import { handoffBrief, packageContext } from "../src/modules/bots/context.ts";
import { applyBotRequest, registerBots } from "../src/modules/bots/index.ts";
import { handlePanelRequest } from "../src/modules/dashboard/requests.ts";

const bop: Bot = { id: "bop", label: "Bop", adapter: "bop" };
const hermes: Bot = { id: "hermes", label: "Hermes Agent", adapter: "hermes" };

test("background Bop delivery records queue and running states before announcing its reply", async () => {
	const queued = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const snapshots: BotsSnapshot[] = [];
	const completed: { delivery: Delivery; wait: boolean }[] = [];
	let now = 100;
	let polls = 0;
	const book = new BotDeliveries("session", [bop], {
		adapters: {
			status: async () => ({ state: "ready" }),
			send: async () => ({ pending: "job", status: "queued" }),
			poll: async () => ++polls === 1 ? { pending: "job", status: "running" } : { text: "done" },
		},
		pause: async () => { if (!polls) { queued.resolve(); await release.promise; } },
		now: () => now++,
		changed: (snapshot) => snapshots.push(snapshot),
		completed: (delivery, wait) => completed.push({ delivery, wait }),
	});
	try {
		const delivery = book.send("BOP", "task", "context and task", true);
		await queued.promise;
		expect(delivery.state).toBe("sending");
		expect(book.snapshot().deliveries[0]?.state).toBe("queued");
		expect(book.snapshot().bots[0]?.state).toBe("busy");
		expect(completed).toEqual([]);
		expect(() => book.send("bop", "duplicate", "duplicate")).toThrow("active delivery");
		release.resolve();
		await book.settled(delivery.id);
		expect(snapshots.map((snapshot) => snapshot.deliveries[0]?.state)).toEqual(["sending", "queued", "running", "done"]);
		expect(book.reply(delivery.id)).toBe("done");
		expect(completed.map(({ delivery, wait }) => ({ state: delivery.state, wait }))).toEqual([{ state: "done", wait: false }]);
		expect(completed[0]?.delivery.updatedAt).toBeGreaterThan(completed[0]?.delivery.createdAt ?? 0);
	} finally { release.resolve(); await book.stop(); }
});

test("delivery snapshots retain thirty entries and redact keys in text replies and errors", async () => {
	const bot = { ...hermes, apiKey: "TOPSECRET", command: "/private/command" };
	let fail = false;
	const book = new BotDeliveries("session", [bot], {
		now: () => 123,
		adapters: { status: async () => ({ state: "ready", detail: "TOPSECRET" }), send: async () => ({ text: "TOPSECRET answer", failed: fail }), poll: async () => ({ text: "" }) },
	});
	try {
		await book.refresh();
		const ids: string[] = [];
		for (let index = 0; index < 32; index++) {
			fail = index === 31;
			const row = book.send("Hermes Agent", `TOPSECRET ${index} ${"x".repeat(350)}`, "payload", false);
			ids.push(row.id);
			await book.settled(row.id);
		}
		const snapshot = book.snapshot();
		expect(snapshot.sessionId).toBe("session");
		expect(snapshot.updatedAt).toBe(123);
		expect(snapshot.deliveries.map((row) => row.id)).toEqual(ids.slice(-30));
		expect(snapshot.deliveries[0]?.text.length).toBeLessThanOrEqual(300);
		expect(snapshot.deliveries.at(-1)).toMatchObject({ state: "failed", error: "[redacted] answer", withContext: false, createdAt: 123, updatedAt: 123 });
		const json = JSON.stringify(snapshot);
		expect(json).not.toContain("TOPSECRET");
		expect(json).not.toContain("apiKey");
		expect(json).not.toContain("/private/command");
		expect(() => book.reply(ids.at(-1) ?? "")).toThrow("Completed bot reply");
	} finally { await book.stop(); }
});

test("session stop aborts pending commands and suppresses reply announcements", async () => {
	const started = Promise.withResolvers<void>();
	const completed: Delivery[] = [];
	const adapters = new BotAdapters({ exec: async (_command, _args, options) => {
		await new Promise<void>((_resolve, reject) => {
			options.signal?.addEventListener("abort", () => reject(new Error("cancelled")), { once: true });
			started.resolve();
		});
		return { code: 0, stdout: "never", stderr: "" };
	} });
	const book = new BotDeliveries("session", [hermes], { adapters, now: () => 123, completed: (row) => completed.push(row) });
	const row = book.send("hermes", "task", "task");
	await started.promise;
	await book.stop();
	expect(book.snapshot().deliveries).toEqual([{ ...row, state: "failed", error: "Session closed or changed", updatedAt: 123 }]);
	expect(completed).toEqual([]);
	expect(() => book.send("hermes", "new", "new")).toThrow();
});

test("context budget preserves the instruction and takes only recent user and assistant messages", () => {
	const entries = Array.from({ length: 15 }, (_, index) => ({ type: "message", message: { role: index % 2 ? "assistant" : "user", content: `message-${index}: ${"x".repeat(1000)}` } }));
	entries.push({ type: "message", message: { role: "toolResult", content: "PRIVATE_TOOL_OUTPUT" } });
	const instruction = "do this ".repeat(2000);
	const brief = handoffBrief({
		name: "Session Alpha", cwd: "/work", branch: "feature",
		goal: { objective: "Ship handoff", status: "active" },
		todos: [{ name: "Build", tasks: [{ content: "Adapters", status: "completed" }, { content: "UI", status: "in_progress" }] }],
		entries,
	}, instruction);
	expect(brief.endsWith(instruction)).toBe(true);
	expect(brief.length - instruction.length).toBeLessThanOrEqual(6150);
	for (const required of ["Session Alpha", "/work", "feature", "Ship handoff", "active", "Build", "completed", "in_progress", "message-14"]) expect(brief).toContain(required);
	expect(brief).not.toContain("message-0:");
	expect(brief).not.toContain("PRIVATE_TOOL_OUTPUT");
});

type Command = Parameters<ExtensionAPI["registerCommand"]>[1];
function fixture(agentDir = "/nonexistent/bots-test-agent") {
	const handlers = new Map<string, (event: unknown, ctx: ExtensionContext) => unknown>();
	const tools = new Map<string, ToolDefinition>();
	const commands = new Map<string, Command>();
	const messages: { message: unknown; options: unknown }[] = [];
	const notices: string[] = [];
	const pasted: string[] = [];
	const snapshots: BotsSnapshot[] = [];
	let session = "one";
	const ctx = {
		cwd: "/work", agentDir,
		sessionManager: {
			getSessionId: () => session, getSessionDir: () => undefined, getSessionName: () => "Test session",
			getBranch: async () => [
				{ type: "message", message: { role: "user", content: "prior user message" } },
				{ type: "custom", customType: "senpi.todo-state", data: { phases: [{ name: "Build", tasks: [{ content: "Implement task", status: "in_progress" }] }] } },
			],
		},
		modelRegistry: { getAvailable: () => [] },
		ui: { notify: (text: string) => notices.push(text), pasteToEditor: (text: string) => pasted.push(text), getEditorText: () => "", setEditorText: () => {} },
	} as unknown as ExtensionContext;
	const pi = {
		on: (name: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => handlers.set(name, handler),
		registerTool: (tool: ToolDefinition) => tools.set(tool.name, tool),
		registerCommand: (name: string, command: Command) => commands.set(name, command),
		sendMessage: (message: unknown, options: unknown) => messages.push({ message, options }),
		setModel: async () => true, setThinkingLevel: () => {},
	} as unknown as ExtensionAPI;
	const fire = async (event: string) => { await handlers.get(event)?.({}, ctx); };
	const tool = async (params: unknown) => {
		const registered = tools.get("bot_send");
		if (!registered) throw new Error("Missing bot_send");
		return registered.execute("call", params, undefined, undefined, ctx as ExtensionToolContext);
	};
	return { pi, ctx, snapshots, notices, pasted, messages, commands, tool, fire, switchSession: () => { session = "two"; } };
}

test("session context packaging reads native todos and resolves the session cwd branch", async () => {
	const f = fixture();
	let lookedUp = false;
	const brief = await packageContext(f.ctx, "new instruction", async (cwd) => {
		expect(cwd).toBe("/work");
		lookedUp = true;
		return "feature-bot";
	});
	expect(lookedUp).toBe(true);
	for (const value of ["Test session", "/work", "feature-bot", "Build", "in_progress", "Implement task", "prior user message", "new instruction"]) expect(brief).toContain(value);
});

test.each([false, true])("bot_send returns immediately and only wait=%s controls a follow-up turn", async (wait) => {
	const f = fixture();
	const release = Promise.withResolvers<void>();
	const completed = Promise.withResolvers<void>();
	const payloads: string[] = [];
	let briefs = 0;
	registerBots(f.pi, new Hub(), {
		read: () => [hermes],
		brief: async (_ctx, text) => { briefs++; return `context:${text}`; },
		publish: (_ctx, snapshot) => f.snapshots.push(snapshot),
		deps: {
			now: () => 123,
			adapters: { status: async () => ({ state: "ready" }), send: async (_bot, text) => { payloads.push(text); await release.promise; return { text: "answer" }; }, poll: async () => ({ text: "" }) },
			completed: () => completed.resolve(),
		},
	});
	try {
		await f.fire("session_start");
		const result = await f.tool({ bot: "HERMES AGENT", message: "task", includeContext: wait, wait });
		expect(result.isError).not.toBe(true);
		expect(f.snapshots.at(-1)?.deliveries[0]?.state).toBe("sending");
		expect(payloads).toEqual([wait ? "context:task" : "task"]);
		expect(briefs).toBe(wait ? 1 : 0);
		expect(f.messages).toEqual([]);
		release.resolve();
		await completed.promise;
		expect(f.messages).toHaveLength(1);
		expect(f.messages[0]?.options).toEqual({ triggerTurn: wait, deliverAs: wait ? "followUp" : "nextTurn" });
		expect(f.messages[0]?.message).toMatchObject({ customType: "omo-mods.bot-reply", details: { botId: "hermes", reply: "answer", state: "done", withContext: wait } });
		expect(f.notices).toContain("hermes: reply received");
	} finally { release.resolve(); await f.fire("session_shutdown"); }
});

test("slash command and dashboard requests use the same deliveries and insert replies without submitting", async () => {
	const f = fixture();
	const bots = new Proxy(f.pi, {});
	const dashboard = new Proxy(f.pi, {});
	const hub = new Hub();
	let completed = Promise.withResolvers<void>();
	const payloads: string[] = [];
	registerBots(bots, hub, {
		read: () => [hermes], brief: async (_ctx, text) => `brief:${text}`,
		publish: (_ctx, snapshot) => f.snapshots.push(snapshot),
		deps: {
			now: () => 123,
			adapters: { status: async () => ({ state: "ready" }), send: async (_bot, text) => { payloads.push(text); return { text: "panel reply" }; }, poll: async () => ({ text: "" }) },
			completed: () => completed.resolve(),
		},
	});
	const actions = {
		mcp: async () => async () => {}, agent: async () => {}, automation: async () => {},
		bot: (request: Parameters<typeof applyBotRequest>[2]) => applyBotRequest(hub, f.ctx, request),
	};
	try {
		await f.fire("session_start");
		const command = f.commands.get("bot");
		if (!command) throw new Error("Missing bot command");
		expect(await command.getArgumentCompletions?.("he")).toEqual([{ value: "hermes", label: "hermes" }]);
		await command.handler("Hermes Agent slash task", f.ctx as Parameters<Command["handler"]>[1]);
		await completed.promise;
		expect(payloads).toEqual(["brief:slash task"]);
		completed = Promise.withResolvers<void>();
		await handlePanelRequest({ id: "send", action: "bot", op: "send", botId: "hermes", text: "panel task", withContext: false }, dashboard, f.ctx, actions);
		await completed.promise;
		const id = f.snapshots.at(-1)?.deliveries.at(-1)?.id;
		await handlePanelRequest({ id: "insert", action: "bot", op: "insert", deliveryId: id }, dashboard, f.ctx, actions);
		expect(payloads).toEqual(["brief:slash task", "panel task"]);
		expect(f.pasted).toEqual(["panel reply"]);
		expect(f.messages.map((row) => row.options)).toEqual([{ triggerTurn: false, deliverAs: "nextTurn" }, { triggerTurn: false, deliverAs: "nextTurn" }]);
		await command.handler("status", f.ctx as Parameters<Command["handler"]>[1]);
		expect(f.notices.some((notice) => notice.includes("hermes (Hermes Agent, hermes): ready"))).toBe(true);
		for (const raw of [
			{ id: "bad", action: "bot", op: "send", botId: "hermes", text: "" },
			{ id: "bad", action: "bot", op: "send", botId: "hermes", text: "x", withContext: "yes" },
			{ id: "bad", action: "bot", op: "insert", deliveryId: "missing" },
			{ id: "bad", action: "bot", op: "delete" },
		]) await expect(handlePanelRequest(raw, f.pi, f.ctx, actions)).rejects.toThrow();
		f.switchSession();
		await expect(actions.bot({ action: "bot", op: "insert", deliveryId: id ?? "" })).rejects.toThrow("Bots unavailable");
		await f.fire("session_start");
		await expect(actions.bot({ action: "bot", op: "insert", deliveryId: id ?? "" })).rejects.toThrow("Completed bot reply");
		expect((await f.tool({ bot: "missing", message: "task" })).isError).toBe(true);
		expect((await f.tool({ bot: "hermes", message: "task", wait: "yes" })).isError).toBe(true);
	} finally { await f.fire("session_shutdown"); }
});

test("configured bot delivery publishes the sanitized per-pane dashboard file", async () => {
	const root = mkdtempSync(join(tmpdir(), "omo-bots-contract-"));
	const saved = { home: process.env.HERDR_APP_HOME, pane: process.env.HERDR_PANE_ID, env: process.env.HERDR_ENV };
	const f = fixture(root);
	const completed = Promise.withResolvers<void>();
	process.env.HERDR_APP_HOME = root;
	process.env.HERDR_PANE_ID = "fixture/pane";
	process.env.HERDR_ENV = "1";
	try {
		writeFileSync(join(root, "omo-bots.json"), JSON.stringify({ version: 1, bots: [{ ...hermes, apiKey: "fixture-secret" }] }));
		registerBots(f.pi, new Hub(), {
			brief: async (_ctx, text) => text,
			deps: {
				now: () => 400,
				adapters: { status: async () => ({ state: "ready" }), send: async () => ({ text: "fixture-secret answer" }), poll: async () => ({ text: "" }) },
				completed: () => completed.resolve(),
			},
		});
		await f.fire("session_start");
		await f.tool({ bot: "hermes", message: "task" });
		await completed.promise;
		const text = readFileSync(join(root, "omo-mods", "dashboard", "bots", "fixture_pane.json"), "utf8");
		const snapshot = JSON.parse(text);
		expect(snapshot).toMatchObject({
			sessionId: "one", updatedAt: 400,
			bots: [{ id: "hermes", label: "Hermes Agent", adapter: "hermes", state: "ready" }],
			deliveries: [{ botId: "hermes", text: "task", withContext: true, state: "done", reply: "[redacted] answer", createdAt: 400, updatedAt: 400 }],
		});
		expect(text).not.toContain("apiKey");
		expect(text).not.toContain("fixture-secret");
	} finally {
		await f.fire("session_shutdown");
		for (const [key, value] of [["HERDR_APP_HOME", saved.home], ["HERDR_PANE_ID", saved.pane], ["HERDR_ENV", saved.env]] as const) {
			if (value === undefined) delete process.env[key]; else process.env[key] = value;
		}
		rmSync(root, { recursive: true, force: true });
	}
});
