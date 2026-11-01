import { afterEach, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionUIContext } from "@code-yeongyu/senpi";
import { collectTasks, sessionTasks, taskFromRecord } from "../src/modules/activity/collect.ts";
import { liveFromLog } from "../src/modules/activity/detail.ts";
import { compactViewport, dashboardSize } from "../src/modules/dashboard/autosize.ts";
import { JobBook, jobFailed, jobKey, opensOwnTab } from "../src/modules/dashboard/jobs.ts";
import { applyEntry, emptyView, hitRate, SessionLogFollower, todoProgress, todosFromPayload } from "../src/modules/dashboard/log.ts";
import { OMO_ROW, pooledWindows, quotaLines, quotaSummaryLines, renderClock, renderRoster } from "../src/modules/dashboard/render.ts";
import { nativeTaskWidgetHidden, routeTaskWidget } from "../src/modules/dashboard/task-widget.ts";
import { ChatWindow } from "../src/modules/dashboard/window.ts";
import { selectedQuota } from "../src/modules/dashboard/watch.ts";
import type { AccountView, ProviderView } from "../src/modules/usage/view.ts";
import { Herdr } from "../src/shared/herdr.ts";
import { Screen } from "../src/shared/screen.ts";

const NOW = Date.parse("2026-10-01T04:00:00Z");
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function box(): string {
	const dir = mkdtempSync(join(tmpdir(), "ui-dashboard-"));
	dirs.push(dir);
	return dir;
}
const line = (value: unknown) => `${JSON.stringify(value)}\n`;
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
	const rows = new Map<number, string>();
	renderRoster({ tasks: owned, paneByTask: {}, limit: 4, rows, now: NOW }, 100, 12);
	expect(new Set([...rows.values()].filter(id => id !== OMO_ROW))).toEqual(new Set(owned.map(task => task.id)));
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

function account(name: string, used: number, plan = "max20x"): AccountView {
	return { provider: "anthropic-subscription", account: name, label: name, source: "subscription", models: [], subLimits: [], tier: "included", fetchedAt: NOW,
		active: false, blockedByUs: false, priorityRank: 0, provenance: "official", plan,
		windows: [{ id: "five", label: "Session (5h)", kind: "5h", usedPercent: used, resetsAt: NOW + 3_600_000 }, { id: "week", label: "Weekly", kind: "weekly", usedPercent: used, resetsAt: NOW + 86_400_000 }] };
}
test("quota pooling weights plans and keeps five-hour values and account identities visible", () => {
	const accounts = [account("default", 100, "max5x"), account("second", 12), account("third", 44)];
	expect(pooledWindows(accounts).map(window => [window.kind, Math.round(window.usedPercent), window.accounts])).toEqual([["5h", 36, 3], ["weekly", 36, 3]]);
	const provider: ProviderView = { id: "anthropic-subscription", title: "Claude", notes: [], accounts };
	const quota = { providers: [provider], api: [] };
	const selected = selectedQuota(quota, { pid: 42, providers: { "anthropic-subscription": { lastUsed: "second", pin: "third" } } }, 42);
	expect(selected.providers[0]?.accounts.find(account => account.active)?.account).toBe("second");
	expect(selected.providers[0]?.pin).toBe("third");
	expect(selectedQuota(quota, { pid: 42, providers: {} }, 43)).toBe(quota);
	const detail = strip(quotaLines(selected, 100, NOW));
	for (const account of accounts) expect(detail.split("\n").some(line => line.includes(account.account) && /\s5h\s/.test(line))).toBe(true);
	for (const value of ["default", "second", "third", "12", "44", "100"]) expect(detail).toContain(value);
	expect(strip(quotaSummaryLines(selected, 100, NOW))).toContain("week");
});

test("native widget routing restores latest content and removals without disturbing unrelated widgets", () => {
	const writes: Array<{ key: string; content: unknown }> = [];
	const ui: Pick<ExtensionUIContext, "setWidget"> = { setWidget: (key, content) => { writes.push({ key, content }); } };
	const original = ui.setWidget;
	const route = routeTaskWidget(ui);
	try {
		route.setHidden(true);
		ui.setWidget("omo-task", ["first"]);
		ui.setWidget("omo-task", ["latest"]);
		ui.setWidget("omo-dag", ["node1"]);
		ui.setWidget("unrelated", ["keep"]);
		expect(writes.filter(write => write.content !== undefined)).toEqual([{ key: "unrelated", content: ["keep"] }]);
		route.setHidden(false);
		expect(writes).toContainEqual({ key: "omo-task", content: ["latest"] });
		expect(writes).toContainEqual({ key: "omo-dag", content: ["node1"] });
		route.setHidden(true);
		ui.setWidget("omo-task", undefined);
	} finally { route.dispose(); }
	expect(ui.setWidget).toBe(original);
	expect(writes.filter(write => write.key === "omo-task").at(-1)?.content).toBeUndefined();
	expect(nativeTaskWidgetHidden({ subagentPane: true, columnOpen: true, zoomed: false, compact: false })).toBe(true);
	expect(nativeTaskWidgetHidden({ subagentPane: true, columnOpen: true, zoomed: true, compact: false })).toBe(false);
});

test.each([[80, 24, true, 0, 0], [128, 36, false, 40, 8], [500, 200, false, 110, 20]] as const)(
	"viewport %i by %i gives bounded dimensions", (width, height, compact, column, strip) => {
		const area = { width, height };
		expect(compactViewport(area)).toBe(compact);
		expect(dashboardSize(area, "auto", "width")).toBe(column);
		expect(dashboardSize(area, "auto", "height")).toBe(strip);
	},
);

test("automatic compact zoom restores on expansion but respects manual zoom", async () => {
	const state = { width: 100, zoomed: false };
	const commands: string[][] = [];
	const herdr = new Herdr(async args => {
		commands.push(args);
		if (args[1] === "zoom") state.zoomed = args[3] === "--on";
		return JSON.stringify({ result: { layout: { zoomed: state.zoomed, focused_pane_id: "main", area: { width: state.width, height: 60 }, panes: [
			{ pane_id: "main", rect: { width: 80, height: 40 } }, { pane_id: "strip", rect: { width: 100, height: 20 } },
		] } } });
	}, "main");
	const window = new ChatWindow({ herdr, paneId: "main", changed: async () => {}, error: message => { throw new Error(message); }, redraw: () => {} });
	await window.refresh();
	expect(window.maximized).toBe(true);
	state.width = 200;
	await window.refresh();
	expect(window.maximized).toBe(false);
	await window.action("on");
	state.width = 100;
	await window.refresh();
	state.width = 200;
	await window.refresh();
	expect(window.maximized).toBe(true);
	expect(commands.filter(args => args[1] === "zoom")).toHaveLength(3);
});

test("clock retains the launched version and screen clipping prevents terminal wrap", () => {
	const clock = strip(renderClock({ now: NOW, model: "fixture-model", omoVersion: "launch-version", omoUpdateVersion: "available-version", timeZone: "UTC" }, 80, 12));
	expect(clock).toContain("fixture-model");
	expect(clock).toContain("launch-version");
	expect(clock).toContain("available-version");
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
