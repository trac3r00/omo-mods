import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import companionModule from "../src/modules/companion/index.ts";
import notifyModule from "../src/modules/notify/index.ts";
import { companionStatePath, readCompanion } from "../src/modules/companion/store.ts";
import { emitAlert } from "../src/shared/alerts.ts";

type EventHandler = (event: unknown, ctx: unknown) => Promise<unknown>;
type CommandHandler = (args: string, ctx: unknown) => Promise<unknown>;

const dirs: string[] = [];
const shutdowns: Array<() => Promise<unknown>> = [];

afterEach(async () => {
	for (const shutdown of shutdowns.splice(0)) await shutdown();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(sessionId = "session-1") {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-mods-companion-"));
	dirs.push(agentDir);
	const events = new Map<string, EventHandler>();
	let command: CommandHandler | undefined;
	let leafId = "leaf-1";
	const notices: Array<{ text: string; level: string }> = [];
	const ctx = {
		agentDir, cwd: agentDir, mode: "tui", hasUI: true,
		sessionManager: { getSessionId: () => sessionId, getSessionFile: () => join(agentDir, "session.jsonl"), getLeafId: () => leafId },
		ui: { notify: (text: string, level: string) => notices.push({ text, level }) },
	};
	const pi = {
		on: (name: string, handler: EventHandler) => events.set(name, handler),
		registerCommand: (name: string, options: { handler: CommandHandler }) => {
			expect(name).toBe("companion");
			command = options.handler;
		},
		sendUserMessage: () => { throw new Error("companion must not send input"); },
	};
	companionModule(pi as never, new Hub(0));
	const start = events.get("session_start");
	const stop = events.get("session_shutdown");
	const handler = command;
	if (!handler || !start || !stop) throw new Error("companion did not register its handlers");
	shutdowns.push(() => stop({}, ctx));
	return {
		agentDir, notices, ctx, state: () => readCompanion(companionStatePath(agentDir, sessionId)),
		path: companionStatePath(agentDir, sessionId),
		start: () => start({}, ctx),
		stop: () => stop({}, ctx),
		leaf: (id: string) => { leafId = id; },
		event: (name: string, event: unknown) => {
			const callback = events.get(name);
			if (!callback) throw new Error(`${name} not registered`);
			return callback(event, ctx);
		},
		run: (args: string) => handler(args, ctx),
	};
}

test("stays opt-in when an actionable alert arrives", async () => {
	// Given
	const app = fixture();
	await app.start();
	// When
	emitAlert({ kind: "cap", title: "API cap", body: "Daily API budget reached", sessionId: "session-1" });
	// Then
	expect(app.state().suggestions).toHaveLength(0);
	expect(existsSync(app.path)).toBe(false);
	expect(app.notices).toHaveLength(0);
});

test("retains source evidence and one actionable suggestion per alert and session", async () => {
	// Given
	const app = fixture();
	await app.start();
	await app.run("on");
	app.notices.length = 0;
	// When
	emitAlert({ kind: "cap", title: "API cap", body: "Daily API budget reached", sessionId: "session-1", link: "https://example.test/session" });
	emitAlert({ kind: "cap", title: "API cap", body: "Daily API budget reached", sessionId: "session-1" });
	emitAlert({ kind: "idle", title: "Idle", body: "Ready" });
	emitAlert({ kind: "cap", title: "Other session", body: "Different budget", sessionId: "session-2" });
	// Then
	expect(app.state().suggestions).toHaveLength(1);
	expect(app.state().suggestions[0]).toMatchObject({
		sessionId: "session-1", command: "/usage",
		evidence: { kind: "cap", title: "API cap", body: "Daily API budget reached", link: "https://example.test/session" },
	});
	expect(app.notices).toHaveLength(1);
	await app.run("list");
	expect(app.notices.at(-1)?.text).toContain("Daily API budget reached");
});

test("keeps dismissed events deduplicated after session restart", async () => {
	// Given
	const app = fixture();
	await app.start();
	await app.run("on");
	emitAlert({ kind: "blocked", title: "Question", body: "Waiting on choice", sessionId: "session-1" });
	await app.run("dismiss 1");
	await app.stop();
	await app.start();
	// When
	emitAlert({ kind: "blocked", title: "Question", body: "Waiting on choice", sessionId: "session-1" });
	// Then
	expect(app.state().enabled).toBe(true);
	expect(app.state().suggestions).toHaveLength(0);
	expect(app.state().seen).toHaveLength(1);
});

test("snoozes notifications but still collects evidence without running backlog work", async () => {
	// Given
	const app = fixture();
	await app.start();
	await app.run("on");
	await app.run("snooze 30");
	app.notices.length = 0;
	// When
	emitAlert({ kind: "backlog", title: "Backlog started", body: "Review branch feature-x", sessionId: "session-1" });
	emitAlert({ kind: "paused", title: "OmO paused", body: "Provider error", sessionId: "session-1" });
	// Then
	expect(app.notices).toHaveLength(0);
	expect(app.state().suggestions.map((item) => item.command)).toEqual(["/parallel list", undefined]);
	await app.run("snooze off");
	emitAlert({ kind: "stall", title: "Tool stalled", body: "No output", sessionId: "session-1" });
	expect(app.notices.at(-1)?.text).toContain("/activity");
});

test("rejects malformed controls without mutating state and allows dismissal and off", async () => {
	// Given
	const app = fixture();
	await app.start();
	await app.run("on");
	emitAlert({ kind: "stall", title: "Tool stalled", body: "No output", sessionId: "session-1" });
	// When
	await app.run("dismiss 0");
	await app.run("snooze -2");
	await app.run("off extra");
	// Then
	expect(app.notices.slice(-3).map((notice) => notice.level)).toEqual(["error", "error", "error"]);
	expect(app.state().enabled).toBe(true);
	expect(app.state().suggestions).toHaveLength(1);
	await app.run("dismiss all");
	await app.run("off");
	emitAlert({ kind: "cap", title: "API cap", body: "New cap", sessionId: "session-1" });
	expect(app.state().suggestions).toHaveLength(0);
	expect(app.state().enabled).toBe(false);
});

test("bounds retained suggestions and dedupe keys under many unique events", async () => {
	// Given
	const app = fixture();
	await app.start();
	await app.run("on");
	// When
	for (let i = 0; i < 70; i++) emitAlert({ kind: "blocked", title: "Question", body: `Decision ${i}`, sessionId: "session-1" });
	emitAlert({ kind: "blocked", title: "Question", body: "Decision 69", sessionId: "session-1" });
	// Then
	expect(app.state().suggestions).toHaveLength(20);
	expect(app.state().seen).toHaveLength(64);
	expect(app.state().suggestions[0]?.evidence.body).toBe("Decision 50");
});

test("offers one review after a tool-backed run settles without claiming task success", async () => {
	// Given
	const app = fixture();
	await app.start();
	await app.run("on");
	// When
	await app.event("agent_end", { type: "agent_end", messages: [{ role: "toolResult", toolCallId: "call-1" }] });
	await app.event("agent_settled", { type: "agent_settled" });
	// Then
	expect(app.state().suggestions).toHaveLength(1);
	expect(app.state().suggestions[0]).toMatchObject({
		sessionId: "session-1", evidence: { kind: "done", sessionId: "session-1", sessionFile: join(app.agentDir, "session.jsonl") },
	});
	expect(app.state().suggestions[0]?.evidence.body).toContain("leaf-1");
	expect(app.notices.at(-1)?.level).toBe("info");
});

test("native settlement and notification advice share one source entry", async () => {
	// Given
	const app = fixture();
	await app.start();
	await app.run("on");
	await app.event("agent_end", { type: "agent_end", messages: [{ role: "toolResult" }] });
	// When
	emitAlert({ kind: "done", title: "Notification completion", body: "A completed turn", sessionId: "session-1", entryId: "leaf-1" });
	await app.event("agent_settled", { type: "agent_settled" });
	// Then
	expect(app.state().suggestions).toHaveLength(1);
	expect(app.state().suggestions[0]?.evidence.entryId).toBe("leaf-1");
});

test("native blocked notifications reach only their source companion and unsubscribe on shutdown", async () => {
	// Given
	const app = fixture();
	await app.start();
	await app.run("on");
	const events = new Map<string, EventHandler>();
	let blocked: ((data: unknown) => void) | undefined;
	const pi = {
		on: (name: string, handler: EventHandler) => events.set(name, handler),
		registerCommand: () => {},
		events: {
			on: (_name: string, handler: (data: unknown) => void) => {
				blocked = handler;
				return () => { blocked = undefined; };
			},
		},
	};
	notifyModule(pi as never, new Hub(0));
	const start = events.get("session_start");
	const stop = events.get("session_shutdown");
	if (!start || !stop) throw new Error("notification lifecycle is not registered");
	shutdowns.push(() => stop({}, app.ctx));
	await start({}, app.ctx);
	// When
	blocked?.({ active: true, label: "Choose a branch" });
	// Then
	expect(app.state().suggestions).toHaveLength(1);
	expect(app.state().suggestions[0]?.evidence).toMatchObject({ kind: "blocked", sessionId: "session-1", entryId: "leaf-1" });
	await stop({}, app.ctx);
	expect(blocked).toBeUndefined();
	await app.event("session_shutdown", {});
	app.ctx.sessionManager.getSessionId = () => "session-2";
	await app.event("session_start", { reason: "new" });
	await app.run("on");
	await start({ reason: "new" }, app.ctx);
	blocked?.({ active: true, label: "Choose a branch" });
	const next = readCompanion(companionStatePath(app.agentDir, "session-2"));
	expect(next.suggestions).toHaveLength(1);
	expect(next.suggestions[0]?.evidence.sessionId).toBe("session-2");
});

test("deduplicates settled review after dismissal and ignores later runs while off", async () => {
	// Given
	const app = fixture();
	await app.start();
	await app.run("on");
	await app.event("agent_end", { type: "agent_end", messages: [{ role: "toolResult" }] });
	await app.event("agent_settled", { type: "agent_settled" });
	await app.run("dismiss 1");
	// When
	await app.event("agent_end", { type: "agent_end", messages: [{ role: "toolResult" }] });
	await app.event("agent_settled", { type: "agent_settled" });
	await app.run("off");
	app.leaf("leaf-2");
	await app.event("agent_end", { type: "agent_end", messages: [{ role: "toolResult" }] });
	await app.event("agent_settled", { type: "agent_settled" });
	// Then
	expect(app.state().suggestions).toHaveLength(0);
	expect(app.state().seen).toHaveLength(1);
	expect(app.state().enabled).toBe(false);
});

test("does not review idle, aborted runs, or sessionless global done alerts", async () => {
	// Given
	const app = fixture();
	await app.start();
	await app.run("on");
	// When
	emitAlert({ kind: "done", title: "Finished", body: "Unattributed turn" });
	emitAlert({ kind: "cap", title: "Cap", body: "Unattributed cap" });
	await app.event("agent_end", { type: "agent_end", messages: [{ role: "assistant" }] });
	await app.event("agent_settled", { type: "agent_settled" });
	await app.event("agent_end", { type: "agent_end", messages: [{ role: "toolResult" }], aborted: true });
	await app.event("agent_settled", { type: "agent_settled" });
	// Then
	expect(app.state().suggestions).toHaveLength(0);
});

test("attributes a sourced done alert only to its originating session", async () => {
	// Given
	const first = fixture("session-1");
	const other = fixture("session-2");
	await first.start();
	await other.start();
	await first.run("on");
	await other.run("on");
	// When
	emitAlert({
		kind: "done", title: "Turn settled", body: "Run abc completed",
		sessionId: "session-2", sessionFile: join(other.agentDir, "session.jsonl"),
	});
	// Then
	expect(first.state().suggestions).toHaveLength(0);
	expect(other.state().suggestions).toHaveLength(1);
	expect(other.state().suggestions[0]?.evidence).toMatchObject({
		kind: "done", sessionId: "session-2", sessionFile: join(other.agentDir, "session.jsonl"),
	});
});
