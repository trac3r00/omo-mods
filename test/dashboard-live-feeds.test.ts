import { afterEach, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentFeeds, type AgentFeed } from "../src/modules/dashboard/feeds.ts";
import { applyEntry, emptyView, SessionLogFollower } from "../src/modules/dashboard/log.ts";
import type { SubagentView } from "../src/modules/dashboard/render.ts";
import { DashboardNotifications } from "../src/modules/dashboard/notifications.ts";
import { readDashboardConfig, writeDashboardConfig } from "../src/modules/dashboard/config.ts";
import { openAgentMonitor } from "../src/modules/dashboard/monitor-tab.ts";
import { JobBook } from "../src/modules/dashboard/jobs.ts";
import { rosterDags } from "../src/modules/dashboard/dags.ts";
import { mkdirSync } from "node:fs";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function box(): string {
	const root = mkdtempSync(join(tmpdir(), "dashboard-live-feeds-"));
	roots.push(root);
	return root;
}
const task = (id: string, state: SubagentView["state"] = "running", updatedAt = 100): SubagentView =>
	({ id, name: id, summary: "", state, depth: 1, sessions: ["owner"], updatedAt, startedAt: 50 });

test("feed files retain thinking, multiline tool results, usage, timestamps and todo progress", () => {
	const root = box();
	const file = join(root, "session.jsonl");
	const rows = [
		{ type: "session", id: "child" },
		{ type: "message", timestamp: 100, message: { role: "assistant", usage: { input: 2, output: 3, cacheRead: 4, cost: { total: 0.2 } },
			content: [{ type: "thinking", thinking: "consider" }, { type: "toolCall", id: "call", name: "bash", arguments: { command: "x".repeat(2000) } }] } },
		{ type: "custom", customType: "senpi.todo-state", data: { phases: [{ name: "Build", tasks: [{ content: "a", status: "completed" }, { content: "b", status: "pending" }] }] } },
	];
	writeFileSync(file, rows.map((row) => JSON.stringify(row) + "\n").join(""));
	const follower = new SessionLogFollower(file, 17);
	follower.refresh();
	appendFileSync(file, JSON.stringify({ type: "message", timestamp: 150, message: { role: "toolResult", toolName: "bash", toolCallId: "call", content: [{ type: "text", text: "line one\n" + "r".repeat(4000) }] } }) + "\n");
	const publisher = new AgentFeeds();
	const view = follower.refresh();
	const published = publisher.publish(root, [{ ...task("unsafe/id"), sessionFile: file, view }], 200);
	expect(published[0]?.feed).toBe("unsafe_id.json");
	const doc: AgentFeed = JSON.parse(readFileSync(join(root, "dashboard/feeds/unsafe_id.json"), "utf8"));
	expect(doc).toMatchObject({ taskId: "unsafe/id", sessionId: "child", sessionFile: file, updatedAt: 200, progress: 0.5,
		usage: { input: 2, output: 3, cacheRead: 4, cost: 0.2, contextTokens: 6 } });
	expect(doc.events[0]).toMatchObject({ kind: "thinking", text: "consider", at: 100 });
	expect(doc.events[1]).toMatchObject({ id: "call", kind: "tool", tool: "bash", at: 100, status: "ok", durationMs: 50 });
	expect(doc.events[1]?.args?.length).toBe(1500);
	expect(doc.events[1]?.result?.length).toBe(3000);
	expect(doc.events[1]?.result).toStartWith("line one\n");
});

test("feeds cap bytes and events, retain ten finished tasks and prune only their own files", () => {
	const root = box();
	const view = emptyView();
	for (let i = 0; i < 300; i++) applyEntry(view, { type: "message", timestamp: i, message: { role: "assistant", content: [{ type: "text", text: "x".repeat(3000) }] } });
	const publisher = new AgentFeeds();
	publisher.publish(root, [{ ...task("live"), view }, ...Array.from({ length: 12 }, (_, i) => task(`done-${i}`, "done", i))], 100);
	const path = join(root, "dashboard/feeds/live.json");
	const bytes = readFileSync(path);
	expect(bytes.byteLength).toBeLessThanOrEqual(300_000);
	expect(JSON.parse(bytes.toString()).events.length).toBeLessThanOrEqual(250);
	expect(readdirSync(join(root, "dashboard/feeds")).sort()).toEqual(["done-10.json", "done-11.json", "done-2.json", "done-3.json", "done-4.json", "done-5.json", "done-6.json", "done-7.json", "done-8.json", "done-9.json", "live.json"]);
	writeFileSync(join(root, "dashboard/feeds/foreign.json"), "{}");
	new AgentFeeds().publish(root, [task("live", "done")], 200);
	expect(readdirSync(join(root, "dashboard/feeds")).sort()).toEqual(["foreign.json", "live.json"]);
});

