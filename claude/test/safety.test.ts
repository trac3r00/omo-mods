/** Nothing the user has, in Claude Code or in OMO, is lost to a transfer, a sync or a purge. */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { memoryDir, projectFolder, readTransferred, removeTranscript, returnToClaudeTurn } from "../src/claude.ts";
import { onSessionStart, syncProject } from "../src/handoff.ts";
import { withLock } from "../src/lock.ts";
import { removeMemory, syncMemory } from "../src/memory.ts";
import { listSessions } from "../src/omo.ts";
import { applySettings, planSettings, removeSettings } from "../src/settings.ts";
import { removeTransferred, transfer } from "../src/transfer.ts";
import { call, OmoLog, type Sandbox, sandbox, say, SESSION_ID } from "./fixture.ts";

const CLI = resolve(import.meta.dirname, "..", "src", "cli.ts");
const version = "2.1.356";
const CLAUDE_TURN = `${JSON.stringify({ type: "user", message: { role: "user", content: "asked in Claude" }, uuid: "u" })}\n`;
const read = (path: string): string => readFileSync(path, "utf8");

function start(box: Sandbox): { log: OmoLog; path: string; claudePath: string } {
	const log = new OmoLog(box.project);
	log.user("start");
	const path = log.save(box);
	return { log, path, claudePath: join(box.root, "claude", "projects", projectFolder(box.project), `${SESSION_ID}.jsonl`) };
}

function remember(box: Sandbox, name: string, content: string): string {
	const agent = `work-${createHash("sha256").update(box.project).digest("hex").slice(0, 8)}`;
	return box.write(join("omo", "memory", "agents", agent, "repo", name), content);
}

/** Runs a shell line at the moment a transfer asks git for the branch: after reading OMO, before writing. */
function duringTransfer(box: Sandbox, line: string): NodeJS.ProcessEnv {
	const once = join(box.root, "ran");
	const git = box.write("shim/git", `#!/bin/sh\nif [ ! -e '${once}' ]; then : > '${once}'; ${line}; fi\nexit 1\n`);
	chmodSync(git, 0o755);
	return { ...box.env, PATH: `${dirname(git)}:${box.env.PATH}` };
}

void test("a message sent in Claude while a transfer is running is kept, and OMO's turns go to a second session", (t) => {
	const box = sandbox(t);
	const { log, path, claudePath } = start(box);
	transfer(path, { env: box.env, version });
	log.user("newer in OMO");
	log.save(box);
	const turn = box.write("turn.jsonl", CLAUDE_TURN);
	const env = duringTransfer(box, `cat '${turn}' >> '${claudePath}'`);
	const run = spawnSync(process.execPath, [CLI, "continue", "--no-open"], { env, cwd: box.project, encoding: "utf8" });
	assert.equal(run.status, 0, run.stderr);
	assert.ok(existsSync(join(box.root, "ran")));
	assert.ok(read(claudePath).endsWith(CLAUDE_TURN));
	const second = transfer(path, { env: box.env, version });
	assert.deepEqual([second.outcome, second.continuedElsewhere], ["unchanged", SESSION_ID]);
	assert.match(read(second.path), /newer in OMO/);
	assert.deepEqual(readdirSync(dirname(claudePath)).filter((name) => name !== "memory" && !name.endsWith(".jsonl")), []);
});

void test("a session Claude has open is not replaced under it", (t) => {
	const box = sandbox(t);
	const { log, path, claudePath } = start(box);
	transfer(path, { env: box.env, version });
	const before = read(claudePath);
	box.write(`claude/sessions/${process.pid}.json`, JSON.stringify({ pid: process.pid, sessionId: SESSION_ID }));
	log.user("newer in OMO");
	log.save(box);
	assert.equal(transfer(path, { env: box.env, version }).outcome, "branched");
	assert.equal(read(claudePath), before);
	assert.equal(removeTransferred(claudePath, box.env), false);
	assert.ok(existsSync(claudePath));
});

void test("a second session is never written over a file that did not come from OMO", (t) => {
	const box = sandbox(t);
	const { log, path, claudePath } = start(box);
	transfer(path, { env: box.env, version });
	appendFileSync(claudePath, CLAUDE_TURN);
	log.user("newer in OMO");
	log.save(box);
	const second = transfer(path, { env: box.env, version });
	writeFileSync(second.path, CLAUDE_TURN);
	const third = transfer(path, { env: box.env, version });
	assert.notEqual(third.path, second.path);
	assert.equal(read(second.path), CLAUDE_TURN);
	assert.match(read(third.path), /newer in OMO/);
});

