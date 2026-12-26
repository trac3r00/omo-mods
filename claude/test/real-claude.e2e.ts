/** Runs the installed Claude Code against a local stand-in for its API: no sign-in, no usage, no network. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { readTransferred, returnToClaudeTurn } from "../src/claude.ts";
import { isRecord, type Json, parseJson } from "../src/json.ts";
import { transfer } from "../src/transfer.ts";
import { call, OmoLog, PNG, type Sandbox, sandbox, say, SESSION_ID } from "./fixture.ts";

const ROOT = resolve(import.meta.dirname, "..");

interface Run {
	code: number;
	output: string;
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv, cwd = ROOT): Promise<Run> {
	return new Promise((done) => {
		const child = execFile(command, args, { env, cwd, timeout: 60_000 }, (error, stdout, stderr) => done({ code: error ? 1 : 0, output: stdout + stderr }));
		child.stdin?.end();
	});
}

function reply(response: ServerResponse, body: Json, content: Json): void {
	const isTool = content.type === "tool_use";
	const message = { id: `msg_${Math.random()}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
	const delta = isTool ? { type: "input_json_delta", partial_json: JSON.stringify(content.input) } : { type: "text_delta", text: content.text };
	const events: Json[] = [
		{ type: "message_start", message },
		{ type: "content_block_start", index: 0, content_block: isTool ? { ...content, input: {} } : { type: "text", text: "" } },
		{ type: "content_block_delta", index: 0, delta },
		{ type: "content_block_stop", index: 0 },
		{ type: "message_delta", delta: { stop_reason: isTool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } },
		{ type: "message_stop" },
	];
	response.writeHead(200, { "content-type": "text/event-stream" });
	response.end(events.map((event) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
}

async function bodyOf(request: IncomingMessage): Promise<Json> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk);
	return parseJson(Buffer.concat(chunks).toString("utf8")) ?? {};
}

async function fakeApi(t: TestContext, box: Sandbox, script: Json[] = []): Promise<Json[]> {
	const requests: Json[] = [];
	const respond = async (request: IncomingMessage, response: ServerResponse) => {
		const body = await bodyOf(request);
		if (!request.url?.startsWith("/v1/messages") || request.url.includes("count_tokens")) return void response.end("{}");
		requests.push(body);
		reply(response, body, script.shift() ?? say("OK"));
	};
	const server = createServer((request, response) => {
		void respond(request, response).catch((error: Error) => response.destroy(error));
	});
	await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
	t.after(() => server.close());
	const { port } = server.address() as AddressInfo;
	Object.assign(box.env, { ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, ANTHROPIC_API_KEY: "test", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1" });
	return requests;
}

const messagesOf = (request: Json | undefined): Json[] => (Array.isArray(request?.messages) ? request.messages.filter(isRecord) : []);

async function ourPlugins(box: Sandbox): Promise<unknown[]> {
	const list: Json[] = JSON.parse((await run("claude", ["plugin", "list", "--json"], box.env)).output);
	return list.map((plugin) => plugin.id).filter((id) => String(id).startsWith("mods@"));
}

function omoSession(box: Sandbox): OmoLog {
	const log = new OmoLog(box.project);
	log.user("dropped by compaction");
	const kept = log.user("고쳐줘");
	log.gpt([{ type: "thinking", thinking: "plan", thinkingSignature: "gpt" }, call("call_1|fc_1", "eval", { code: "1" })]);
	log.result("call_1|fc_1", [say("out"), { type: "image", data: PNG, mimeType: "image/png" }]);
	log.compact("what happened", kept);
	log.gpt([say("done")]);
	log.add("custom", { customType: "senpi.todo-state", data: { phases: [{ name: "Build", tasks: [{ content: "write docs", status: "pending" }] }] } });
	return log;
}

void test("install, continue an OMO session, keep talking, uninstall", async (t) => {
	const box = sandbox(t);
	const requests = await fakeApi(t, box);
	const before = JSON.stringify({ model: "claude-opus-5-6", permissions: { allow: ["Read"] } });
	const settings = box.write("claude/settings.json", before);
	const omoFile = omoSession(box).save(box);
	const original = readFileSync(omoFile, "utf8");

	const installed = await run("./install.sh", [], box.env);
	assert.equal(installed.code, 0, installed.output);
	const command = join(box.root, "bin", "claude-mods");
	assert.equal(readlinkSync(command), join(ROOT, "bin", "claude-mods"));
	const link = join(box.root, "claude", "skills", "mods");
	assert.ok(lstatSync(link).isSymbolicLink());
	assert.equal(existsSync(join(box.root, "claude", "plugins", "cache")), false);
	const again = await run("./install.sh", [], box.env);
	assert.equal(again.code, 0, again.output);
	const healthy = await run(command, ["status"], { ...box.env, PATH: `${join(box.root, "bin")}:${box.env.PATH}` });
	assert.equal(healthy.code, 0, healthy.output);

	const fresh = await run("claude", ["-p", "hello"], box.env, box.project);
	assert.equal(fresh.code, 0, fresh.output);
	const listing = JSON.stringify(requests.at(-1));
	for (const name of readdirSync(join(ROOT, "skills"))) {
		const source = readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8");
		if (!/^disable-model-invocation: true$/m.test(source)) assert.ok(listing.includes(`mods:${name}`), `${name} is not offered to Claude`);
	}

	const resumed = await run("claude", ["-p", "continue please", "--resume", SESSION_ID], box.env, box.project);
	assert.equal(resumed.code, 0, resumed.output);
	const request = requests.at(-1);
	assert.equal(request?.model, "claude-opus-5-6");
	const [first, ...rest] = messagesOf(request).filter((message) => message.role !== "system");
	const opening = JSON.stringify(first?.content);
	assert.match(opening, /<summary>\\nwhat happened\\n<\/summary>/);
	assert.match(opening, /고쳐줘/);
	assert.doesNotMatch(JSON.stringify(request?.messages), /dropped by compaction/);
	assert.deepEqual(rest[0]?.content, [{ type: "text", text: "plan" }, { type: "tool_use", id: "call_1_fc_1", name: "eval", input: { code: "1" } }]);
	const [result] = Array.isArray(rest[1]?.content) ? rest[1].content : [];
	assert.deepEqual(result?.content, [{ type: "text", text: "out" }, { type: "image", source: { type: "base64", media_type: "image/png", data: PNG } }]);
	assert.equal(result?.tool_use_id, "call_1_fc_1");
	const all = JSON.stringify(request?.messages);
	assert.match(all, /<omo-handoff>/);
	assert.match(all, /\[pending\] write docs \(Build\)/);
	assert.match(all, /continue please/);

	const second = await run("claude", ["-p", "and again", "--resume", SESSION_ID], box.env, box.project);
	assert.equal(second.code, 0, second.output);
	const later = JSON.stringify(requests.at(-1)?.messages);
	assert.match(later, /continue please/);
	assert.equal(later.split("<omo-handoff>").length, 2);
	assert.equal(readFileSync(omoFile, "utf8"), original);

	const removed = await run("./uninstall.sh", ["--purge"], box.env);
	assert.equal(removed.code, 0, removed.output);
	assert.match(removed.output, /Kept 1 sessions you continued/);
	assert.equal(existsSync(command), false);
	assert.deepEqual(await ourPlugins(box), []);
	assert.equal(readFileSync(settings, "utf8"), before);
	assert.deepEqual(readdirSync(join(box.root, "claude", "skills")), []);
	assert.equal((await run("./uninstall.sh", [], box.env)).code, 0);
});

void test("after Claude edits a file it is told about leftovers it just added", async (t) => {
	const box = sandbox(t);
	const file = join(box.project, "a.ts");
	const content = ["try { a() } catch", " {}\n"].join("");
	const requests = await fakeApi(t, box, [{ type: "tool_use", id: "toolu_1", name: "Write", input: { file_path: file, content } }]);
	assert.equal((await run("./install.sh", [], box.env)).code, 0);
	const edited = await run("claude", ["-p", "write it", "--permission-mode", "acceptEdits"], box.env, box.project);
	assert.equal(edited.code, 0, edited.output);
	assert.equal(readFileSync(file, "utf8"), content);
	assert.match(JSON.stringify(requests.at(-1)?.messages), /claude-mods: 1 line this edit added to a\.ts/);
});

void test("Claude expands each installed skill into the request, including explicit-only commands", async (t) => {
	const box = sandbox(t);
	const requests = await fakeApi(t, box);
	assert.equal((await run("./install.sh", [], box.env)).code, 0);
	const names = readdirSync(join(ROOT, "skills"));
	assert.ok(names.length);
	for (let i = 0; i < names.length; i += 2) {
		const start = requests.length;
		const batch = names.slice(i, i + 2);
		const runs = await Promise.all(batch.map((name) => run("claude", ["-p", `/mods:${name} check-only`, "--no-session-persistence"], box.env, box.project)));
		for (const result of runs) assert.equal(result.code, 0, result.output);
		for (const name of batch) {
			const source = readFileSync(join(ROOT, "skills", name, "SKILL.md"), "utf8");
			const heading = source.match(/^# .+$/m)?.[0];
			assert.ok(heading && requests.slice(start).some((req) => textOf(req).includes(heading)), `not expanded: ${name}`);
		}
	}
});

void test("a taken command name stops the install before anything is registered", async (t) => {
	const box = sandbox(t);
	const mine = box.write("bin/claude-mods", "#!/bin/sh\necho mine\n");
	const refused = await run("./install.sh", [], box.env);
	assert.equal(refused.code, 1);
	assert.match(refused.output, /already exists and is not claude-mods/);
	assert.equal(readFileSync(mine, "utf8"), "#!/bin/sh\necho mine\n");
	assert.deepEqual(await ourPlugins(box), []);
	assert.equal((await run("./uninstall.sh", [], box.env)).code, 0);
	assert.ok(existsSync(mine));
});

void test("a plugin the user turned off, or a link to a deleted copy, is repaired by installing again", async (t) => {
	const box = sandbox(t);
	assert.equal((await run("./install.sh", [], box.env)).code, 0);
	assert.equal((await run("claude", ["plugin", "disable", "mods@skills-dir"], box.env)).code, 0);
	const status = await run(join(ROOT, "bin", "claude-mods"), ["status"], box.env);
	assert.match(status.output, /FAIL {2}Plugin: disabled; run .*install\.sh/);
	const link = join(box.root, "claude", "skills", "mods");
	rmSync(link);
	symlinkSync(join(box.root, "deleted"), link);
	const repaired = await run("./install.sh", [], box.env);
	assert.equal(repaired.code, 0, repaired.output);
	assert.equal(realpathSync(link), ROOT);
	assert.deepEqual(await ourPlugins(box), ["mods@skills-dir"]);
});

const textOf = (request: Json | undefined): string => JSON.stringify(messagesOf(request).filter((message) => message.role !== "system"));

void test("Claude Code continues from what was added last: new OMO turns, a new compaction, or its own turn", async (t) => {
	const box = sandbox(t);
	const requests = await fakeApi(t, box);
	const sync = (): Promise<Run> => run(join(ROOT, "bin", "claude-mods"), ["sync"], box.env, box.project);
	const resume = async (prompt: string): Promise<string> => {
		const result = await run("claude", ["-p", prompt, "--resume", SESSION_ID, "--no-session-persistence"], box.env, box.project);
		assert.equal(result.code, 0, result.output);
		return textOf(requests.at(-1));
	};
	const log = new OmoLog(box.project);
	log.user("first words");
	const kept = log.user("kept words");
	log.save(box);
	await sync();
	log.gpt([say("added reply")]);
	log.save(box);
	await sync();
	const extended = await resume("a");
	for (const part of ["first words", "kept words", "added reply"]) assert.equal(extended.split(part).length, 2, part);

	log.compact("the summary", kept);
	log.user("after compaction");
	log.save(box);
	await sync();
	const compacted = await resume("b");
	assert.doesNotMatch(compacted, /first words/);
	for (const part of ["the summary", "kept words", "added reply", "after compaction"]) assert.equal(compacted.split(part).length, 2, part);

	const [project = ""] = readdirSync(join(box.root, "claude", "projects"));
	const transcript = join(box.root, "claude", "projects", project, `${SESSION_ID}.jsonl`);
	const before = readFileSync(transcript, "utf8");
	assert.equal((await run("claude", ["-p", "typed in Claude", "--resume", SESSION_ID], box.env, box.project)).code, 0);
	const turns = readFileSync(transcript, "utf8").slice(before.length).split("\n").filter((line) => ["user", "assistant"].includes(String(parseJson(line)?.type)));
	log.user("raced in from OMO");
	const other = new OmoLog(box.project, "01a2aa39-4444-7e33-a040-f792aa0e59e9");
	other.entries.push(...log.entries);
	other.save(box);
	await sync();
	const raced = readFileSync(join(box.root, "claude", "projects", project, `${other.id}.jsonl`), "utf8").replaceAll(other.id, SESSION_ID);
	appendFileSync(transcript, raced);
	const mark = readTransferred(transcript)?.mark;
	assert.ok(mark);
	returnToClaudeTurn(transcript, turns, mark);
	const own = await resume("c");
	assert.match(own, /typed in Claude/);
	assert.doesNotMatch(own, /raced in from OMO/);
});

void test("a conversation added again without a compaction reaches Claude once, with its newest results", async (t) => {
	const box = sandbox(t);
	const requests = await fakeApi(t, box);
	const log = new OmoLog(box.project);
	log.user("first question");
	log.claude([say("FIRST REPLY")]);
	log.user("second question");
	log.claude([call("big")]);
	log.result("big", "x".repeat(700_000));
	const edited = log.claude([say("BEFORE EDIT"), call("pending")]);
	const path = log.save(box);
	const resume = async (): Promise<string> => {
		const result = await run("claude", ["-p", "go on", "--resume", SESSION_ID, "--no-session-persistence"], box.env, box.project);
		assert.equal(result.code, 0, result.output);
		return textOf(requests.at(-1));
	};
	transfer(path, { env: box.env });
	assert.match(await resume(), /No result provided/);

	log.result("pending", "REAL RESULT");
	log.save(box);
	transfer(path, { env: box.env });
	const finished = await resume();
	assert.doesNotMatch(finished, /No result provided/);
	for (const part of ["first question", "FIRST REPLY", "second question", "BEFORE EDIT", "REAL RESULT"]) assert.equal(finished.split(part).length, 2, part);

	assert.equal(transfer(path, { env: box.env, contextBudget: 150_000 }).outcome, "updated");
	const smaller = await resume();
	assert.ok(smaller.length < 200_000);
	for (const part of ["first question", "FIRST REPLY", "second question", "BEFORE EDIT", "REAL RESULT", "<persisted-output>"]) assert.equal(smaller.split(part).length, 2, part);

	log.add("context_edit", { targetId: edited, replacement: { content: [say("AFTER EDIT"), call("pending")] } });
	log.save(box);
	transfer(path, { env: box.env });
	const changed = await resume();
	assert.doesNotMatch(changed, /BEFORE EDIT/);
	for (const part of ["FIRST REPLY", "AFTER EDIT", "REAL RESULT"]) assert.equal(changed.split(part).length, 2, part);
});