test("monitor and DAG progress derive only from observed deadlines and terminal nodes", () => {
	const book = new JobBook(() => 150);
	book.apply("terminal_monitor_state", { monitors: [{ id: "m", startedAtMs: 100, deadlineMs: 200 }] });
	book.apply("wake_source_state", { source: "senpi-codemode", items: [{ id: "e" }, { id: "reported", progress: 0.4 }] });
	expect(book.jobs().map((job) => [job.id, job.progress])).toEqual([["m", 0.5], ["e", undefined], ["reported", 0.4]]);
	const root = box();
	mkdirSync(join(root, "dag/runs"), { recursive: true });
	writeFileSync(join(root, "dag/runs/run.json"), JSON.stringify({ schemaVersion: 1, runId: "r", parentSessionId: "s", status: "running",
		nodes: [{ id: "a", state: "succeeded" }, { id: "b", state: "pending" }] }));
	expect(rosterDags([join(root, "tasks")], "s", 150)[0]?.progress).toBe(0.5);
});

test("notifications are durable, honor opt out and notify runner failures again only after recovery", () => {
	const root = box();
	expect(readDashboardConfig(root).notify).toBe(true);
	expect(writeDashboardConfig(root, { notify: false }).notify).toBe(false);
	const notices = new DashboardNotifications(root, "pane", "session");
	const runner = { id: "r:s", host: "r", name: "Work", state: "failed", failed: true, error: "exit 2", live: false, updatedAt: 100 };
	const snapshot = { subagents: [{ id: "a", name: "Agent", state: "done" as const, depth: 1 }], runners: [runner],
		dags: [{ id: "d", state: "failed", progress: 0, nodes: [] }],
		jobs: [{ id: "m", kind: "monitor" as const, description: "Watch", startedAt: 1, endedAt: 2, ended: "timeout" }] };
	expect(notices.collect(snapshot, true).map((notice) => notice.title)).toEqual(["Subagent finished", "DAG failed", "Monitor ended", "Runner failure"]);
	const restarted = new DashboardNotifications(root, "pane", "session");
	expect(restarted.collect(snapshot, true)).toEqual([]);
	restarted.collect({ runners: [] }, true);
	expect(restarted.collect({ runners: [runner] }, true)).toHaveLength(1);
	expect(restarted.collect({ subagents: [{ id: "muted", name: "Muted", state: "failed", depth: 1 }] }, false)).toEqual([]);
	expect(restarted.collect({ subagents: [{ id: "muted", name: "Muted", state: "failed", depth: 1 }] }, true)).toEqual([]);
});

test("agent open creates the native monitor in the owner space and focuses the same tab on repeat", async () => {
	const root = box();
	const tabs: Array<Record<string, unknown>> = [{ id: "owner-tab", terminals: [{ terminal: "t1", pane: "p1" }] }];
	let created = 0;
	let selected = "";
	let props: unknown;
	const exec = async (_program: string, args: readonly string[]): Promise<string> => {
		if (args[0] === "ls") return JSON.stringify({ spaces: [{ id: "space", tabs }] });
		const params = JSON.parse(args[2] ?? "{}");
		if (args[1] === "tab.new") {
			expect(params.space).toBe("space");
			props = params;
			created++;
			tabs.push({ id: "monitor", mod: params.mod, props: params.props });
			return JSON.stringify({ tab: "monitor" });
		}
		if (args[1] === "tab.select") { selected = params.id; return "{}"; }
		throw new Error("Unexpected app operation");
	};
	const deps = { dataDir: root, owner: "t1", exec, fallback: async () => { throw new Error("Should use native monitor"); } };
	await openAgentMonitor(task("a"), deps);
	await openAgentMonitor(task("a"), deps);
	expect(created).toBe(1);
	expect(selected).toBe("monitor");
	expect(props).toEqual({ name: "a", space: "space", mod: "omo-agent-view", props: { taskId: "a", owner: "t1", machine: null } });
	let fallback = false;
	await openAgentMonitor(task("a"), { ...deps, exec: async () => { throw new Error("Unavailable"); }, fallback: async () => { fallback = true; } });
	expect(fallback).toBe(true);
});