void test("when two sessions start at once, the newest OMO turn wins", async (t) => {
	const box = sandbox(t);
	const { log, path, claudePath } = start(box);
	log.user("final turn");
	const line = box.write("line.jsonl", `${JSON.stringify(log.entries.at(-1))}\n`);
	const done = join(box.root, "second-started");
	const env = duringTransfer(box, `cat '${line}' >> '${path}'; : > '${done}'; n=0; while [ ! -e '${claudePath}' ] && [ $n -lt 24 ]; do sleep 0.025; n=$((n+1)); done`);
	const input = JSON.stringify({ source: "startup", cwd: box.project });
	const first = spawn(process.execPath, [CLI, "hook", "session-start"], { env });
	const firstExit = new Promise((finish) => first.on("exit", finish));
	first.stdin.end(input);
	while (!existsSync(done)) await new Promise((tick) => setTimeout(tick, 5));
	const second = spawnSync(process.execPath, [CLI, "hook", "session-start"], { env: box.env, input, encoding: "utf8" });
	assert.equal(second.status, 0, second.stderr);
	await firstExit;
	syncProject(box.project, { env: box.env });
	assert.match(read(claudePath), /final turn/);
	assert.equal(readTransferred(claudePath)?.mark.omoBytes, readFileSync(path).length);
});

void test("a lock left by a process that died does not block the next one", (t) => {
	const box = sandbox(t);
	const dead = spawnSync(process.execPath, ["-e", ""]).pid;
	const lock = box.write("x.lock", String(dead));
	assert.equal(withLock(lock, () => "ran"), "ran");
	assert.equal(existsSync(lock), false);
});

void test("a changed goal, todo list or context size is picked up without a new message", (t) => {
	const box = sandbox(t);
	const { log, path, claudePath } = start(box);
	log.claude([call("big")]);
	log.result("big", "x".repeat(700_000));
	log.save(box);
	transfer(path, { env: box.env, version });
	const small = transfer(path, { env: box.env, version, contextBudget: 150_000 });
	assert.deepEqual([small.outcome, small.stats?.movedToolResults], ["updated", 1]);
	assert.equal(transfer(path, { env: box.env, version }).outcome, "unchanged");
	log.add("custom", { customType: "senpi.todo-state", data: { phases: [{ name: "P", tasks: [{ content: "later", status: "pending" }] }] } });
	log.save(box);
	box.write(join(dirname(path).slice(box.root.length + 1), "extensions", "goal", `${SESSION_ID}.json`), JSON.stringify({ goal: { objective: "ship", status: "active" } }));
	syncProject(box.project, { env: box.env });
	const mark = readTransferred(claudePath)?.mark;
	assert.deepEqual([mark?.todos[0]?.content, mark?.goal?.objective], ["later", "ship"]);
});

void test("a subagent's large output is saved where its transcript says it is", (t) => {
	const box = sandbox(t);
	const { path } = start(box);
	const child = new OmoLog(box.project, "01a2aa39-0000-7e33-a040-f792aa0e59e9");
	child.user("task");
	child.claude([call("big")]);
	child.result("big", `${"x".repeat(700_000)}end`);
	box.write("omo/senpi-task/tasks/st_1.json", JSON.stringify({ task_id: "st_1", parent_session_id: SESSION_ID }));
	box.write("omo/senpi-task/children/st_1/sessions/st_1/a.jsonl", child.text());
	const result = transfer(path, { env: box.env, version, contextBudget: 150_000 });
	const transcript = read(join(result.path.replace(/\.jsonl$/, ""), "subagents", "agent-st1.jsonl"));
	const saved = /saved to: ([^\\]+)/.exec(transcript)?.[1] ?? "";
	assert.ok(read(saved).endsWith("end"));
});

