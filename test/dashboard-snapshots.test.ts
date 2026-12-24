import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { useTempDir } from "./tmp.ts";
import { memoryRepoFromStatus, parseMemoryLog, readBranch } from "../src/modules/dashboard/hud-extras.ts";
import { resolveAgentDir } from "../src/shared/paths.ts";
import { emptyView } from "../src/modules/dashboard/log.ts";
import { rosterAgents, rosterRunners, writeRoster } from "../src/modules/dashboard/roster.ts";
import { Subagents } from "../src/modules/dashboard/watch.ts";
import { JobBook } from "../src/modules/dashboard/jobs.ts";
import { HEARTBEAT_MS, readJobs, writeJobs } from "../src/modules/dashboard/config.ts";
import { readSessionAccount } from "../src/modules/dashboard/hud.ts";
import { sessionIdentityPath } from "../src/modules/usage/store.ts";

const box = useTempDir("dashboard-snapshots-");

test("HUD account uses the model provider's session selection rather than its routing pin", () => {
	const root = box();
	mkdirSync(join(root, "usage"));
	writeFileSync(sessionIdentityPath(root, "session"), JSON.stringify({ providers: {
		"anthropic-subscription": { pin: "a", lastUsed: "b" },
		"chatgpt-subscription": { pin: "c" },
	} }));
	expect(readSessionAccount(root, "session", "anthropic-subscription")).toEqual({ provider: "anthropic-subscription", name: "b" });
	expect(readSessionAccount(root, "session", "chatgpt-subscription")).toBeUndefined();
	expect(readSessionAccount(root, "other", "anthropic-subscription")).toBeUndefined();
	expect(readSessionAccount(root, "session", undefined)).toBeUndefined();
});

test("roster writer preserves nested owned agents and excludes earlier goal completions", () => {
	const root = box();
	const tasks = join(root, "tasks");
	mkdirSync(tasks);
	const now = Date.parse("2026-11-02T00:00:00Z");
	for (const record of [
		{ task_id: "parent", status: "running", parent_session_id: "main", child_session_id: "child", depth: 1 },
		{ task_id: "nested", status: "completed", parent_session_id: "child", depth: 2 },
		{ task_id: "foreign", status: "running", parent_session_id: "other" },
		{ task_id: "old", status: "completed", parent_session_id: "main", started_at: new Date(now - 1000).toISOString() },
		{ task_id: "lost", status: "lost", parent_session_id: "main" },
	]) writeFileSync(join(tasks, `${record.task_id}.json`), JSON.stringify({
		started_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString(), ...record,
	}));
	const agents = new Subagents({ dataDir: root, ownerPane: "pane", sessionsDir: root, taskDir: tasks });
	const snapshot = { sessionId: "main", updatedAt: now, subagents: rosterAgents(agents.of("main", now, root, now)), runners: [] };
	writeRoster(root, "pane/unsafe", snapshot);

	const doc = JSON.parse(readFileSync(join(root, "dashboard", "roster", "pane_unsafe.json"), "utf8"));
	expect(doc).toEqual({ sessionId: "main", updatedAt: now, subagents: [
		{ id: "parent", name: "parent", state: "running", depth: 1, startedAt: now },
		{ id: "nested", name: "nested", state: "done", depth: 2, startedAt: now },
	], runners: [] });
});

test("a snapshot whose content did not change is rewritten once per heartbeat, not on every tick", () => {
	const root = box();
	const path = join(root, "dashboard", "jobs", "pane.json");
	const at = (): number => JSON.parse(readFileSync(path, "utf8")).updatedAt;
	const job = { id: "bash-1", kind: "background" as const, description: "build", startedAt: 1 };
	const write = (updatedAt: number, jobs = [job]): void => writeJobs(root, "pane", { sessionId: "main", updatedAt, jobs });
	write(1_000);
	write(2_500);
	expect(at()).toBe(1_000);
	write(4_000, []);
	expect(at()).toBe(4_000);
	write(4_000 + HEARTBEAT_MS - 1, []);
	expect(at()).toBe(4_000);
	write(4_000 + HEARTBEAT_MS, []);
	expect(at()).toBe(4_000 + HEARTBEAT_MS);
});

