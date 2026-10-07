import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { collectTasks, taskDirs } from "../src/modules/activity/collect.ts";

const now = Date.parse("2026-10-01T04:00:00Z");
const ENV_KEYS = ["HOME", "USERPROFILE", "OMO_TASK_DIR", "OMO_CODING_AGENT_DIR", "SENPI_CODING_AGENT_DIR", "PI_CODING_AGENT_DIR"] as const;
const saved = new Map<string, string | undefined>();
const dirs: string[] = [];

beforeEach(() => {
	for (const key of ENV_KEYS) saved.set(key, process.env[key]);
	for (const key of ENV_KEYS) delete process.env[key];
});
afterEach(() => {
	for (const key of ENV_KEYS) {
		const value = saved.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp(): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "task-sources-")));
	dirs.push(dir);
	return dir;
}

function nativeRoot(agentDir: string, cwd: string): string {
	const canonical = realpathSync(cwd);
	const name = basename(canonical).replace(/[^\p{L}\p{N}._-]/gu, "_");
	return join(agentDir, "projects", `${name}-${createHash("sha256").update(canonical).digest("hex").slice(0, 12)}`, "senpi-task");
}

function putTask(root: string, id: string): void {
	const tasks = join(root, "tasks");
	mkdirSync(tasks, { recursive: true });
	writeFileSync(
		join(tasks, `${id}.json`),
		JSON.stringify({ task_id: id, parent_session_id: "main", root_session_id: "main", status: "running", updated_at: new Date(now).toISOString() }),
	);
}

test("#given a native project store #when discovering #then it is first and records are found", () => {
	const home = temp();
	const cwd = join(temp(), "my proj");
	mkdirSync(cwd);
	process.env.HOME = home;
	const root = nativeRoot(join(home, ".omo", "agent"), cwd);
	putTask(root, "st_native");
	const found = taskDirs(cwd);
	expect(found[0]).toBe(join(root, "tasks"));
	expect(collectTasks(now, found).map((task) => task.id)).toEqual(["st_native"]);
});

test("#given agent dir env vars #when resolving #then OMO beats SENPI beats PI", () => {
	const home = temp();
	const cwd = temp();
	process.env.HOME = home;
	process.env.PI_CODING_AGENT_DIR = join(home, "pi");
	expect(taskDirs(cwd)[0]).toBe(join(nativeRoot(join(home, "pi"), cwd), "tasks"));
	process.env.SENPI_CODING_AGENT_DIR = join(home, "senpi");
	expect(taskDirs(cwd)[0]).toBe(join(nativeRoot(join(home, "senpi"), cwd), "tasks"));
	process.env.OMO_CODING_AGENT_DIR = join(home, "omo");
	expect(taskDirs(cwd)[0]).toBe(join(nativeRoot(join(home, "omo"), cwd), "tasks"));
});

test("#given native, legacy and global stores #when collecting #then each record appears once", () => {
	const home = temp();
	const cwd = temp();
	process.env.HOME = home;
	putTask(nativeRoot(join(home, ".omo", "agent"), cwd), "st_a");
	putTask(join(cwd, ".omo", "senpi-task"), "st_a");
	putTask(join(cwd, ".omo", "senpi-task"), "st_legacy");
	putTask(join(home, ".omo", "senpi-task"), "st_global");
	const ids = collectTasks(now, taskDirs(cwd)).map((task) => task.id).sort();
	expect(ids).toEqual(["st_a", "st_global", "st_legacy"]);
});

test("#given OMO_TASK_DIR #when resolving #then it is the only store", () => {
	process.env.OMO_TASK_DIR = "/explicit/tasks";
	expect(taskDirs(temp())).toEqual(["/explicit/tasks"]);
});

test("#given task.state_dir #when resolving #then it replaces native and legacy stores", () => {
	const home = temp();
	const cwd = temp();
	process.env.HOME = home;
	mkdirSync(join(cwd, ".omo"));
	writeFileSync(join(cwd, ".omo", "omo.jsonc"), JSON.stringify({ task: { state_dir: "custom" } }));
	expect(taskDirs(cwd)).toEqual([join(cwd, "custom", "tasks"), join(home, ".omo", "senpi-task", "tasks")]);
});

test("#given no stores #when resolving #then nothing is created", () => {
	const home = temp();
	const cwd = temp();
	process.env.HOME = home;
	const found = taskDirs(cwd);
	expect(collectTasks(now, found)).toEqual([]);
	expect(Bun.spawnSync(["ls", "-A", home]).stdout.toString()).toBe("");
});