void test("a session whose last message is huge still counts as recent", (t) => {
	const box = sandbox(t);
	const log = new OmoLog(box.project);
	log.user("long ago");
	for (const entry of log.entries) entry.timestamp = "2026-01-01T00:00:00.000Z";
	log.user("y".repeat(900_000));
	log.save(box);
	const [info] = listSessions({ cwd: box.project, env: box.env });
	assert.ok(Date.now() - (info?.lastActivityMs ?? 0) < 2 * 3_600_000);
	assert.match(onSessionStart({ source: "startup", cwd: box.project }, box.env).systemMessage ?? "", /long ago/);
});

void test("continuing straight from the shell brings the project memory too", (t) => {
	const box = sandbox(t);
	const { path } = start(box);
	remember(box, "notes/setup.md", "note");
	const run = spawnSync(process.execPath, [CLI, "continue", "--no-open"], { env: box.env, cwd: box.project, encoding: "utf8" });
	assert.equal(run.status, 0, run.stderr);
	const copy = join(memoryDir(box.project, box.env), "omo", "notes", "setup.md");
	assert.equal(read(copy), "note");
	removeMemory(memoryDir(box.project, box.env));
	const target = transfer(path, { env: box.env, version }).path;
	onSessionStart({ source: "resume", cwd: box.project, transcript_path: target }, box.env);
	assert.equal(read(copy), "note");
});

function linkedMemory(t: TestContext, linkAt: "omo" | "memory"): { box: Sandbox; note: string; memory: string } {
	const box = sandbox(t);
	const note = remember(box, "notes/build.md", "original");
	const memory = memoryDir(box.project, box.env);
	const link = linkAt === "omo" ? join(memory, "omo") : memory;
	mkdirSync(dirname(link), { recursive: true });
	symlinkSync(resolve(dirname(note), ".."), link);
	return { box, note, memory };
}

for (const linkAt of ["omo", "memory"] as const) {
	void test(`a link from Claude's ${linkAt} folder into OMO's memory never lets a sync or purge touch it`, (t) => {
		const { box, note, memory } = linkedMemory(t, linkAt);
		assert.throws(() => syncMemory(box.project, box.env), /no memory was copied/);
		removeMemory(memory);
		assert.equal(read(note), "original");
		assert.deepEqual(readdirSync(resolve(dirname(note), "..")), ["notes"]);
	});
}

void test("a note that was already there stays the user's, even when OMO has the same text", (t) => {
	const box = sandbox(t);
	remember(box, "notes/a.md", "same");
	const memory = memoryDir(box.project, box.env);
	const mine = join(memory, "omo", "notes", "a.md");
	mkdirSync(dirname(mine), { recursive: true });
	writeFileSync(mine, "same");
	assert.deepEqual(syncMemory(box.project, box.env)?.keptEdits, ["notes/a.md"]);
	removeMemory(memory);
	assert.equal(read(mine), "same");
});

function withClaudeStub(box: Sandbox): NodeJS.ProcessEnv {
	const program = `#!${process.execPath}
const fs = require("node:fs");
const file = process.env.CLAUDE_CONFIG_DIR + "/.claude.json";
const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
config.mcpServers ??= {};
const [, action, , , name] = process.argv.slice(2);
if (action === "add-json") config.mcpServers[name] = JSON.parse(fs.readFileSync(0, "utf8"));
else delete config.mcpServers[name];
fs.writeFileSync(file, JSON.stringify(config));
`;
	chmodSync(box.write("stub/claude", program), 0o755);
	return { ...box.env, PATH: `${join(box.root, "stub")}:${box.env.PATH}` };
}

void test("purge leaves a rules file and an MCP server the user wrote or changed", (t) => {
	const box = sandbox(t);
	const env = withClaudeStub(box);
	const rule = box.write("claude/rules/omo-instructions.md", "My rule");
	assert.deepEqual(removeSettings(env), { servers: [], ruleFile: false });
	assert.equal(read(rule), "My rule");

	box.write("omo/agent/AGENTS.md", "## New\nrule\n");
	box.write("omo/agent/mcp.json", JSON.stringify({ mcpServers: { demo: { command: "old" }, same: { command: "x" } } }));
	const { added, failed } = applySettings(planSettings(env), env);
	assert.deepEqual([added, failed.map((failure) => failure.name)], [["demo", "same"], [rule]]);
	assert.equal(read(rule), "My rule");

	const config = join(box.root, "claude", ".claude.json");
	const stored = JSON.parse(read(config));
	stored.mcpServers.demo = { type: "stdio", command: "replacement", args: [] };
	writeFileSync(config, JSON.stringify(stored));
	assert.deepEqual(removeSettings(env).servers, ["same"]);
	assert.deepEqual(JSON.parse(read(config)).mcpServers, { demo: stored.mcpServers.demo });
});

