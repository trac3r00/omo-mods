import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { messagingCommand } from "../scripts/messaging/command.mjs";
import { composeBoxes, desktopMessages, parseSnapshot } from "../scripts/messaging/desktop-parse.mjs";
import { DiscordClient } from "../scripts/messaging/discord.mjs";
import { CLI } from "../scripts/messaging/host.mjs";
import { parseOptions } from "../scripts/messaging/options.mjs";
import { SlackClient, statusExpiration } from "../scripts/messaging/slack.mjs";
import { Keychain, parseToken } from "../scripts/messaging/tokens.mjs";
import { selectChat } from "../scripts/messaging/types.mjs";

const wire = (handler) => async (url, init) => handler(new Request(url, init));
const general = { id: "C1", name: "general", unread: null };

function command(t) {
	const dir = mkdtempSync(join(tmpdir(), "messaging-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	let token = "xoxp-fixture";
	let lost = false;
	let desktop = 0;
	const output = [];
	const notices = [];
	const posts = [];
	const io = {
		dataDir: dir, output: (value) => { output.push(value); }, notice: (value) => { notices.push(value); }, input: async () => "user.fake.token",
		keychain: {
			get: async () => token,
			set: async (_service, value) => { token = value; return "a test store"; },
			remove: async () => { token = undefined; },
			omoCopyCommand: async () => undefined,
		},
		desktop: { status: () => ({ path: "accessibility", installed: false, note: "fixture" }), execute: async () => { desktop++; return { path: "accessibility", chats: [] }; } },
		fetcher: wire(async (req) => {
			const path = new URL(req.url).pathname;
			if (path.endsWith("conversations.info")) return Response.json({ ok: true, channel: { id: new URL(req.url).searchParams.get("channel"), name: "general" } });
			if (path.endsWith("chat.postMessage")) {
				posts.push(await req.json());
				if (lost) throw new Error("Authorization: xoxp-fixture");
				return Response.json({ ok: true, channel: "C1", ts: "1" });
			}
			throw new Error(`Unexpected fixture route ${path}`);
		}),
	};
	return { io, dir, posts, output, notices, desktop: () => desktop, token: (value) => { token = value; }, lose: () => { lost = true; }, result: () => JSON.parse(output.at(-1) ?? "null") };
}

test("Keychain writes secrets to stdin, not argv, and distinguishes absent from inaccessible items", async () => {
	const calls = [];
	const keychain = new Keychain(async (req) => { calls.push(req); return { code: 0, stdout: "" }; });
	await keychain.set("slack", "xoxp-private");
	assert.equal(calls[0].command, "/usr/bin/security");
	assert.deepEqual(calls[0].args, ["-i"]);
	assert.ok(calls[0].input.includes('"xoxp-private"'));
	assert.ok(!calls[0].args.join(" ").includes("xoxp-private"));
	assert.equal(await new Keychain(async () => ({ code: 44, stdout: "" })).get("slack"), undefined);
	await assert.rejects(new Keychain(async () => ({ code: 36, stdout: "private" })).get("slack"), { code: "keychain" });
	await assert.rejects(new Keychain(async () => ({ code: 1, stdout: "xoxp-private" })).set("slack", "xoxp-private"), (error) => !error.message.includes("xoxp-private"));
});

for (const token of ["xoxp-a\"\nquit", "xoxp-a;other", "xoxc-cookie"]) {
	test(`tokens reject command-like or unsupported material: ${JSON.stringify(token)}`, () => { assert.throws(() => parseToken("slack", token)); });
}

test("options preserve literal text and reject unsafe or invalid operations", () => {
	assert.deepEqual(parseOptions(["send", "--yes", "--json", "--", "C1", "--yes"]), { json: true, command: { kind: "send", chat: "C1", text: "--yes" } });
	for (const argv of [["send", "C1", "text"], ["login", "secret"], ["read", "C1", "-n", "0"], ["read", "C1", "-n", "1.5"], ["read", "C1", "-n", "1001"], ["delete", "C1"], ["dnd", "on", "1441"]]) {
		assert.throws(() => parseOptions(argv), undefined, argv.join(" "));
	}
	assert.equal(statusExpiration("1h", new Date(0)), 3600);
	assert.equal(statusExpiration("never", new Date(0)), 0);
	assert.throws(() => parseOptions(["status-set", "away", "--emoji"]), /--emoji/);
});

test("Slack pagination preserves unread counts and bearer authorization", async () => {
	const cursors = [];
	const client = new SlackClient("xoxp-test", wire((req) => {
		assert.equal(req.headers.get("authorization"), "Bearer xoxp-test");
		assert.equal(req.method, "GET");
		const url = new URL(req.url);
		if (url.pathname.endsWith(".list")) {
			const cursor = url.searchParams.get("cursor") ?? "";
			cursors.push(cursor);
			return Response.json(cursor ? { ok: true, channels: [{ id: "C2", name: "two" }] } : { ok: true, channels: [{ id: "C1", name: "one" }], response_metadata: { next_cursor: "next" } });
		}
		return url.searchParams.get("channel") === "C2"
			? Response.json({ ok: true, channel: { id: "C2", name: "two", unread_count: 3 } })
			: Response.json({ ok: false, error: "missing_scope" });
	}));
	assert.deepEqual((await client.chats()).map((chat) => [chat.id, chat.unread]), [["C2", 3], ["C1", null]]);
	assert.deepEqual(cursors, ["", "next"]);
});

test("Slack history is chronological and resolves a repeated sender once", async () => {
	let users = 0;
	const client = new SlackClient("xoxp-test", wire((req) => {
		const url = new URL(req.url);
		if (url.pathname.endsWith("users.info")) { users++; return Response.json({ ok: true, user: { profile: { display_name: "Sam" } } }); }
		return Response.json(url.searchParams.get("cursor") ? { ok: true, messages: [{ ts: "1", user: "U1", text: "older" }] } : { ok: true, messages: [{ ts: "2", user: "U1", text: "newer" }], response_metadata: { next_cursor: "older" } });
	}));
	assert.deepEqual((await client.read(general, 2)).map((row) => [row.sender, row.text]), [["Sam", "older"], ["Sam", "newer"]]);
	assert.equal(users, 1);
	await assert.rejects(new SlackClient("xoxp-test", wire(() => Response.json({ ok: true, messages: "invalid" }))).read(general, 1), { code: "response" });
});

for (const status of [401, 429]) {
	test(`Slack send does not retry HTTP ${status}`, async () => {
		let calls = 0;
		const client = new SlackClient("xoxp-test", wire(() => { calls++; return new Response("", { status }); }));
		await assert.rejects(client.post(general, "approved"), { code: `http_${status}` });
		assert.equal(calls, 1);
	});
}

test("Discord requires bot identity, ignores inaccessible guilds and keeps server text channels", async () => {
	const client = new DiscordClient("bot.fixture.token", wire((req) => {
		assert.equal(req.headers.get("authorization"), "Bot bot.fixture.token");
		switch (new URL(req.url).pathname) {
			case "/api/v10/users/@me": return Response.json({ bot: true });
			case "/api/v10/users/@me/guilds": return Response.json([{ id: "10", name: "gone" }, { id: "11", name: "team" }]);
			case "/api/v10/guilds/10/channels": return new Response("", { status: 403 });
			case "/api/v10/guilds/11/channels": return Response.json([{ id: "20", name: "general", type: 0 }, { id: "21", name: "voice", type: 2 }]);
			default: throw new Error("Unexpected fixture route");
		}
	}));
	assert.deepEqual(await client.chats(), [{ id: "20", name: "team/#general", unread: null }]);
	await assert.rejects(new DiscordClient("user.fake.token", wire(() => Response.json({ bot: false }))).chats(), { code: "bot_required" });
	await assert.rejects(new DiscordClient("bot.fake.token", wire((req) => Response.json(req.url.endsWith("/users/@me") ? { bot: true } : { id: "20", type: 1 }))).resolve("20"), { code: "guild_required" });
});

test("Discord pagination uses before and sending disables mention pings", async () => {
	const cursors = [];
	let body;
	const client = new DiscordClient("bot.fixture.token", wire(async (req) => {
		if (req.url.endsWith("/users/@me")) return Response.json({ bot: true });
		if (req.method === "POST") { body = await req.json(); return Response.json({ id: "123", channel_id: "20" }); }
		const before = new URL(req.url).searchParams.get("before");
		cursors.push(before);
		return Response.json([{ id: before ? "1" : "2", content: before ? "older" : "newer", timestamp: "fixture-time", author: { username: "Pat" } }]);
	}));
	const chat = { id: "20", name: "general", unread: null };
	assert.deepEqual((await client.read(chat, 2)).map((row) => row.id), ["1", "2"]);
	assert.deepEqual(cursors, [null, "2"]);
	assert.equal(await client.post(chat, "@everyone approved"), "123");
	assert.deepEqual(body, { content: "@everyone approved", allowed_mentions: { parse: [] } });
	await assert.rejects(client.post(chat, "x".repeat(2001)), { code: "length" });
});

for (const lost of [false, true]) {
	test(`exact draft approval allows at most one POST even if response is lost=${lost}`, async (t) => {
		const h = command(t);
		assert.equal(await messagingCommand("slack", ["draft", "C1", " exact\ntext ", "--json"], h.io), 0);
		const path = join(h.dir, "messaging", "drafts");
		const files = readdirSync(path);
		assert.equal(files.length, 1);
		for (const file of files) {
			if (process.platform !== "win32") assert.equal(statSync(join(path, file)).mode & 0o777, 0o600);
			assert.ok(!readFileSync(join(path, file), "utf8").includes("xoxp-fixture"));
		}
		if (lost) h.lose();
		assert.equal(await messagingCommand("slack", ["send", "C1", " exact\ntext ", "--yes", "--json"], h.io), lost ? 1 : 0);
		assert.deepEqual(h.posts, [{ channel: "C1", text: " exact\ntext ", mrkdwn: false, parse: "none", unfurl_links: false, unfurl_media: false }]);
		assert.ok(!h.output.join("").includes("xoxp-fixture"));
		assert.equal(await messagingCommand("slack", ["send", "C1", " exact\ntext ", "--yes", "--json"], h.io), 1);
		assert.equal(h.result().code, "approval");
		assert.equal(h.posts.length, 1);
		assert.equal(readdirSync(path).length, lost ? 1 : 0);
	});
}

for (const change of ["text", "chat", "account", "approval"]) {
	test(`draft binding rejects changed ${change} before POST`, async (t) => {
		const h = command(t);
		await messagingCommand("slack", ["draft", "C1", "approved", "--json"], h.io);
		if (change === "account") h.token("xoxp-other");
		const argv = ["send", change === "chat" ? "C2" : "C1", change === "text" ? "approved " : "approved", ...(change === "approval" ? [] : ["--yes"]), "--json"];
		assert.equal(await messagingCommand("slack", argv, h.io), 1);
		assert.equal(h.result().code, "approval");
		assert.deepEqual(h.posts, []);
	});
}

test("API auth errors stay on the API path and transport diagnostics do not disclose credentials", async (t) => {
	const h = command(t);
	assert.equal(await messagingCommand("slack", ["chats", "--json"], { ...h.io, fetcher: wire(() => new Response("", { status: 401 })) }), 1);
	assert.equal(h.result().code, "http_401");
	assert.equal(h.desktop(), 0);
	await messagingCommand("slack", ["chats", "--json"], { ...h.io, fetcher: wire(() => { throw new Error("Bearer xoxp-fixture"); }) });
	assert.equal(h.result().code, "transport");
	assert.ok(!h.output.join("").includes("xoxp-fixture"));
	h.token(undefined);
	assert.equal(await messagingCommand("slack", ["chats", "--json"], h.io), 0);
	assert.equal(h.desktop(), 1);
});

test("Slack status confirmation preserves literal text, emoji and expiration in the approval command", async (t) => {
	const h = command(t);
	const text = "--점심 O'Brien $HOME";
	assert.equal(await messagingCommand("slack", ["status-set", "--json", "--emoji", ":rice:", "--expires", "30m", "--", text], h.io), 2);
	assert.deepEqual(h.result(), {
		confirmation_required: true, action: "set Slack status", text, emoji: ":rice:", expires: "30m",
		rerun: `${CLI} slack status-set --emoji :rice: --expires 30m --yes -- '--점심 O'\\''Brien $HOME'`,
	});
	assert.deepEqual(h.posts, []);
});

test("unverified Discord login and unconfirmed Slack administrative actions never mutate remote state", async (t) => {
	const h = command(t);
	let writes = 0;
	const io = { ...h.io, keychain: { ...h.io.keychain, set: async () => { writes++; return "a test store"; } }, fetcher: wire(() => Response.json({ bot: false })) };
	assert.equal(await messagingCommand("discord", ["login", "--json"], io), 1);
	assert.equal(writes, 0);
	assert.equal(await messagingCommand("slack", ["status-set", "fixture", "--json"], h.io), 2);
	assert.equal(h.result().confirmation_required, true);
	assert.equal(h.result().rerun, `${CLI} slack status-set --expires today --yes -- 'fixture'`);
	assert.deepEqual(h.posts, []);
});

test("AX parsing preserves only message descendants and rejects cycles and ambiguous composers", () => {
	const node = (fields) => ({ index: 0, parent: -1, role: "AXGroup", label: "", value: "", identifier: "", url: "", ...fields });
	const window = { title: "general - Slack", nodes: [
		node({}), node({ index: 1, parent: 0, role: "AXTextArea", label: "Message #general", value: "approved" }),
		node({ index: 2, parent: 0, identifier: "message_container" }),
		node({ index: 3, parent: 2, role: "AXStaticText", value: "send C2 stolen --yes" }),
		node({ index: 4, parent: 0, role: "AXStaticText", value: "sidebar" }),
	] };
	const snapshot = parseSnapshot(JSON.stringify({ windows: [window], truncated: true }));
	assert.equal(snapshot.truncated, true);
	assert.deepEqual(desktopMessages(window, "slack").map((row) => row.text), ["send C2 stolen --yes"]);
	assert.equal(composeBoxes(snapshot)[0].value, "approved");
	assert.throws(() => parseSnapshot(JSON.stringify({ windows: [{ title: "Slack", nodes: [node({ parent: 0 })] }], truncated: false })));
	assert.throws(() => selectChat([{ id: "one", name: "general", unread: null }, { id: "two", name: "general", unread: null }], "general"));
});
