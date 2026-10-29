import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentMessage, deliver, deliveryTarget, inboxDir, pendingMessages, postMessage, takeReceipt, writeReceipt } from "../src/modules/dashboard/agent-inbox.ts";
import { renderAgentPane } from "../src/modules/dashboard/render.ts";
import { agentChat } from "../src/modules/dashboard/watch.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-agent-chat-"));
	dirs.push(dir);
	return dir;
}

const strip = (text: string): string => text.replace(/\x1b\[[0-9;]*m/g, "");
const message: AgentMessage = { id: "m1", taskId: "st_1", text: "focus on the parser", at: 1 };

describe("agent inbox", () => {
	test("a posted message is pending until its receipt retires it, and the receipt is read once", () => {
		const dir = inboxDir(tempDir(), "t20");
		const id = postMessage(dir, "st_1", "hello", 5);
		expect(pendingMessages(dir).map((m) => [m.id, m.taskId, m.text])).toEqual([[id, "st_1", "hello"]]);
		writeReceipt(dir, { id, ok: true, via: "agent", at: 6 });
		expect(pendingMessages(dir)).toEqual([]);
		expect(takeReceipt(dir, id)).toEqual({ id, ok: true, via: "agent", at: 6 });
		expect(takeReceipt(dir, id)).toBeUndefined();
	});

	test("reads a subagent's run from its task record", () => {
		const tasks = join(tempDir(), "tasks");
		mkdirSync(tasks, { recursive: true });
		writeFileSync(join(tasks, "st_1.json"), JSON.stringify({ task_id: "st_1", name: "parser", status: "running", run_start_epoch: 3 }));
		expect(deliveryTarget([join(tasks, "missing"), tasks], "st_1")).toEqual({ name: "parser", live: true, runEpoch: 3 });
		expect(deliveryTarget([tasks], "st_2")).toBeUndefined();
		expect(deliveryTarget([tasks], "../st_1")).toBeUndefined();
	});
});

describe("delivering a message", () => {
	test("goes straight to a running subagent's run", async () => {
		const sent: unknown[] = [];
		const relayed: string[] = [];
		const receipt = await deliver(message, {
			sender: { send: async (ref, text, ctx) => void sent.push({ ref, text, ctx }) },
			ownerSessionId: "s1",
			task: () => ({ name: "parser", live: true, runEpoch: 3 }),
			viaSession: async (text) => void relayed.push(text),
			now: () => 9,
		});
		expect(sent).toEqual([{ ref: { kind: "agent", id: "st_1", run_epoch: 3 }, text: "focus on the parser", ctx: { ownerSessionId: "s1" } }]);
		expect(relayed).toEqual([]);
		expect(receipt).toEqual({ id: "m1", ok: true, via: "agent", at: 9 });
	});

	test("asks OmO to pass it on with task_send when the subagent has finished", async () => {
		const relayed: string[] = [];
		const receipt = await deliver(message, { ownerSessionId: "s1", task: () => ({ name: "parser", live: false, runEpoch: 3 }), viaSession: async (text) => void relayed.push(text) });
		expect(receipt.via).toBe("session");
		expect(relayed[0]).toContain("task_send");
		expect(relayed[0]).toContain("(st_1)");
		expect(relayed[0]?.endsWith("focus on the parser")).toBe(true);
	});

	test("falls back to OmO when the run it knew has ended, and reports any other failure", async () => {
		const relayed: string[] = [];
		const failing = (code: string) => ({ send: async () => Promise.reject(Object.assign(new Error(`${code}: refused`), { code })) });
		const stale = await deliver(message, { sender: failing("eval_handle_stale"), ownerSessionId: "s1", task: () => ({ name: "parser", live: true, runEpoch: 3 }), viaSession: async (text) => void relayed.push(text) });
		expect(stale.via).toBe("session");
		const forbidden = await deliver(message, { sender: failing("eval_handle_forbidden"), ownerSessionId: "s1", task: () => ({ name: "parser", live: true, runEpoch: 3 }), viaSession: async (text) => void relayed.push(text) });
		expect(forbidden.ok).toBe(false);
		expect(forbidden.error).toContain("eval_handle_forbidden");
		expect(relayed).toHaveLength(1);
		const unknown = await deliver(message, { ownerSessionId: "s1", task: () => undefined, viaSession: async () => undefined });
		expect(unknown.ok).toBe(false);
	});
});

describe("the subagent tab's input", () => {
	test("types, edits and sends like OmO's input, then shows the receipt", () => {
		const dataDir = tempDir();
		let now = 100;
		const chat = agentChat({ dataDir, ownerPane: "t20" }, () => now);
		for (const key of ["h", "i", "x", "\x7f", " ", "\x1b[200~line one\r\nline two\x1b[201~"]) chat.key(key, "st_1");
		expect(chat.composer(now).draft).toBe("hi line one\nline two");
		expect(chat.key("\r", "st_1")).toBe("sent");
		const dir = inboxDir(dataDir, "t20");
		const [posted] = pendingMessages(dir);
		expect(posted?.text).toBe("hi line one\nline two");
		expect(chat.composer(now)).toEqual({ draft: "", note: "sending…" });
		writeReceipt(dir, { id: posted?.id ?? "", ok: true, via: "agent", at: now });
		expect(chat.composer(now).note).toBe("sent to the agent");
		now += 9_000;
		expect(chat.composer(now).note).toBeUndefined();
		expect(readdirSync(dir)).toEqual([]);
	});

	test("enter on an empty input sends nothing; ctrl+c clears a draft, then closes", () => {
		const dataDir = tempDir();
		const chat = agentChat({ dataDir, ownerPane: "t20" });
		expect(chat.key("\r", "st_1")).toBeUndefined();
		expect(pendingMessages(inboxDir(dataDir, "t20"))).toEqual([]);
		chat.key("draft", "st_1");
		expect(chat.key("\u0003", "st_1")).toBeUndefined();
		expect(chat.composer(0).draft).toBe("");
		expect(chat.key("\u0003", "st_1")).toBe("close");
	});

	test("the pane keeps the input line and controls under the feed", () => {
		const { lines } = renderAgentPane({ task: { id: "st_1", name: "parser", summary: "Fix the parser", state: "running", updatedAt: 0, depth: 1, sessions: [] }, now: 0, scroll: 0, composer: { draft: "on it?" } }, 80, 12);
		expect(lines).toHaveLength(12);
		expect(strip(lines.at(-2) ?? "")).toContain("› on it?");
		expect(strip(lines.at(-1) ?? "")).toContain("enter send");
		expect(strip(lines.at(-1) ?? "").startsWith("  ← OmO")).toBe(true);
	});
});