void test("a turn or a whole Claude session that arrives just before a purge deletes the file is put back", (t) => {
	const box = sandbox(t);
	const { path, claudePath } = start(box);
	transfer(path, { env: box.env, version });
	appendFileSync(claudePath, CLAUDE_TURN);
	const continued = read(claudePath);
	for (const content of [continued, CLAUDE_TURN]) {
		writeFileSync(claudePath, content);
		assert.equal(removeTranscript(claudePath), false);
		assert.equal(read(claudePath), content);
	}
});

void test("purge removes only transcripts nobody continued", (t) => {
	const box = sandbox(t);
	const { log, path, claudePath } = start(box);
	log.claude([say("x")]);
	log.save(box);
	transfer(path, { env: box.env, version });
	assert.equal(removeTransferred(claudePath, box.env), true);
	assert.equal(existsSync(claudePath), false);
	transfer(path, { env: box.env, version });
	appendFileSync(claudePath, CLAUDE_TURN);
	assert.equal(removeTransferred(claudePath, box.env), false);
	assert.ok(read(claudePath).endsWith(CLAUDE_TURN));
});

void test("a token OMO keeps in a file is read when Claude connects and never enters Claude's configuration", (t) => {
	const box = sandbox(t);
	const env = withClaudeStub(box);
	const token = box.write("omo/agent/token", "s3cret\n");
	const headers = { "X-Plain": "a", Authorization: { $concat: ["Bearer ", { $file: "token" }] } };
	box.write("omo/agent/mcp.json", JSON.stringify({ mcpServers: { bop: { url: "https://example.test/mcp", headers }, local: { command: "x", env: { KEY: { $env: "KEY" } } } } }));
	const plan = planSettings(env);
	assert.deepEqual(plan.unsupported.map((server) => server.name), ["local"]);
	applySettings(plan, env);
	const config = read(join(box.root, "claude", ".claude.json"));
	assert.doesNotMatch(config, /s3cret/);
	const { bop } = JSON.parse(config).mcpServers;
	assert.deepEqual(bop.headers, { "X-Plain": "a" });
	const connect = (): ReturnType<typeof spawnSync> => spawnSync("sh", ["-c", bop.headersHelper], { env: { ...env, PATH: `${dirname(process.execPath)}:${env.PATH}` }, encoding: "utf8" });
	assert.deepEqual(JSON.parse(String(connect().stdout)), { Authorization: "Bearer s3cret" });
	chmodSync(token, 0o666);
	const refused = connect();
	assert.notEqual(refused.status, 0);
	assert.doesNotMatch(`${refused.stdout}${refused.stderr}`, /s3cret/);
});

/** Follows parent links from the last conversation record, as Claude Code does when it resumes. */
function resumable(path: string): string[] {
	const records = read(path).split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((record) => record.uuid);
	const byId = new Map(records.map((record) => [record.uuid, record]));
	const chain: string[] = [];
	for (let record = records.at(-1); record; record = byId.get(record.parentUuid)) chain.unshift(JSON.stringify(record.message?.content ?? record.subtype));
	return chain;
}

void test("an update only ever adds to the file, also when a compaction rewrote the conversation", (t) => {
	const box = sandbox(t);
	const { log, path, claudePath } = start(box);
	const kept = log.user("kept");
	log.save(box);
	transfer(path, { env: box.env, version });
	const first = read(claudePath);
	log.claude([say("more")]);
	log.save(box);
	transfer(path, { env: box.env, version });
	const second = read(claudePath);
	assert.ok(second.startsWith(first));
	assert.equal(second.split('"content":"kept"').length, 2);
	log.compact("summary", kept);
	log.user("after");
	log.save(box);
	transfer(path, { env: box.env, version });
	assert.ok(read(claudePath).startsWith(second));
	const chain = resumable(claudePath);
	assert.equal(chain[0], '"compact_boundary"');
	assert.match(chain[1] ?? "", /summary/);
	assert.deepEqual(chain.slice(2), ['"kept"', '[{"type":"text","text":"more"}]', '"after"']);
});

