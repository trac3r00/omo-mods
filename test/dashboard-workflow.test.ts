import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectTasks, sessionTasks } from "../src/modules/activity/collect.ts";
import { writeOwner, writeSlots } from "../src/modules/dashboard/config.ts";
import { renderRoster } from "../src/modules/dashboard/render.ts";
import { agentPaneRenderer } from "../src/modules/dashboard/watch.ts";

const now = Date.parse("2026-10-01T04:00:00Z");
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture() {
	const dir = mkdtempSync(join(tmpdir(), "workflow-roster-"));
	dirs.push(dir);
	const tasks = join(dir, "tasks");
	const runs = join(dir, "dag", "runs");
	mkdirSync(tasks, { recursive: true });
	mkdirSync(runs, { recursive: true });
	const put = (path: string, value: unknown): void => writeFileSync(path, JSON.stringify(value));
	put(join(tasks, "st_live.json"), {
		task_id: "st_live", parent_session_id: "main", root_session_id: "main", status: "running",
		updated_at: new Date(now).toISOString(), owner: { kind: "dag", runId: "dag_one", nodeId: "live" },
	});
	const run = {
		schemaVersion: 1, runId: "dag_one", name: "Evidence collection", status: "running",
		parentSessionId: "main", rootSessionId: "main",
		createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
		nodes: [
			{ id: "live", state: "running", taskId: "st_live" },
			{ id: "failed", state: "failed", error: { code: "plan_unresolved", message: "Invalid route" } },
			{ id: "waiting", state: "pending" },
		],
	};
	put(join(runs, "dag_one.json"), run);
	return { tasks, runs, run, put };
}

test("native workflow nodes without child tasks remain visible in their owning roster", () => {
	const { tasks } = fixture();
	const owned = sessionTasks(collectTasks(now, [tasks]), "main", [tasks]);
	expect(owned.map(task => task.dagNodeId).sort()).toEqual(["failed", "live", "waiting"]);
	expect(owned.find(task => task.dagNodeId === "failed")?.state).toBe("failed");
	expect(owned.find(task => task.dagNodeId === "waiting")?.state).toBe("queued");
	expect(owned.find(task => task.dagNodeId === "live")?.id).toBe("st_live");
});

test("workflow metadata cannot attach another session's work to the roster", () => {
	const { tasks, runs, run, put } = fixture();
	put(join(runs, "dag_other.json"), { ...run, runId: "dag_other", parentSessionId: "other", rootSessionId: "other", nodes: [{ id: "foreign", state: "running" }] });
	put(join(runs, "broken.json"), { runId: "broken", nodes: "not an array" });
	const owned = sessionTasks(collectTasks(now, [tasks]), "main", [tasks]);
	expect(owned.map(task => task.dagNodeId).sort()).toEqual(["failed", "live", "waiting"]);
});

test("pre-spawn failures are discoverable even when no task directory was created", () => {
	const { tasks, runs, run, put } = fixture();
	rmSync(tasks, { recursive: true });
	put(join(runs, "dag_one.json"), { ...run, nodes: [{ id: "failed", state: "failed" }] });
	expect(collectTasks(now, [tasks]).map(task => task.dagNodeId)).toEqual(["failed"]);
});

test("all workflow members fit in the roster without creating unsupported number shortcuts", () => {
	const { tasks, runs, run, put } = fixture();
	put(join(runs, "dag_one.json"), { ...run, nodes: Array.from({ length: 13 }, (_, i) => ({ id: `node-${i}`, state: i === 0 ? "failed" : "completed" })) });
	const owned = sessionTasks(collectTasks(now, [tasks]), "main", [tasks]).filter(task => task.id.startsWith("dag:"));
	const rows = new Map<number, string>();
	const keys = new Map<string, string>();
	renderRoster({ tasks: owned, paneByTask: {}, limit: 4, rows, keys, now }, 100, 25);
	expect([...rows.values()].filter(id => id.startsWith("dag:"))).toHaveLength(13);
	expect([...keys.keys()].filter(key => key !== "0").every(key => /^[1-9]$/.test(key))).toBe(true);
});

test("a failed workflow lane opens its native diagnostic instead of waiting for a missing child", () => {
	const { tasks } = fixture();
	const dataDir = join(tasks, "../dashboard-data");
	writeOwner(dataDir, "w1:p1", { sessionId: "main", pid: process.pid, updatedAt: now });
	writeSlots(dataDir, "w1:p1", [{ paneId: "w1:p9", taskId: "dag:dag_one:failed", assignedAt: now }]);
	const pane = agentPaneRenderer({
		dataDir, ownerPane: "w1:p1", selfPane: "w1:p9", sessionsDir: join(tasks, "../sessions"),
		taskDir: tasks, quota: () => ({ providers: [], api: [] }), now: () => now,
		rows: () => 12, run: async () => "{}",
	});
	expect(pane.render(90, 0).join("\n")).toContain("plan_unresolved");
});

test("a running native workflow lane opens its actual session transcript", () => {
	const { tasks } = fixture();
	const dataDir = join(tasks, "../dashboard-data");
	const logs = join(tasks, "../children/st_live/sessions/st_live");
	mkdirSync(logs, { recursive: true });
	writeFileSync(join(logs, "2026_live.jsonl"), [
		{ type: "session", version: 3, id: "child" },
		{ type: "message", timestamp: new Date(now).toISOString(), message: { role: "assistant", content: [{ type: "text", text: "QA_WORKFLOW_LIVE" }] } },
	].map(line => JSON.stringify(line)).join("\n") + "\n");
	writeOwner(dataDir, "w1:p1", { sessionId: "main", pid: process.pid, updatedAt: now });
	writeSlots(dataDir, "w1:p1", [{ paneId: "w1:p9", taskId: "st_live", assignedAt: now }]);
	const pane = agentPaneRenderer({
		dataDir, ownerPane: "w1:p1", selfPane: "w1:p9", sessionsDir: join(tasks, "../sessions"),
		taskDir: tasks, quota: () => ({ providers: [], api: [] }), now: () => now,
		rows: () => 12, run: async () => "{}",
	});
	expect(pane.render(90, 0).join("\n")).toContain("QA_WORKFLOW_LIVE");
});
