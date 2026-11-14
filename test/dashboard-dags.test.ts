import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rosterDags } from "../src/modules/dashboard/dags.ts";
import { collectTasks, sessionTasks } from "../src/modules/activity/collect.ts";
import { rosterAgents } from "../src/modules/dashboard/roster.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

test("DAG roster reads owned live and recent checkpoints and preserves task ownership links", () => {
	const root = mkdtempSync(join(tmpdir(), "dashboard-dags-"));
	roots.push(root);
	const tasks = join(root, "tasks");
	const runs = join(root, "dag/runs");
	mkdirSync(tasks); mkdirSync(runs, { recursive: true });
	const now = Date.parse("2026-11-02T01:00:00Z");
	const at = new Date(now).toISOString();
	const run = { schemaVersion: 1, runId: "dag-live", parentSessionId: "owner", rootSessionId: "ancestor", status: "paused",
		name: "Build", createdAt: at, startedAt: at, updatedAt: at,
		nodes: [
			{ id: "a", label: "Worker", state: "running", taskId: "task-a", route: { kind: "agent", agent: "explore" } },
			{ id: "b", state: "pending", route: { kind: "category", category: "quick" }, prompt: "never publish this" },
		] };
	for (const [name, value] of [
		["live", run],
		["recent", { ...run, runId: "dag-recent", status: "completed", completedAt: at }],
		["old", { ...run, runId: "dag-old", status: "failed", updatedAt: new Date(now - 3 * 3_600_000).toISOString() }],
		["foreign", { ...run, runId: "dag-foreign", parentSessionId: "other", rootSessionId: "owner" }],
		["invalid", { ...run, schemaVersion: 99 }],
	] as const) writeFileSync(join(runs, `${name}.json`), JSON.stringify(value));
	writeFileSync(join(tasks, "task-a.json"), JSON.stringify({ task_id: "task-a", parent_session_id: "owner", status: "running", updated_at: at,
		owner: { kind: "dag", runId: "dag-live", nodeId: "a", fingerprint: "not published" } }));

	expect(rosterDags([tasks], "owner", now)).toEqual([
		{ id: "dag-live", name: "Build", state: "paused", progress: 0, startedAt: now, nodes: [
			{ id: "a", name: "Worker", state: "running", taskId: "task-a", agent: "explore" },
			{ id: "b", state: "pending", agent: "quick" },
		] },
		{ id: "dag-recent", name: "Build", state: "completed", progress: 0, startedAt: now, endedAt: now, nodes: [
			{ id: "a", name: "Worker", state: "running", taskId: "task-a", agent: "explore" },
			{ id: "b", state: "pending", agent: "quick" },
		] },
	]);
	const agents = rosterAgents(sessionTasks(collectTasks(now, [tasks]), "owner", [tasks]));
	expect(agents.find((agent) => agent.id === "task-a")).toMatchObject({ dagRunId: "dag-live", dagNodeId: "a" });
	expect(rosterAgents([{ id: "task-a", name: "a", summary: "", state: "running", depth: 1, sessions: ["owner"], updatedAt: now }], rosterDags([tasks], "owner", now))[0])
		.toMatchObject({ dagRunId: "dag-live", dagNodeId: "a" });
});
