import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { projectFolder, readTransferred } from "../src/claude.ts";
import { handoffNote, onSessionStart, syncProject } from "../src/handoff.ts";
import { isRecord, type Json, parseJson } from "../src/json.ts";
import { listSessions, promptTitle } from "../src/omo.ts";
import { transfer } from "../src/transfer.ts";
import { call, OmoLog, type Sandbox, sandbox, say, SESSION_ID } from "./fixture.ts";

const version = "2.1.356";
const records = (path: string): Json[] => readFileSync(path, "utf8").trim().split("\n").map((line) => parseJson(line) ?? {});
const sent = (path: string): unknown[] => records(path).flatMap((record) => (isRecord(record.message) ? [record.message.content] : []));
const hash = (path: string): string => createHash("sha256").update(readFileSync(path)).digest("hex");

function conversation(box: Sandbox): { log: OmoLog; path: string } {
	const log = new OmoLog(box.project);
	log.user("first prompt");
	log.claude([say("first reply")]);
	return { log, path: log.save(box) };
}

function claudeReplies(path: string): void {
	appendFileSync(path, `${JSON.stringify({ type: "user", message: { role: "user", content: "asked in Claude" }, uuid: "u" })}\n`);
}

void test("a session keeps its id and lands in the folder Claude Code looks in, and OMO's file is untouched", (t) => {
	const box = sandbox(t);
	const { path } = conversation(box);
	const before = hash(path);
	const result = transfer(path, { env: box.env, version });
	assert.equal(result.outcome, "created");
	assert.equal(result.sessionId, SESSION_ID);
	assert.equal(result.path, join(box.root, "claude", "projects", box.project.replace(/[^a-zA-Z0-9]/g, "-"), `${SESSION_ID}.jsonl`));
	assert.deepEqual(sent(result.path), ["first prompt", [{ type: "text", text: "first reply" }]]);
	assert.equal(hash(path), before);
	assert.equal(statSync(result.path).mode & 0o077, 0);
});

void test("folder names match Claude Code's, including the hash it adds to very long paths", () => {
	const long = `/private/tmp/cmods.2m3Dhq/${"a".repeat(90)}/${"b".repeat(90)}/한글 폴더.x`;
	assert.equal(projectFolder(long), `-private-tmp-cmods-2m3Dhq-${"a".repeat(90)}-${"b".repeat(83)}-k4o49`);
	assert.equal(projectFolder("/no/such/교회 통역_앱.v2".normalize("NFD")), "-no-such---------v2");
});

void test("running it again changes nothing, and new OMO turns are added", (t) => {
	const box = sandbox(t);
	const { log, path } = conversation(box);
	const first = transfer(path, { env: box.env, version });
	const written = hash(first.path);
	log.add("custom", { customType: "session-lifecycle", data: {} });
	log.save(box);
	assert.equal(transfer(path, { env: box.env, version }).outcome, "unchanged");
	assert.equal(hash(first.path), written);
	log.user("second prompt");
	log.save(box);
	assert.equal(transfer(path, { env: box.env, version }).outcome, "updated");
	assert.equal(sent(first.path).at(-1), "second prompt");
});

void test("when both tools moved on, Claude's conversation is kept and OMO's opens as a second session", (t) => {
	const box = sandbox(t);
	const { log, path } = conversation(box);
	const first = transfer(path, { env: box.env, version });
	claudeReplies(first.path);
	const mine = hash(first.path);
	assert.equal(transfer(path, { env: box.env, version }).outcome, "unchanged");
	log.user("newer in OMO");
	log.save(box);
	const second = transfer(path, { env: box.env, version });
	assert.equal(second.outcome, "branched");
	assert.equal(second.continuedElsewhere, SESSION_ID);
	assert.notEqual(second.sessionId, SESSION_ID);
	assert.equal(sent(second.path).at(-1), "newer in OMO");
	assert.equal(hash(first.path), mine);
	const again = transfer(path, { env: box.env, version });
	assert.deepEqual([again.outcome, again.sessionId], ["unchanged", second.sessionId]);
});

