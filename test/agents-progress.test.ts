import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { taskFromRecord } from "../src/modules/activity/collect.ts";
import { HandoffWatch, handoffRows, statusCachePath } from "../src/modules/runner/handoffs.ts";
import type { SpaceRecord } from "../src/modules/runner/launch.ts";
import { parseProbe, PROBE_SCRIPT, type RunnerStatus } from "../src/modules/runner/remote.ts";
import { readJson } from "../src/modules/usage/util.ts";

const NOW = 1_800_000_000_000;
const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function status(name: string, sessions: RunnerStatus["sessions"], up = true): RunnerStatus {
	return { runner: { name }, up, sessions, checkedAt: NOW };
}

function space(runner: string, remoteDir: string, openedAt: number, sessionId?: string): SpaceRecord {
	return { runner, remoteDir, paneId: `t-${remoteDir}`, workspaceId: "sp1", openedAt, ...(sessionId ? { sessionId } : {}) };
}

describe("runner todo progress", () => {
	test("the probe reports each session's todo count; malformed counts are dropped", () => {
		const out = JSON.stringify({ sessions: [
			{ id: "a", cwd: "/w/a", todo: { done: 2, total: 5, current: "step 2" } },
			{ id: "b", cwd: "/w/b", todo: { done: 6, total: 5 } },
			{ id: "c", cwd: "/w/c", todo: { done: 0, total: 0 } },
		] });
		const sessions = parseProbe(out).sessions;
		expect(sessions.map((s) => s.todo)).toEqual([{ done: 2, total: 5, current: "step 2" }, undefined, undefined]);
	});

	test("the runner-side transcript reader takes the latest todo list, from tool results or saved todo state", () => {
		const dir = mkdtempSync(join(tmpdir(), "probe-"));
		dirs.push(dir);
		const body = PROBE_SCRIPT.slice(PROBE_SCRIPT.indexOf("const parse = "), PROBE_SCRIPT.indexOf("const sessions = [];"));
		const parse = new Function("fs", `${body}\nreturn parse;`)(fs) as (file: string) => { todo?: unknown } | undefined;
		const phases = (statuses: string[]) => ({ schema: "v2", phases: [{ name: "P", tasks: statuses.map((status, i) => ({ content: `t${i}`, status })) }] });
		const file = join(dir, "s.jsonl");
		const lines = [
			{ type: "session", id: "s1", cwd: "/w/x" },
			{ type: "message", message: { role: "toolResult", toolName: "todo", details: phases(["completed", "in_progress", "pending"]) } },
		];
		writeFileSync(file, lines.map((line) => JSON.stringify(line)).join("\n"));
		expect(parse(file)?.todo).toEqual({ done: 1, total: 3, current: "t1" });
		lines.push({ type: "custom", customType: "senpi.todo-state", data: phases(["completed", "abandoned", "completed", "pending"]) } as never);
		writeFileSync(file, lines.map((line) => JSON.stringify(line)).join("\n"));
		expect(parse(file)?.todo).toEqual({ done: 3, total: 4 });
	});

	test("handoffs match their runner session by id, else by folder, newest first and deduplicated", () => {
		const statuses = [status("r1", [
			{ id: "s1", title: "Port X", cwd: "/home/u/src/x", last: "", lastAt: NOW - 1_000, file: "", live: true, todo: { done: 3, total: 8 } },
			{ id: "s2", title: "Old", cwd: "/home/u/src/y", last: "", lastAt: NOW - 9_000, file: "", live: false },
		]), status("r2", [], false)];
		const rows = handoffRows([
			space("r1", "/home/u/src/x", NOW - 60_000, "s1"),
			space("r1", "/home/u/src/x", NOW - 30_000, "s1"),
			space("r1", "/home/u/src/y", NOW - 90_000),
			space("r2", "/home/u/src/z", NOW - 10_000),
			space("r1", "/home/u/src/w", NOW - 3 * 86_400_000),
		], statuses, NOW);
		expect(rows.map((r) => [r.runner, r.repo, r.live, r.up, r.todo?.done, r.todo?.total])).toEqual([
			["r2", "z", false, false, undefined, undefined],
			["r1", "x", true, true, 3, 8],
			["r1", "y", false, true, undefined, undefined],
		]);
	});

	test("the watch probes only while there are handoffs, at most every 30 seconds, through a shared cache", async () => {
		const dataDir = mkdtempSync(join(tmpdir(), "handoffs-"));
		dirs.push(dataDir);
		const asked: string[][] = [];
		const watch = new HandoffWatch(dataDir, async (names) => {
			asked.push([...names]);
			return [status("r1", [{ id: "s1", title: "", cwd: "/w/x", last: "", lastAt: NOW, file: "", live: true, todo: { done: 1, total: 4 } }])];
		});
		expect(watch.rows(NOW)).toEqual([]);
		expect(asked).toEqual([]);
		mkdirSync(join(dataDir, "runner"), { recursive: true });
		writeFileSync(join(dataDir, "runner", "spaces.json"), JSON.stringify([space("r1", "/w/x", NOW - 1_000, "s1")]));
		expect(watch.rows(NOW)[0]?.todo).toBeUndefined();
		await watch.settled();
		expect(asked).toEqual([["r1"]]);
		expect(readJson<{ at?: number }>(statusCachePath(dataDir), {}).at).toBe(NOW);
		expect(watch.rows(NOW + 10_000)[0]?.todo).toEqual({ done: 1, total: 4 });
		expect(await new HandoffWatch(dataDir, async () => { throw new Error("must not probe"); }).rows(NOW + 20_000)[0]?.live).toBe(true);
		expect(asked).toHaveLength(1);
	});
});

describe("agent metadata", () => {
	test("a task record's agent type is kept for grouping", () => {
		const task = taskFromRecord({ task_id: "st_1", status: "running", updated_at: new Date(NOW).toISOString(), agent_type: "omo-native-gate-reviewer" }, NOW, NOW);
		expect(task?.agentType).toBe("omo-native-gate-reviewer");
	});
});