void test("after a race is undone, the next transfer still leads to OMO's newer turns", (t) => {
	const box = sandbox(t);
	const { log, path, claudePath } = start(box);
	transfer(path, { env: box.env, version });
	const before = readTransferred(claudePath)?.mark;
	assert.ok(before);
	log.user("newer in OMO");
	log.save(box);
	transfer(path, { env: box.env, version });
	appendFileSync(claudePath, CLAUDE_TURN);
	returnToClaudeTurn(claudePath, [CLAUDE_TURN], before);
	for (const outcome of ["branched", "unchanged"]) {
		const result = transfer(path, { env: box.env, version });
		assert.deepEqual([result.outcome, result.continuedElsewhere], [outcome, SESSION_ID]);
		assert.match(read(result.path), /newer in OMO/);
	}
});

void test("no call id is used twice in a file, however often the conversation was added", (t) => {
	const box = sandbox(t);
	const { log, path, claudePath } = start(box);
	log.claude([call("a")]);
	log.result("a", "x".repeat(700_000));
	log.save(box);
	for (const contextBudget of [800_000, 150_000, 800_000]) transfer(path, { env: box.env, version, contextBudget });
	const ids = [...read(claudePath).matchAll(/"type":"tool_use","id":"([^"]+)"/g)].map((match) => match[1]);
	assert.equal(ids.length, 3);
	assert.equal(new Set(ids).size, 3);
});

void test("a Claude session that appears under the same name during a transfer is left alone", (t) => {
	const box = sandbox(t);
	const { claudePath } = start(box);
	const own = box.write("own.jsonl", CLAUDE_TURN);
	const env = duringTransfer(box, `cp '${own}' '${claudePath}'`);
	const run = spawnSync(process.execPath, [CLI, "continue", "--no-open"], { env, cwd: box.project, encoding: "utf8" });
	assert.equal(run.status, 0, run.stderr);
	assert.equal(read(claudePath), CLAUDE_TURN);
});

void test("a dead lock is cleared by one process at a time", (t) => {
	const box = sandbox(t);
	const dead = String(spawnSync(process.execPath, ["-e", ""]).pid);
	const lock = box.write("x.lock", dead);
	box.write("x.lock.clearing", "1");
	assert.throws(() => withLock(lock, () => "ran", 50), /still working/);
	assert.equal(read(lock), dead);
});

void test("a busy session or memory does not hold up the start of Claude Code or the other sessions", (t) => {
	const box = sandbox(t);
	const { claudePath } = start(box);
	remember(box, "notes/a.md", "x");
	const other = new OmoLog(box.project, "01a2aa39-3333-7e33-a040-f792aa0e59e9");
	other.user("other");
	other.save(box);
	for (const lock of [join(dirname(claudePath), `.${SESSION_ID}.claude-mods.lock`), join(memoryDir(box.project, box.env), ".claude-mods.lock")]) box.write(lock.slice(box.root.length + 1), String(process.pid));
	const began = Date.now();
	const output = onSessionStart({ source: "startup", cwd: box.project }, box.env);
	assert.ok(Date.now() - began < 6_000);
	assert.match(output.systemMessage ?? "", /"other".*\n.*2 things could not be brought over/);
});

void test("a memory index that links into OMO is not written through", (t) => {
	const box = sandbox(t);
	const note = remember(box, "notes/a.md", "original");
	const memory = memoryDir(box.project, box.env);
	mkdirSync(memory, { recursive: true });
	symlinkSync(note, join(memory, "MEMORY.md"));
	assert.throws(() => syncMemory(box.project, box.env), /leads into OMO/);
	assert.equal(read(note), "original");
});

void test("resuming still briefs Claude after OMO's file is gone or its memory cannot be copied", (t) => {
	const { box } = linkedMemory(t, "omo");
	const { path } = start(box);
	const target = transfer(path, { env: box.env, version }).path;
	rmSync(path);
	const output = onSessionStart({ source: "resume", cwd: box.project, transcript_path: target }, box.env);
	assert.match(output.hookSpecificOutput?.additionalContext ?? "", /<omo-handoff>/);
	assert.match(output.systemMessage ?? "", /memory was not copied/);
});