void test("records Claude Code adds by merely opening a session do not count as continuing it", (t) => {
	const box = sandbox(t);
	const { path } = conversation(box);
	const { path: target } = transfer(path, { env: box.env, version });
	appendFileSync(target, `${JSON.stringify({ type: "mode", mode: "normal" })}\n`);
	assert.equal(readTransferred(target)?.continued, false);
	claudeReplies(target);
	assert.equal(readTransferred(target)?.continued, true);
});

void test("a transcript that did not come from OMO is never overwritten", (t) => {
	const box = sandbox(t);
	const { path } = conversation(box);
	const target = join("claude", "projects", projectFolder(box.project), `${SESSION_ID}.jsonl`);
	const own = box.write(target, "{\"type\":\"user\"}\n");
	assert.throws(() => transfer(path, { env: box.env, version }), /did not come from OMO/);
	assert.equal(readFileSync(own, "utf8"), "{\"type\":\"user\"}\n");
});

void test("a file cut off mid-write still transfers, and the damage is reported", (t) => {
	const box = sandbox(t);
	const { path } = conversation(box);
	appendFileSync(path, "{\"type\":\"message\",\"id\":\"zz\",\"mess");
	const result = transfer(path, { env: box.env, version });
	assert.equal(result.unreadableLines, 1);
	assert.equal(sent(result.path).length, 2);
});

void test("only the branch OMO would continue from is sent, and what stayed behind is counted", (t) => {
	const box = sandbox(t);
	const log = new OmoLog(box.project);
	const root = log.user("root");
	log.user("left behind");
	log.from(root).user("current");
	const result = transfer(log.save(box), { env: box.env, version });
	assert.deepEqual(sent(result.path), ["root", "current"]);
	assert.equal(result.messagesOnOtherBranches, 1);
});

void test("a moved project continues in its new folder", (t) => {
	const box = sandbox(t);
	const log = new OmoLog(join(box.root, "gone"));
	log.user("q");
	const result = transfer(log.save(box), { env: box.env, version, into: box.project });
	assert.equal(result.cwd, box.project);
	assert.ok(records(result.path).filter((record) => record.cwd).every((record) => record.cwd === box.project));
});

void test("subagent transcripts come along as subagents of the session", (t) => {
	const box = sandbox(t);
	const { path } = conversation(box);
	const child = new OmoLog(box.project, "01a2aa39-0000-7e33-a040-f792aa0e59e9");
	child.user("child task");
	child.claude([call("x")]);
	box.write("omo/senpi-task/tasks/st_1.json", JSON.stringify({ task_id: "st_1", parent_session_id: SESSION_ID, agent_type: "explore", task_summary: "look around" }));
	box.write("omo/senpi-task/children/st_1/sessions/st_1/a.jsonl", child.text());
	const result = transfer(path, { env: box.env, version });
	assert.equal(result.children, 1);
	const base = join(result.path.replace(/\.jsonl$/, ""), "subagents", "agent-st1");
	assert.deepEqual(parseJson(readFileSync(`${base}.meta.json`, "utf8")), { agentType: "explore", description: "look around" });
	const lines = records(`${base}.jsonl`);
	assert.equal(lines.length, 3);
	assert.ok(lines.every((line) => line.isSidechain === true && line.agentId === "st1" && line.sessionId === SESSION_ID));
});

void test("opening Claude Code in the folder makes its OMO sessions ready and says so", (t) => {
	const box = sandbox(t);
	const { log } = conversation(box);
	log.add("session_info", { name: "Fix the login" });
	log.save(box);
	const other = new OmoLog(join(box.root, "elsewhere"), "01a2aa39-1111-7e33-a040-f792aa0e59e9");
	other.user("not here");
	other.save(box);
	const output = onSessionStart({ source: "startup", cwd: box.project }, box.env);
	assert.match(output.systemMessage ?? "", /^OMO: "Fix the login" \(1h ago\) is ready here\. Type \/resume to continue it\.$/);
	assert.deepEqual(listSessions({ cwd: box.project, env: box.env }).map((info) => info.id), [SESSION_ID]);
	assert.deepEqual(onSessionStart({ source: "startup", cwd: box.root }, box.env), {});
	assert.deepEqual(onSessionStart({ source: "compact", cwd: box.project }, box.env), {});
});

