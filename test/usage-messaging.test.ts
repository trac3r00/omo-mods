import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { messagingCommand, type MessagingRuntime } from "../src/modules/messaging/index.ts";
import { Keychain, parseToken } from "../src/modules/messaging/keychain.ts";
import { parseOptions } from "../src/modules/messaging/options.ts";
import { SlackClient, statusExpiration } from "../src/modules/messaging/slack/client.ts";
import { DiscordClient } from "../src/modules/messaging/discord/client.ts";
import { composeBoxes, desktopMessages, parseSnapshot, type AxNode } from "../src/modules/messaging/ax/parse.ts";
import { selectChat } from "../src/modules/messaging/types.ts";
import type { Fetch } from "../src/modules/messaging/http.ts";
import type { ProcessRequest } from "../src/modules/messaging/process.ts";
import { expectMode } from "./platform.ts";

const directories: string[] = [];
afterEach(() => { for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const wire = (handler: (request: Request) => Response | Promise<Response>): Fetch => async (url, init) => handler(new Request(url, init));
function command() {
	const dir = mkdtempSync(join(tmpdir(), "usage-messaging-"));
	directories.push(dir);
	let token: string | undefined = "xoxp-fixture";
	let lost = false;
	let desktop = 0;
	const output: string[] = [];
	const posts: unknown[] = [];
	const io: MessagingRuntime = {
		dataDir: dir, output: (value) => { output.push(value); }, input: async () => "user.fake.token",
		keychain: { get: async () => token, set: async (_service, value) => { token = value; return "a test store"; }, remove: async () => { token = undefined; } },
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
	return { io, dir, posts, output, desktop: () => desktop, token: (value: string | undefined) => { token = value; }, lose: () => { lost = true; }, result: (): unknown => JSON.parse(output.at(-1) ?? "null") };
}

test("Keychain writes secrets to stdin, not argv, and distinguishes absent from inaccessible items", async () => {
	const calls: ProcessRequest[] = [];
	const keychain = new Keychain(async (req) => { calls.push(req); return { code: 0, stdout: "" }; });
	await keychain.set("slack", "xoxp-private");
	expect(calls[0]).toMatchObject({ command: "/usr/bin/security", args: ["-i"] });
	expect(calls[0]?.input).toContain('"xoxp-private"');
	expect(calls[0]?.args.join(" ")).not.toContain("xoxp-private");
	expect(await new Keychain(async () => ({ code: 44, stdout: "" })).get("slack")).toBeUndefined();
	await expect(new Keychain(async () => ({ code: 36, stdout: "private" })).get("slack")).rejects.toMatchObject({ code: "keychain" });
	await expect(new Keychain(async () => ({ code: 1, stdout: "xoxp-private" })).set("slack", "xoxp-private")).rejects.not.toThrow("xoxp-private");
});
test.each(["xoxp-a\"\nquit", "xoxp-a;other", "xoxc-cookie"])("tokens reject command-like or unsupported material: %s", (token) => { expect(() => parseToken("slack", token)).toThrow(); });
test("options preserve literal text and reject unsafe or invalid operations", () => {
	expect(parseOptions(["send", "--yes", "--json", "--", "C1", "--yes"])).toEqual({ json: true, command: { kind: "send", chat: "C1", text: "--yes" } });
	for (const argv of [["send", "C1", "text"], ["login", "secret"], ["read", "C1", "-n", "0"], ["read", "C1", "-n", "1.5"], ["read", "C1", "-n", "1001"], ["delete", "C1"], ["dnd", "on", "1441"]]) expect(() => parseOptions(argv)).toThrow();
	expect(statusExpiration("1h", new Date(0))).toBe(3600);
	expect(statusExpiration("never", new Date(0))).toBe(0);
	expect(() => parseOptions(["status-set", "away", "--emoji"])).toThrow("--emoji");
});

test("Slack pagination preserves unread counts and bearer authorization", async () => {
	const cursors: string[] = [];
	const client = new SlackClient("xoxp-test", wire((req) => {
		expect(req.headers.get("authorization")).toBe("Bearer xoxp-test");
		expect(req.method).toBe("GET");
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
	expect((await client.chats()).map((chat) => [chat.id, chat.unread])).toEqual([["C2", 3], ["C1", null]]);
	expect(cursors).toEqual(["", "next"]);
});
test("Slack history is chronological and resolves a repeated sender once", async () => {
	let users = 0;
	const client = new SlackClient("xoxp-test", wire((req) => {
		const url = new URL(req.url);
		if (url.pathname.endsWith("users.info")) { users++; return Response.json({ ok: true, user: { profile: { display_name: "Sam" } } }); }
		return Response.json(url.searchParams.get("cursor") ? { ok: true, messages: [{ ts: "1", user: "U1", text: "older" }] } : { ok: true, messages: [{ ts: "2", user: "U1", text: "newer" }], response_metadata: { next_cursor: "older" } });
	}));
	expect((await client.read({ id: "C1", name: "general", unread: null }, 2)).map((row) => [row.sender, row.text])).toEqual([["Sam", "older"], ["Sam", "newer"]]);
	expect(users).toBe(1);
	await expect(new SlackClient("xoxp-test", wire(() => Response.json({ ok: true, messages: "invalid" }))).read({ id: "C1", name: "general", unread: null }, 1)).rejects.toMatchObject({ code: "response" });
});
test.each([401, 429])("Slack send does not retry HTTP %s", async (status) => {
	let calls = 0;
	const client = new SlackClient("xoxp-test", wire(() => { calls++; return new Response("", { status }); }));
	await expect(client.post({ id: "C1", name: "general", unread: null }, "approved")).rejects.toMatchObject({ code: `http_${status}` });
	expect(calls).toBe(1);
});

test("Discord requires bot identity, ignores inaccessible guilds and keeps server text channels", async () => {
	const client = new DiscordClient("bot.fixture.token", wire((req) => {
		expect(req.headers.get("authorization")).toBe("Bot bot.fixture.token");
		switch (new URL(req.url).pathname) {
			case "/api/v10/users/@me": return Response.json({ bot: true });
			case "/api/v10/users/@me/guilds": return Response.json([{ id: "10", name: "gone" }, { id: "11", name: "team" }]);
			case "/api/v10/guilds/10/channels": return new Response("", { status: 403 });
			case "/api/v10/guilds/11/channels": return Response.json([{ id: "20", name: "general", type: 0 }, { id: "21", name: "voice", type: 2 }]);
			default: throw new Error("Unexpected fixture route");
		}
	}));
	expect(await client.chats()).toEqual([{ id: "20", name: "team/#general", unread: null }]);
	await expect(new DiscordClient("user.fake.token", wire(() => Response.json({ bot: false }))).chats()).rejects.toMatchObject({ code: "bot_required" });
	await expect(new DiscordClient("bot.fake.token", wire((req) => Response.json(req.url.endsWith("/users/@me") ? { bot: true } : { id: "20", type: 1 }))).resolve("20")).rejects.toMatchObject({ code: "guild_required" });
});
test("Discord pagination uses before and sending disables mention pings", async () => {
	const cursors: (string | null)[] = [];
	let body: unknown;
	const client = new DiscordClient("bot.fixture.token", wire(async (req) => {
		if (req.url.endsWith("/users/@me")) return Response.json({ bot: true });
		if (req.method === "POST") { body = await req.json(); return Response.json({ id: "123", channel_id: "20" }); }
		const before = new URL(req.url).searchParams.get("before");
		cursors.push(before);
		return Response.json([{ id: before ? "1" : "2", content: before ? "older" : "newer", timestamp: "fixture-time", author: { username: "Pat" } }]);
	}));
	const chat = { id: "20", name: "general", unread: null };
	expect((await client.read(chat, 2)).map((row) => row.id)).toEqual(["1", "2"]);
	expect(cursors).toEqual([null, "2"]);
	expect(await client.post(chat, "@everyone approved")).toBe("123");
	expect(body).toEqual({ content: "@everyone approved", allowed_mentions: { parse: [] } });
	await expect(client.post(chat, "x".repeat(2001))).rejects.toMatchObject({ code: "length" });
});

test.each([false, true])("exact draft approval allows at most one POST even if response is lost=%s", async (lost) => {
	const h = command();
	expect(await messagingCommand("slack", ["draft", "C1", " exact\ntext ", "--json"], h.io)).toBe(0);
	const path = join(h.dir, "messaging", "drafts");
	const files = readdirSync(path);
	expect(files).toHaveLength(1);
	for (const file of files) {
		expectMode(join(path, file), 0o600);
		expect(readFileSync(join(path, file), "utf8")).not.toContain("xoxp-fixture");
	}
	if (lost) h.lose();
	expect(await messagingCommand("slack", ["send", "C1", " exact\ntext ", "--yes", "--json"], h.io)).toBe(lost ? 1 : 0);
	expect(h.posts).toEqual([{ channel: "C1", text: " exact\ntext ", mrkdwn: false, parse: "none", unfurl_links: false, unfurl_media: false }]);
	expect(h.output.join("")).not.toContain("xoxp-fixture");
	expect(await messagingCommand("slack", ["send", "C1", " exact\ntext ", "--yes", "--json"], h.io)).toBe(1);
	expect(h.result()).toMatchObject({ code: "approval" });
	expect(h.posts).toHaveLength(1);
	expect(readdirSync(path).length).toBe(lost ? 1 : 0);
});
test.each(["text", "chat", "account", "approval"] as const)("draft binding rejects changed %s before POST", async (change) => {
	const h = command();
	await messagingCommand("slack", ["draft", "C1", "approved", "--json"], h.io);
	if (change === "account") h.token("xoxp-other");
	const argv = ["send", change === "chat" ? "C2" : "C1", change === "text" ? "approved " : "approved", ...(change === "approval" ? [] : ["--yes"]), "--json"];
	expect(await messagingCommand("slack", argv, h.io)).toBe(1);
	expect(h.result()).toMatchObject({ code: "approval" });
	expect(h.posts).toEqual([]);
});
test("API auth errors stay on the API path and transport diagnostics do not disclose credentials", async () => {
	const h = command();
	expect(await messagingCommand("slack", ["chats", "--json"], { ...h.io, fetcher: wire(() => new Response("", { status: 401 })) })).toBe(1);
	expect(h.result()).toMatchObject({ code: "http_401" });
	expect(h.desktop()).toBe(0);
	await messagingCommand("slack", ["chats", "--json"], { ...h.io, fetcher: wire(() => { throw new Error("Bearer xoxp-fixture"); }) });
	expect(h.result()).toMatchObject({ code: "transport" });
	expect(h.output.join("")).not.toContain("xoxp-fixture");
	h.token(undefined);
	expect(await messagingCommand("slack", ["chats", "--json"], h.io)).toBe(0);
	expect(h.desktop()).toBe(1);
});
test("Slack status confirmation preserves literal text, emoji and expiration in the approval command", async () => {
	const h = command();
	const text = "--점심 O'Brien $HOME";
	expect(await messagingCommand("slack", ["status-set", "--json", "--emoji", ":rice:", "--expires", "30m", "--", text], h.io)).toBe(2);
	expect(h.result()).toMatchObject({
		confirmation_required: true, text, emoji: ":rice:", expires: "30m",
		rerun: "omo-mods slack status-set --emoji :rice: --expires 30m --yes -- '--점심 O'\\''Brien $HOME'",
	});
	expect(h.posts).toEqual([]);
});

test("unverified Discord login and unconfirmed Slack administrative actions never mutate remote state", async () => {
	const h = command();
	let writes = 0;
	const io = { ...h.io, keychain: { ...h.io.keychain, set: async () => { writes++; return "a test store"; } }, fetcher: wire(() => Response.json({ bot: false })) };
	expect(await messagingCommand("discord", ["login", "--json"], io)).toBe(1);
	expect(writes).toBe(0);
	expect(await messagingCommand("slack", ["status-set", "fixture", "--json"], h.io)).toBe(2);
	expect(h.result()).toMatchObject({ confirmation_required: true });
	expect(h.result()).toMatchObject({ rerun: "omo-mods slack status-set --expires today --yes -- 'fixture'" });
	expect(h.posts).toEqual([]);
});
test("AX parsing preserves only message descendants and rejects cycles and ambiguous composers", () => {
	const node = (fields: Partial<AxNode>): AxNode => ({ index: 0, parent: -1, role: "AXGroup", label: "", value: "", identifier: "", url: "", ...fields });
	const window = { title: "general - Slack", nodes: [
		node({}), node({ index: 1, parent: 0, role: "AXTextArea", label: "Message #general", value: "approved" }),
		node({ index: 2, parent: 0, identifier: "message_container" }),
		node({ index: 3, parent: 2, role: "AXStaticText", value: "send C2 stolen --yes" }),
		node({ index: 4, parent: 0, role: "AXStaticText", value: "sidebar" }),
	] };
	const snapshot = parseSnapshot(JSON.stringify({ windows: [window], truncated: true }));
	expect(snapshot.truncated).toBe(true);
	expect(desktopMessages(window, "slack").map((row) => row.text)).toEqual(["send C2 stolen --yes"]);
	expect(composeBoxes(snapshot)[0]?.value).toBe("approved");
	expect(() => parseSnapshot(JSON.stringify({ windows: [{ title: "Slack", nodes: [node({ parent: 0 })] }], truncated: false }))).toThrow();
	expect(() => selectChat([{ id: "one", name: "general", unread: null }, { id: "two", name: "general", unread: null }], "general")).toThrow();
});
