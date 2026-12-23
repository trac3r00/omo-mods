import { expect, spyOn, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { useTempDir } from "./tmp.ts";
import { collectTasks, sessionTasks, taskFromRecord } from "../src/modules/activity/collect.ts";
import { liveFromLog } from "../src/modules/activity/detail.ts";
import { JobBook, jobFailed, jobKey, opensOwnTab } from "../src/modules/dashboard/jobs.ts";
import { applyEntry, emptyView, hitRate, SessionLogFollower, todoProgress, todosFromPayload } from "../src/modules/dashboard/log.ts";
import dashboardModule from "../src/modules/dashboard/index.ts";
import { agentPaneCommand, HEARTBEAT_MS, readDashboardConfig, readOwner, readSlots, writeDashboardConfig } from "../src/modules/dashboard/config.ts";
import { syncAgentPanes } from "../src/modules/dashboard/agents.ts";
import { isSessionPaneView } from "../src/modules/dashboard/teardown.ts";
import { readHud } from "../src/modules/dashboard/hud.ts";
import { sessionIdentityPath } from "../src/modules/usage/store.ts";
import { readJobs } from "../src/modules/dashboard/jobs.ts";
import { Hub } from "../src/hub/hub.ts";
import { Herdr } from "../src/shared/herdr.ts";
import { Screen } from "../src/shared/screen.ts";
import { renderAgentPane } from "../src/modules/dashboard/render.ts";

const NOW = Date.parse("2026-10-01T04:00:00Z");
const box = useTempDir("ui-dashboard-");
const line = (value: unknown) => `${JSON.stringify(value)}\n`;

test("agent scroll counts six rows per reply and marks only actual overflow", () => {
	const view = emptyView();
	const task = { id: "w", name: "worker", summary: "work", state: "running" as const, updatedAt: NOW, depth: 1, sessions: [], view };
	const pane = (scroll: number) => renderAgentPane({ task, now: NOW, scroll }, 20, 10);
	const reply = "a\nb\nc\nd\ne\n1234567890123456";
	view.feed.push({ kind: "text", text: `${reply}\n  \n` });
	expect(pane(0).lines[8]).toBe("  1234567890123456  ");
	view.feed[0] = { kind: "text", text: `${reply}\n\nlast` };
	view.feed.push({ kind: "text", text: "next" });
	expect(pane(0).maxScroll).toBe(1);
	expect(pane(0).lines[8]?.trim()).toBe("next");
	expect(pane(99).lines[8]).toBe("  123456789012345…  ");
	view.feed[0] = { kind: "text", text: `a\nb\nc\nd\ne\n${"x".repeat(1000)}` };
	expect(pane(1).lines[8]).toBe(`  ${"x".repeat(15)}…  `);
});
const message = (value: unknown) => ({ type: "message", message: value });
const strip = (lines: readonly string[]) => lines.join("\n").replace(/\x1b\[[0-9;]*m/g, "");

test("log following preserves UTF-8, waits for complete records, and resets after truncation", () => {
	const path = join(box(), "session.jsonl");
	const first = line(message({ role: "assistant", model: "fixture", usage: { input: 100, cacheRead: 900, output: 20, cost: { total: 0.1 } }, content: [
		{ type: "text", text: "한글" }, { type: "toolCall", id: "call", name: "read", arguments: { path: "source.ts" } },
	] }));
	writeFileSync(path, first);
	const follower = new SessionLogFollower(path, 1);
	expect(follower.refresh()).toMatchObject({ tool: "read", usage: { turns: 1, contextTokens: 1000, output: 20 }, lastText: "한글" });
	expect(hitRate(follower.refresh().usage)).toBe(0.9);
	const result = line(message({ role: "toolResult", toolCallId: "call", toolName: "read", isError: true, content: [{ type: "text", text: "fixture-error" }] }));
	appendFileSync(path, result.slice(0, -1));
	expect(follower.refresh().tool).toBe("read");
	appendFileSync(path, "\n{invalid}\n");
	expect(follower.refresh().feed.at(-1)).toMatchObject({ id: "call", status: "error", result: "fixture-error" });
	expect(follower.refresh().tool).toBeUndefined();
	expect(follower.refresh().usage.turns).toBe(1);
	writeFileSync(path, line(message({ role: "user", content: "reset" })));
	expect(follower.refresh()).toMatchObject({ prompts: 1, feed: [], usage: { turns: 0 } });
});

test("todo payloads retain cancelled work but reject malformed v2 states", () => {
	const phases = todosFromPayload({ schema: "v2", phases: [{ name: "Build", tasks: [
		{ content: "a", status: "cancelled" }, { content: "b", status: "in_progress" },
	] }] });
	if (!phases) throw new Error("Valid todo payload was rejected");
	expect(todoProgress(phases)).toEqual({ done: 1, total: 2, current: "b" });
	expect(todosFromPayload({ todos: [{ content: "legacy", status: "blocked" }] })?.[0]?.tasks[0]?.status).toBe("pending");
	expect(todosFromPayload({ phases: [{ name: "bad", tasks: [{ content: "x", status: "blocked" }] }] })).toBeUndefined();
	const view = emptyView();
	applyEntry(view, { type: "custom", customType: "senpi.todo-state", data: { phases } });
	expect(view.todos).toEqual(phases);
});

test.each([
	["running", "running"], ["starting", "running"], ["pending", "queued"],
	["succeeded", "done"], ["cancelled", "cancelled"], ["lost", "stale"], ["failed", "failed"],
] as const)("task status %s maps to %s with owner and model identity intact", (status, state) => {
	const task = taskFromRecord({ task_id: "st_1", status, updated_at: new Date(NOW).toISOString(), parent_session_id: "main", root_session_id: "main",
		host_pid: 42, child_session_id: "child", resolved_model: { provider: "p", model_id: "m" }, run_stats: { cost_usd: 0.25, tool_calls: 3 } }, 0, NOW);
	expect(task).toMatchObject({ id: "st_1", state, sessions: ["main", "main"], hostPid: 42, childSessionId: "child", modelKey: "p/m", stats: { costUsd: 0.25, toolCalls: 3 } });
});

test("workflow metadata adds unspawned nodes once and excludes foreign sessions", () => {
	const dir = box();
	const tasks = join(dir, "tasks");
	const runs = join(dir, "dag", "runs");
	mkdirSync(tasks);
	mkdirSync(runs, { recursive: true });
	writeFileSync(join(tasks, "live.json"), JSON.stringify({ task_id: "st_live", status: "running", parent_session_id: "main", updated_at: new Date(NOW).toISOString(), owner: { kind: "dag", runId: "dag_one", nodeId: "live" } }));
	const run = { schemaVersion: 1, runId: "dag_one", name: "fixture", status: "running", parentSessionId: "main", rootSessionId: "main", createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString(),
		nodes: [{ id: "live", state: "running", taskId: "st_live" }, { id: "failed", state: "failed", error: { code: "plan_unresolved" } }, { id: "waiting", state: "pending" }] };
	writeFileSync(join(runs, "one.json"), JSON.stringify(run));
	writeFileSync(join(runs, "foreign.json"), JSON.stringify({ ...run, runId: "foreign", parentSessionId: "other", rootSessionId: "other" }));
	const owned = sessionTasks(collectTasks(NOW, [tasks]), "main", [tasks]);
	expect(owned.map(task => [task.dagNodeId, task.state]).sort()).toEqual([["failed", "failed"], ["live", "running"], ["waiting", "queued"]]);
	rmSync(tasks, { recursive: true });
	expect(collectTasks(NOW, [tasks]).some(task => task.dagNodeId === "failed")).toBe(true);
});

test("live child parsing uses latest context and clears tools only on their results", () => {
	const entries = [
		message({ role: "assistant", usage: { input: 2000, cacheRead: 48000 }, content: [{ type: "toolCall", name: "bash" }] }),
	];
	expect(liveFromLog(entries.map(line).join("") + "{partial", 200_000)).toEqual({ tool: "bash", contextTokens: 50_000, contextPercent: 25 });
	expect(liveFromLog([...entries, message({ role: "toolResult" })].map(line).join(""))).toEqual({ contextTokens: 50_000 });
});

test("the activity tail keeps the surviving parallel call until its own result", () => {
	const start = message({ role: "assistant", usage: { input: 100 }, content: [
		{ type: "toolCall", id: "a", name: "read" }, { type: "toolCall", id: "b", name: "bash" },
	] });
	const ended = (toolCallId: string) => message({ role: "toolResult", toolCallId, details: { exitCode: 9 } });
	const rows = [start, ended("b"), ended("b"), ended("unrelated")];
	for (const count of [2, 3, 4]) {
		expect(liveFromLog(rows.slice(0, count).map(line).join(""), 200)).toEqual({ tool: "read", contextTokens: 100, contextPercent: 50 });
	}
	expect(liveFromLog([...rows, ended("a")].map(line).join("")).tool).toBeUndefined();
	expect(liveFromLog([start, ended("a")].map(line).join("")).tool).toBe("bash");
	expect(liveFromLog([start, message({ role: "assistant", content: [] }), ended("a")].map(line).join("")).tool).toBeUndefined();
});

test("job snapshots end missing jobs, preserve failure outcomes, and reset session scope", () => {
	const book = new JobBook(() => NOW);
	book.setScope("main", "goal1");
	book.apply("wake_source_state", { source: "terminal-background-sessions", items: [{ id: "b1", description: "build" }] });
	book.apply("terminal_monitor_state", { monitors: [{ id: "m1", paused: true, fireCount: 2 }] });
	expect(book.jobs().map(jobKey)).toEqual(["job:background:b1", "job:monitor:m1"]);
	expect(opensOwnTab(book.jobs()[0] ?? { id: "", kind: "eval", description: "", startedAt: 0 })).toBe(true);
	book.apply("terminal_monitor_ended", { id: "m1", reason: "exit", exitCode: 2 });
	expect(book.jobs().filter(jobFailed).map(job => job.id)).toEqual(["m1"]);
	book.apply("wake_source_state", { source: "terminal-background-sessions", activeCount: 0 });
	expect(book.jobs().every(job => job.endedAt === NOW)).toBe(true);
	book.setScope("main", "goal2");
	expect(book.jobs()).toEqual([]);
	book.apply("wake_source_state", { source: "senpi-codemode", items: [{ id: "eval1" }] });
	book.setScope("other");
	expect(book.jobs()).toEqual([]);
});

test("screen clipping prevents terminal wrap", () => {
	const chunks: string[] = [];
	const screen = new Screen({ write: text => { chunks.push(text); }, columns: 12, rows: 3 });
	screen.enter();
	try {
		expect(screen.draw(["한글한글한글한글", "a".repeat(40), "third", "hidden"])).toBe(true);
		expect(screen.draw(["한글한글한글한글", "a".repeat(40), "third", "hidden"])).toBe(false);
		expect(strip(chunks).split("\n").every(line => Bun.stringWidth(line.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")) <= 11)).toBe(true);
		screen.invalidate();
		expect(screen.draw(["next"])).toBe(true);
	} finally { screen.leave(); }
	expect(chunks.filter(chunk => chunk === "\x1b[?25h\x1b[?1049l")).toHaveLength(1);
});

// Legacy keys remain harmless, but cannot re-enable removed pane behavior.
test("dashboard config ignores retired pane options and keeps tab settings", () => {
	const dataDir = box();
	mkdirSync(join(dataDir, "dashboard"));
	writeFileSync(join(dataDir, "dashboard", "config.json"), JSON.stringify({ todoPane: true, actionsPane: true, stripHeight: 20, columnWidth: 80, bottomRow: "three", hud: "pane", quotaMode: "left", subagentPane: false, maxAgentPanes: 99, mouse: true }));
	expect(readDashboardConfig(dataDir)).toEqual({ subagentPane: false, maxAgentPanes: 8, mouse: true, notify: true, links: true });
	expect(writeDashboardConfig(dataDir, { maxAgentPanes: 2 })).toEqual({ subagentPane: false, maxAgentPanes: 2, mouse: true, notify: true, links: true });
});

test("subagents open one background tab without navigator splits and close when done", async () => {
	const dataDir = box();
	const commands: string[][] = [];
	const herdr = new Herdr(async args => {
		commands.push(args);
		if (args[0] === "tab" && args[1] === "create") return JSON.stringify({ result: { tab: { tab_id: "tab" }, root_pane: { pane_id: "agent" } } });
		if (args[0] === "pane" && args[1] === "get") return JSON.stringify({ result: { pane: { pane_id: args[2], workspace_id: "workspace" } } });
		if (args[1] === "process-info") return JSON.stringify({ result: { process_info: { foreground_processes: [{ argv: agentPaneCommand("owner") }] } } });
		if ((args[0] === "pane" && args[1] === "run") || (args[0] === "tab" && args[1] === "close")) return "{}";
		throw new Error("Unexpected Herdr command: " + args.join(" "));
	}, "owner", { wait: async () => { throw new Error("Readiness must not poll"); } });
	const task = taskFromRecord({ task_id: "st_tab", status: "running", parent_session_id: "main", updated_at: new Date(NOW).toISOString() }, NOW, NOW);
	if (!task) throw new Error("Invalid task fixture");
	const deps = { herdr, dataDir, ownerPane: "owner", now: () => NOW };
	expect(await syncAgentPanes(deps, [task], 2)).toEqual({ opened: ["agent"], assigned: ["st_tab"], closed: [] });
	expect(readSlots(dataDir, "owner")).toEqual([{ paneId: "agent", tabId: "tab", taskId: "st_tab", assignedAt: NOW }]);
	expect(commands.find(args => args[0] === "tab" && args[1] === "create")).toContain("--no-focus");
	expect(commands.some(args => args[1] === "split")).toBe(false);
	expect(await syncAgentPanes(deps, [], 2)).toEqual({ opened: [], assigned: [], closed: ["agent"] });
	expect(commands.at(-1)).toEqual(["tab", "close", "tab"]);
});

test("in Herdr.app a subagent gets a native agent tab (no process), closed when it ends; a failed native open falls back to a terminal tab", async () => {
	const dataDir = box();
	const open = new Set<string>();
	const calls: string[] = [];
	let failNative = false;
	const native = {
		open: async (taskId: string, label: string) => { calls.push(`open ${taskId} ${label}`); if (failNative) throw new Error("no app"); open.add(`tab-${taskId}`); return `tab-${taskId}`; },
		close: async (tabId: string) => { calls.push(`close ${tabId}`); open.delete(tabId); },
		live: async () => new Set(open),
	};
	const herdr = new Herdr(async args => {
		if (args[0] === "tab" && args[1] === "create") return JSON.stringify({ result: { tab: { tab_id: "term-tab" }, root_pane: { pane_id: "term" } } });
		if (args[0] === "pane" && args[1] === "get") return JSON.stringify({ result: { pane: { pane_id: args[2], workspace_id: "workspace" } } });
		if (args[1] === "process-info") return JSON.stringify({ result: { process_info: { foreground_processes: [{ argv: agentPaneCommand("owner") }] } } });
		if ((args[0] === "pane" && args[1] === "run") || (args[0] === "tab" && args[1] === "close")) return "{}";
		throw new Error("Unexpected Herdr command: " + args.join(" "));
	}, "owner", { wait: async () => { throw new Error("Readiness must not poll"); } });
	const running = (id: string) => {
		const task = taskFromRecord({ task_id: id, status: "running", parent_session_id: "main", updated_at: new Date(NOW).toISOString() }, NOW, NOW);
		if (!task) throw new Error("Invalid task fixture");
		return task;
	};
	const deps = { herdr, dataDir, ownerPane: "owner", now: () => NOW, native };
	expect(await syncAgentPanes(deps, [running("st_native")], 4)).toEqual({ opened: ["native:tab-st_native"], assigned: ["st_native"], closed: [] });
	expect(readSlots(dataDir, "owner")).toEqual([{ paneId: "native:tab-st_native", tabId: "tab-st_native", taskId: "st_native", assignedAt: NOW, native: true }]);
	failNative = true;
	expect((await syncAgentPanes(deps, [running("st_native"), running("st_term")], 4)).opened).toEqual(["term"]);
	expect(await syncAgentPanes(deps, [running("st_term")], 4)).toEqual({ opened: [], assigned: [], closed: ["native:tab-st_native"] });
	expect(calls).toContain("close tab-st_native");
	expect(open.size).toBe(0);
});

test.each(["agent", "todo", "stats", "quota", "clock", "session", "roster", "actions", "activity"])("reload selects only dashboard agent processes, not %s", view => {
	expect(isSessionPaneView(["bun", "/repo/bin/omo-mods.ts", "dashboard", view, "--owner", "owner"], "owner")).toBe(view === "agent");
	expect(isSessionPaneView(["bun", "/repo/bin/omo-mods.ts", "dashboard", view, "--owner", "other"], "owner")).toBe(false);
});

type Handler = (event: unknown, context: unknown) => Promise<unknown>;

test("work reported while the previous session still closes starts no timer and is listed once this one starts", async () => {
	const root = box();
	const dataDir = join(root, "omo-mods");
	writeDashboardConfig(dataDir, { subagentPane: false, links: false });
	const keys = ["HOME", "HERDR_ENV", "HERDR_PANE_ID", "HC_TERMINAL_ID", "HERDR_APP_HOME"];
	const saved = keys.map((key) => [key, process.env[key]] as const);
	const handlers = new Map<string, Handler>();
	const listeners = new Map<string, (data: unknown) => void>();
	const ctx = { agentDir: root, cwd: root, mode: "tui", hasUI: true, modelRegistry: { getAvailable: () => [] }, isProjectTrusted: () => true,
		sessionManager: { getSessionId: () => "next", getSessionDir: () => root, getSessionFile: () => undefined, getSessionName: () => "Next", getUsageTotals: () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }) },
		getContextUsage: () => undefined, ui: { setStatus: () => {}, setFooter: () => {}, setWidget: () => {} } };
	const timeouts = spyOn(globalThis, "setTimeout");
	try {
		for (const key of keys) delete process.env[key];
		Object.assign(process.env, { HOME: root, HC_TERMINAL_ID: "next", HERDR_APP_HOME: join(root, "no-app-panels") });
		dashboardModule({ on: (name: string, handler: Handler) => handlers.set(name, handler), registerCommand: () => {}, registerTool: () => {}, registerMarkdownTransformer: () => {},
			getThinkingLevel: () => "medium", getCommands: () => [], getMcpServers: () => [],
			events: { emit: () => {}, on: (channel: string, receive: (data: unknown) => void) => { listeners.set(channel, receive); return () => listeners.delete(channel); } },
		} as never, new Hub(0));
		timeouts.mockClear();
		listeners.get("wake_source_state")?.({ source: "terminal-background-sessions", activeCount: 1, items: [{ id: "bash_1", description: "build", startedAtMs: NOW }] });
		expect(timeouts).not.toHaveBeenCalled();
		await handlers.get("session_start")?.({}, ctx);
		expect(readJobs(dataDir, "next")?.jobs).toMatchObject([{ id: "bash_1", description: "build" }]);
		timeouts.mockClear();
		listeners.get("wake_source_state")?.({ source: "terminal-background-sessions", activeCount: 0, items: [] });
		expect(timeouts).toHaveBeenCalledTimes(1);
	} finally {
		await handlers.get("session_shutdown")?.({ reason: "reload" }, ctx);
		timeouts.mockRestore();
		for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
	}
});

test.each(["legacy", "core"])("%s publishes HUD todos without panes, footer replacement or widgets", async host => {
	const root = box();
	const dataDir = join(root, "omo-mods");
	const sessionFile = join(root, "session.jsonl");
	const todos = [{ name: "Build", tasks: [{ content: "Publish todo snapshot", status: "pending" }] }];
	writeFileSync(sessionFile, line({ type: "custom", customType: "senpi.todo-state", data: { phases: todos } }));
	appendFileSync(sessionFile, line(message({ role: "assistant", usage: { input: 10, output: 2 }, content: [] })));
	writeDashboardConfig(dataDir, { subagentPane: false });
	const saved = new Map(["HOME", "SENPI_BRAND", "HERDR_ENV", "HERDR_PANE_ID", "HC_TERMINAL_ID", "HERDR_APP_HOME"].map(key => [key, process.env[key]]));
	const handlers = new Map<string, Handler>();
	const forwarded = new Map<string, string>();
	const setStatus = (key: string, text: string | undefined) => { if (text === undefined) forwarded.delete(key); else forwarded.set(key, text); };
	const now = spyOn(Date, "now").mockReturnValue(NOW);
	const ctx = { agentDir: root, cwd: root, mode: "tui", hasUI: true,
		modelRegistry: { getAvailable: () => [] }, isProjectTrusted: () => true,
		sessionManager: { getSessionId: () => "fixture", getSessionDir: () => root, getSessionFile: () => sessionFile, getSessionName: () => "Fixture", getUsageTotals: () => ({ input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cost: 0.1 }) },
		getContextUsage: () => ({ tokens: 12, contextWindow: 100, percent: 12 }),
		ui: { setStatus, setFooter: () => { throw new Error("Native footer must stay"); }, setWidget: () => { throw new Error("Native widgets must stay"); } },
	};
	const invoke = async (name: string, event: unknown = {}) => {
		const handler = handlers.get(name);
		if (!handler) throw new Error("Missing handler " + name);
		await handler(event, ctx);
	};
	try {
		process.env.HOME = root;
		writeDashboardConfig(dataDir, { links: false });
		process.env.HERDR_APP_HOME = join(root, "no-app-panels");
		process.env.SENPI_BRAND = JSON.stringify({ displayVersion: "fixture-dashboard" });
		if (host === "legacy") { process.env.HERDR_ENV = "1"; process.env.HERDR_PANE_ID = "fixture"; delete process.env.HC_TERMINAL_ID; }
		else { delete process.env.HERDR_ENV; delete process.env.HERDR_PANE_ID; process.env.HC_TERMINAL_ID = "fixture"; }
		const cacheDir = join(root, ".local", "state", "omo-mods");
		mkdirSync(cacheDir, { recursive: true });
		writeFileSync(join(cacheDir, "version-fixture-dashboard.json"), JSON.stringify({ current: "fixture-dashboard", checkedAt: NOW }));
		dashboardModule({ on: (name: string, handler: Handler) => handlers.set(name, handler), registerCommand: () => {}, registerTool: () => {}, registerMarkdownTransformer: () => {},
			getThinkingLevel: () => "medium", getCommands: () => [], getMcpServers: () => [],
		} as never, new Hub(0));
		await invoke("session_start");
		expect(readOwner(dataDir, "fixture")).toMatchObject({ sessionId: "fixture", sessionFile });
		expect(readJobs(dataDir, "fixture")).toMatchObject({ sessionId: "fixture", jobs: [] });
		expect(readHud(dataDir, "fixture")).toMatchObject({ todos, statuses: {}, omoVersion: "fixture-dashboard",
			sessionId: "fixture", cwd: root, sessionFile, lastRunAt: statSync(sessionFile).mtimeMs, totals: { requests: 1 } });
		expect(JSON.parse(readFileSync(join(dataDir, "dashboard", "roster", "fixture.json"), "utf8"))).toMatchObject({ sessionId: "fixture", subagents: [], runners: [] });
		const path = join(dataDir, "dashboard", "hud", "fixture.json");
		const inode = statSync(path).ino;
		now.mockReturnValue(NOW + 1_000);
		await invoke("tool_execution_end", { toolName: "read", toolCallId: "read" });
		expect(statSync(path).ino).toBe(inode);
		await invoke("thinking_level_select");
		expect(statSync(path).ino).not.toBe(inode);
		expect(readHud(dataDir, "fixture")).toMatchObject({ thinking: "medium", host: expect.any(String), updatedAt: NOW + 1_000 });
		const pluginsPath = join(dataDir, "dashboard", "plugins", "fixture.json");
		const pluginInode = statSync(pluginsPath).ino;
		mkdirSync(join(dataDir, "usage"), { recursive: true });
		writeFileSync(sessionIdentityPath(dataDir, "fixture"), JSON.stringify({ providers: { "fixture-provider": { pin: "routing", lastUsed: "selected-account" } } }));
		await invoke("model_select", { model: { provider: "fixture-provider", id: "selected", reasoning: true } });
		expect(statSync(pluginsPath).ino).not.toBe(pluginInode);
		expect(readHud(dataDir, "fixture")).toMatchObject({ provider: "fixture-provider", model: "selected:medium", account: { provider: "fixture-provider", name: "selected-account" } });
		expect(JSON.parse(readFileSync(pluginsPath, "utf8")).current).toEqual({ provider: "fixture-provider", model: "selected", thinking: "medium" });
		const completed = [{ name: "Build", tasks: [{ content: "Publish todo snapshot", status: "completed" }] }];
		await invoke("tool_execution_end", { toolName: "todo", toolCallId: "todo", isError: false, result: { details: { schema: "v2", phases: completed } } });
		expect(JSON.parse(readFileSync(path, "utf8")).todos).toEqual(completed);
		expect(readHud(dataDir, "fixture")?.updatedAt).toBe(NOW + 1_000);
		now.mockReturnValue(NOW + 6_000);
		await invoke("tool_execution_end", { toolName: "read", toolCallId: "read" });
		expect(readHud(dataDir, "fixture")?.updatedAt).toBe(NOW + 1_000);
		now.mockReturnValue(NOW + 1_000 + HEARTBEAT_MS);
		await invoke("tool_execution_end", { toolName: "read", toolCallId: "read" });
		expect(readHud(dataDir, "fixture")?.updatedAt).toBe(NOW + 1_000 + HEARTBEAT_MS);
		ctx.ui.setStatus("other-extension", "indexing");
		await invoke("tool_execution_end", { toolName: "read", toolCallId: "status" });
		expect(readHud(dataDir, "fixture")?.statuses).toEqual({ "other-extension": "indexing" });
		expect(forwarded.get("other-extension")).toBe("indexing");
		ctx.ui.setStatus("other-extension", undefined);
		appendFileSync(sessionFile, line(message({ role: "assistant", usage: { input: 20, output: 3 }, content: [] })));
		await invoke("tool_execution_end", { toolName: "read", toolCallId: "request" });
		expect(readHud(dataDir, "fixture")).toMatchObject({ statuses: {}, totals: { requests: 2 }, lastRunAt: statSync(sessionFile).mtimeMs });
	} finally {
		try {
			if (handlers.has("session_shutdown")) await invoke("session_shutdown", { reason: "reload" });
			expect(ctx.ui.setStatus).toBe(setStatus);
		}
		finally {
			now.mockRestore();
			for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
		}
	}
});