void test("one unreadable session does not stop the others", (t) => {
	const box = sandbox(t);
	const { path } = conversation(box);
	const other = new OmoLog(box.project, "01a2aa39-2222-7e33-a040-f792aa0e59e9");
	other.user("fine");
	other.save(box);
	box.write(join("claude", "projects", projectFolder(box.project), `${SESSION_ID}.jsonl`), "mine\n");
	const { ready, problems } = syncProject(box.project, { env: box.env });
	assert.deepEqual(ready.map((info) => info.id), [other.id]);
	assert.equal(problems.length, 1);
	assert.ok(existsSync(path));
});

void test("two folders OMO stores under one name do not see each other's sessions", (t) => {
	const box = sandbox(t);
	for (const [index, name] of ["a-b", "a/b"].entries()) {
		const log = new OmoLog(join(box.root, name), `01a2aa39-000${index}-7e33-a040-f792aa0e59e9`);
		log.user(name);
		log.save(box);
	}
	for (const name of ["a-b", "a/b"]) assert.deepEqual(listSessions({ cwd: join(box.root, name), env: box.env }).map((info) => info.firstPrompt), [name]);
});

void test("a session started through a symlinked folder is found from the real one", (t) => {
	const box = sandbox(t);
	const link = join(box.root, "link");
	symlinkSync(box.project, link);
	const log = new OmoLog(link);
	log.user("q");
	log.save(box);
	assert.equal(listSessions({ cwd: link, env: box.env }).length, 1);
	assert.equal(listSessions({ cwd: box.project, env: box.env }).length, 1);
});

void test("resuming briefs Claude once with open todos and the goal", (t) => {
	const box = sandbox(t);
	const { log, path } = conversation(box);
	const tasks = [{ content: "done thing", status: "completed" }, { content: "write docs", status: "in_progress" }];
	log.add("custom", { customType: "senpi.todo-state", data: { schema: "v2", phases: [{ name: "Build", tasks }] } });
	log.save(box);
	box.write(join("omo", "agent", "sessions", path.split("/").at(-2) ?? "", "extensions", "goal", `${SESSION_ID}.json`), JSON.stringify({ goal: { objective: "ship it", status: "active" } }));
	const { path: target } = transfer(path, { env: box.env, version });
	const output = onSessionStart({ source: "resume", transcript_path: target }, box.env);
	assert.equal(output.systemMessage, "Continuing your OMO session with 1 open todo and an active goal.");
	const note = output.hookSpecificOutput?.additionalContext ?? "";
	assert.match(note, /\[in_progress\] write docs \(Build\)/);
	assert.match(note, /still active: ship it/);
	assert.doesNotMatch(note, /done thing/);
	claudeReplies(target);
	assert.deepEqual(onSessionStart({ source: "resume", transcript_path: target }, box.env), {});
	const own = box.write("claude/projects/x/own.jsonl", "{\"type\":\"user\"}\n");
	assert.deepEqual(onSessionStart({ source: "resume", transcript_path: own }, box.env), {});
	const mark = { v: 1, generation: 0, omoCwd: "", omoPath: "", omoId: "", omoBytes: 0, extras: "", contextBudget: 0, head: "", todos: [], goal: { objective: "old", status: "complete" }, model: undefined } as const;
	assert.doesNotMatch(handoffNote({ ...mark, todos: [] }), /old/);
});

void test("titles show the request, not the skill text OMO wraps around it", () => {
	const wrapped = "The user explicitly invoked the \"x\" skill.\n<skill-instruction>\nlong\n</skill-instruction>\n<user-request>\n버그 고쳐줘\n<tx-mode>\n</tx-mode></user-request>";
	assert.equal(promptTitle(wrapped), "버그 고쳐줘");
	assert.equal(promptTitle("plain\nmore"), "plain");
	assert.equal(promptTitle(""), "untitled");
});

void test("a session file without a conversation is not listed", (t) => {
	const box = sandbox(t);
	const log = new OmoLog(box.project);
	log.add("custom", { customType: "x" });
	const path = log.save(box);
	assert.deepEqual(listSessions({ cwd: box.project, env: box.env }), []);
	writeFileSync(path, "garbage\n");
	assert.deepEqual(listSessions({ cwd: box.project, env: box.env }), []);
});
