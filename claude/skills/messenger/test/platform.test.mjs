import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { messagingCommand } from "../scripts/messaging/command.mjs";
import { Desktop } from "../scripts/messaging/desktop.mjs";
import { CLI, stateDir } from "../scripts/messaging/host.mjs";
import { kakaoCommand } from "../scripts/messaging/kakao.mjs";
import { FileTokens, Keychain, tokenStore } from "../scripts/messaging/tokens.mjs";

const WINDOWS = process.platform === "win32";
const ENTRY = fileURLToPath(new URL("../scripts/messenger.mjs", import.meta.url));

function scratch(t) {
	const dir = mkdtempSync(join(tmpdir(), "messaging-platform-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

test("a chat token reads back here, is not readable in its file, and is gone after logout", { skip: process.platform === "darwin" && "macOS keeps tokens in the Keychain" }, async (t) => {
	const dir = scratch(t);
	const tokens = tokenStore(dir);
	assert.equal(await tokens.get("slack"), undefined);
	const kept = await tokens.set("slack", "xoxp-fixture-1");
	await tokens.set("slack", "xoxp-fixture-2");
	assert.equal(await tokenStore(dir).get("slack"), "xoxp-fixture-2");
	assert.equal(await tokens.get("discord"), undefined);
	const folder = join(dir, "messaging", "tokens");
	for (const name of existsSync(folder) ? readdirSync(folder) : []) {
		assert.ok(!readFileSync(join(folder, name), "utf8").includes("xoxp-fixture"));
		if (!WINDOWS) assert.equal(statSync(join(folder, name)).mode & 0o777, 0o600);
	}
	assert.match(kept, WINDOWS ? /encrypted/ : /keyring|only your account/);
	await tokens.remove("slack");
	assert.equal(await tokens.get("slack"), undefined);
	assert.deepEqual(existsSync(folder) ? readdirSync(folder) : [], []);
});

test("a token left by omo-mods is offered as a command and never read or stored", async (t) => {
	const calls = [];
	const keychain = new Keychain(async (req) => {
		calls.push(req);
		return { code: req.args.includes("omo-mods.messaging.slack") ? 0 : 44, stdout: "" };
	});
	const output = [];
	const notices = [];
	const io = {
		dataDir: scratch(t), keychain, output: (value) => { output.push(value); }, notice: (value) => { notices.push(value); },
		desktop: { status: () => ({ path: "accessibility", installed: false, note: "fixture" }) },
	};
	assert.equal(await messagingCommand("slack", ["status", "--json"], io), 0);
	assert.deepEqual(JSON.parse(output[0]), { path: "accessibility", installed: false, note: "fixture" });
	assert.equal(notices.length, 1);
	assert.ok(notices[0].endsWith(`security find-generic-password -s omo-mods.messaging.slack -a omo-mods -w | ${CLI} slack login`));
	assert.ok(calls.every((call) => call.args[0] === "find-generic-password"));
	const old = calls.find((call) => call.args.includes("omo-mods.messaging.slack"));
	assert.ok(!old.args.includes("-w"));
	assert.equal(await messagingCommand("discord", ["status", "--json"], io), 0);
	assert.equal(notices.length, 1);
});

test("the Linux copy command never carries the token, and other platforms offer none", async (t) => {
	const dir = scratch(t);
	const found = async () => ({ code: 0, stdout: "c2VjcmV0" });
	const offered = await new FileTokens(dir, "linux", found).omoCopyCommand("discord");
	assert.equal(offered, `secret-tool lookup service omo-mods.messaging account discord | base64 -d | ${CLI} discord login`);
	assert.equal(await new FileTokens(dir, "linux", async () => { throw new Error("not installed"); }).omoCopyCommand("discord"), undefined);
	assert.equal(await new FileTokens(dir, "win32", found).omoCopyCommand("discord"), undefined);
});

test("state follows CLAUDE_CONFIG_DIR", () => {
	assert.equal(stateDir({ CLAUDE_CONFIG_DIR: join("x", "claude") }), join("x", "claude", "mods"));
	assert.ok(stateDir({}).endsWith(join(".claude", "mods")));
});

function desktop(t, value) {
	const dir = scratch(t);
	const actions = [];
	const window = { title: "general - Slack", nodes: [
		{ index: 0, parent: -1, role: "AXWindow", label: "", value: "", identifier: "", url: "" },
		{ index: 1, parent: 0, role: "AXTextArea", label: "Message #general", value, identifier: "", url: "" },
	] };
	const app = new Desktop(dir, { platform: "darwin", installed: () => true, run: async () => assert.fail("replaced by helper") });
	app.helper = async () => "stub-helper";
	app.io.run = async ({ input }) => {
		const request = JSON.parse(input);
		if (request.action === "snapshot") return { code: 0, stdout: JSON.stringify({ windows: [window], truncated: false }) };
		actions.push(request.action);
		return { code: 0, stdout: JSON.stringify({ status: "stub" }) };
	};
	return { app, dir, actions };
}

test("a desktop send needs a staged draft, happens once, and releases the lock each time", async (t) => {
	const h = desktop(t, "approved");
	const chat = "general - Slack :: Message #general";
	const send = () => h.app.execute("slack", { kind: "send", chat, text: "approved" });
	await assert.rejects(send(), { code: "approval" });
	await h.app.execute("slack", { kind: "draft", chat, text: "approved" });
	await assert.rejects(h.app.execute("slack", { kind: "send", chat, text: "other" }), { code: "approval" });
	assert.equal((await send()).chat, chat);
	await assert.rejects(send(), { code: "approval" });
	assert.deepEqual(h.actions, ["draft", "send"]);
	assert.ok(!existsSync(join(h.dir, "messaging", "drafts", ".lock")));
});

function kakao({ platform = "darwin", program = "/stub/kakao-messenger" } = {}) {
	const runs = [];
	const output = [];
	const io = { platform, program: () => program, run: async (command, args) => { runs.push([command, ...args]); return 7; }, output: (value) => { output.push(value); } };
	return { io, runs, result: () => JSON.parse(output.at(-1)) };
}

test("KakaoTalk commands reach kakao-messenger unchanged and keep its exit code", async () => {
	const h = kakao();
	const argv = ["send", "Mom", "on my way", "--yes", "--json"];
	assert.equal(await kakaoCommand(argv, h.io), 7);
	assert.deepEqual(h.runs, [["/stub/kakao-messenger", ...argv]]);
});

test("KakaoTalk refuses unapproved sends, undocumented commands, other platforms and a missing CLI", async () => {
	for (const [code, argv, options] of [
		["approval", ["send", "Mom", "hi", "--json"]],
		["usage", ["leave", "Mom", "--json"]],
		["usage", ["login", "--json"]],
		["platform", ["chats", "--json"], { platform: "linux" }],
		["cli_missing", ["chats", "--json"], { program: null }],
	]) {
		const h = kakao(options);
		assert.equal(await kakaoCommand(argv, h.io), 1);
		assert.equal(h.result().code, code);
		assert.deepEqual(h.runs, []);
	}
});

test("the entry point names its services and refuses an unapproved send before touching any store", async (t) => {
	const dir = scratch(t);
	const run = (...args) => new Promise((resolve) => {
		execFile(process.execPath, [ENTRY, ...args], { env: { ...process.env, CLAUDE_CONFIG_DIR: dir } }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
	});
	const unknown = await run("teams");
	assert.equal(unknown.code, 2);
	assert.match(unknown.stderr, /slack\|discord\|kakao/);
	const send = await run("slack", "send", "C1", "hi", "--json");
	assert.equal(send.code, 1);
	assert.equal(JSON.parse(send.stdout).code, "approval");
	assert.deepEqual(readdirSync(dir), []);
});