test("roster uses live tool previews, log usage and todo counts over recorded statistics", () => {
	const view = emptyView();
	view.usage = { ...view.usage, turns: 1, input: 10, output: 2, cacheRead: 5, cacheWrite: 3, costUsd: 0.25 };
	view.feed = [{ kind: "tool", id: "read1", name: "read", preview: "src/index.ts", status: "running" }];
	view.todos = [{ name: "Build", tasks: [{ content: "a", status: "completed" }, { content: "b", status: "in_progress" }] }];
	expect(rosterAgents([{ id: "a", name: "Worker", summary: "", state: "running", depth: 2, sessions: ["main"], updatedAt: 100,
		agentType: "explore", model: "model", stats: { totalTokens: 900, costUsd: 8 }, view }])).toEqual([{
		id: "a", name: "Worker", state: "running", depth: 2, agent: "explore", model: "model",
		activity: "read src/index.ts", tokens: 20, cost: 0.25, todo: { done: 1, total: 2 }, progress: 0.5,
	}]);
});

test("runner snapshots preserve observed liveness and only count todo fields", () => {
	expect(rosterRunners([{ runner: "host", repo: "repo", title: "Build", up: true, live: true, workflow: "DAG",
		todo: { done: 1, total: 3, current: "compile" }, lastAt: 100 }])).toEqual([{
		id: "host:repo", host: "host", name: "Build", state: "running", live: true, activity: "DAG", todo: { done: 1, total: 3 }, progress: 1 / 3, updatedAt: 100,
	}]);
});

test("jobs files include DAG channels and eval cells alongside terminal work", () => {
	const root = box();
	const book = new JobBook(() => 100);
	book.apply("terminal_monitor_state", { monitors: [{ id: "watch", description: "Watch", startedAtMs: 90 }] });
	for (const [source, id] of [["terminal-background-sessions", "shell"], ["senpi-codemode", "cell"], ["omo-dag", "run"]]) {
		const item = { id, description: id, startedAtMs: 95 };
		book.apply("wake_source_state", { source, ...(source === "omo-dag" ? { channels: [item] } : { items: [item] }) });
	}
	writeJobs(root, "pane", { sessionId: "main", updatedAt: 100, jobs: book.jobs() });
	expect(readJobs(root, "pane")).toEqual({ sessionId: "main", updatedAt: 100, jobs: [
		{ id: "watch", description: "Watch", kind: "monitor", startedAt: 90 },
		{ id: "shell", description: "shell", kind: "background", startedAt: 95 },
		{ id: "cell", description: "cell", kind: "eval", startedAt: 95 },
		{ id: "run", description: "run", kind: "dag", startedAt: 95 },
	] });
});

test("branch reading follows worktree gitdir pointers and reports detached HEAD", async () => {
	const root = box();
	const git = join(root, "metadata");
	const worktree = join(root, "worktree");
	mkdirSync(git);
	mkdirSync(worktree);
	writeFileSync(join(worktree, ".git"), "gitdir: ../metadata\n");
	writeFileSync(join(git, "HEAD"), "ref: refs/heads/feature/panels\n");
	expect(await readBranch(worktree)).toBe("feature/panels");
	writeFileSync(join(git, "HEAD"), "0123456789abcdef\n");
	expect(await readBranch(worktree)).toBe("detached");
	expect(await readBranch(root)).toBeUndefined();
});

test("memory metadata rejects unsafe agents and retains the latest five complete subjects", () => {
	expect(memoryRepoFromStatus("mem:../../escape ready")).toBeUndefined();
	expect(memoryRepoFromStatus("mem:.. ready")).toBeUndefined();
	expect(memoryRepoFromStatus("mem:worker ready", {})).toEndWith(join("/.omo/memory/agents/worker/repo"));
	expect(parseMemoryLog("bad\n" + [6, 5, 4, 3, 2, 1].map(at => `${at}\tsave ${at}\tmore`).join("\n"))).toEqual(
		[6, 5, 4, 3, 2].map(at => ({ at: at * 1000, subject: `save ${at}\tmore` })),
	);
});

test("custom OmO homes separate agent state from independently overridden memory", () => {
	const env = { OMO_HOME: "/isolated" };
	expect(resolveAgentDir(env)).toBe(resolve("/isolated/agent"));
	expect(resolveAgentDir({ ...env, OMO_CODING_AGENT_DIR: "/custom" })).toBe("/custom");
	expect(resolveAgentDir({ OMO_HOME: "  " })).toEndWith(join("/.omo/agent"));
	expect(memoryRepoFromStatus("mem:worker ready", env)).toBe(resolve("/isolated/memory/agents/worker/repo"));
	expect(memoryRepoFromStatus("mem:worker ready", { ...env, OMO_MEMORY_HOME: "/private" })).toBe(resolve("/private/agents/worker/repo"));
});
