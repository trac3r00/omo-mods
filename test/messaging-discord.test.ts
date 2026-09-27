import { expect, test } from "bun:test";
import { DiscordClient } from "../src/modules/messaging/discord/client.ts";
import { wire } from "./messaging-fixtures.ts";

test("lists server text channels with unknown unread when authenticated as a bot", async () => {
	// Given
	const paths: string[] = [];
	const client = new DiscordClient("bot.fixture.token", wire((request) => {
		expect(request.headers.get("authorization")).toBe("Bot bot.fixture.token");
		const path = new URL(request.url).pathname;
		paths.push(path);
		switch (path) {
			case "/api/v10/users/@me": return Response.json({ bot: true });
			case "/api/v10/users/@me/guilds": return Response.json([{ id: "10", name: "Team" }]);
			case "/api/v10/guilds/10/channels": return Response.json([{ id: "20", name: "general", type: 0 }, { id: "21", name: "voice", type: 2 }]);
			default: throw new Error("Unexpected route");
		}
	}));
	// When
	const chats = await client.chats();
	// Then
	expect(chats).toEqual([{ id: "20", name: "Team/#general", unread: null }]);
	expect(paths).not.toContain("/api/v10/users/@me/channels");
});

test("an inaccessible guild does not hide channels in accessible guilds", async () => {
	const client = new DiscordClient("bot.fixture.token", wire((request) => {
		const path = new URL(request.url).pathname;
		switch (path) {
			case "/api/v10/users/@me": return Response.json({ bot: true });
			case "/api/v10/users/@me/guilds": return Response.json([{ id: "10", name: "Old" }, { id: "11", name: "Team" }]);
			case "/api/v10/guilds/10/channels": return new Response("", { status: 403 });
			case "/api/v10/guilds/11/channels": return Response.json([{ id: "20", name: "general", type: 0 }]);
			default: throw new Error(`Unexpected route ${path}`);
		}
	}));
	expect(await client.chats()).toEqual([{ id: "20", name: "Team/#general", unread: null }]);
});

test("a Discord guild rate limit is not hidden as an inaccessible guild", async () => {
	const client = new DiscordClient("bot.fixture.token", wire((request) =>
		request.url.endsWith("/users/@me") ? Response.json({ bot: true })
			: request.url.endsWith("/users/@me/guilds") ? Response.json([{ id: "10", name: "Team" }])
				: new Response("", { status: 429 })));
	await expect(client.chats()).rejects.toMatchObject({ code: "http_429" });
});

test("refuses user accounts before listing channels when the bot flag is absent", async () => {
	// Given
	let requests = 0;
	const client = new DiscordClient("user.fixture.token", wire(() => { requests++; return Response.json({ id: "1" }); }));
	// When
	const result = client.chats();
	// Then
	await expect(result).rejects.toMatchObject({ code: "bot_required" });
	expect(requests).toBe(1);
});

test("refuses private DM IDs when resolving an API conversation", async () => {
	// Given
	const client = new DiscordClient("bot.fixture.token", wire((request) => Response.json(
		request.url.endsWith("/users/@me") ? { bot: true } : { id: "20", type: 1 })));
	// When
	const result = client.resolve("20");
	// Then
	await expect(result).rejects.toMatchObject({ code: "guild_required" });
});

test("paginates messages with before when more than one page is needed", async () => {
	// Given
	const cursors: (string | null)[] = [];
	const client = new DiscordClient("bot.fixture.token", wire((request) => {
		if (request.url.endsWith("/users/@me")) return Response.json({ bot: true });
		const before = new URL(request.url).searchParams.get("before");
		cursors.push(before);
		return Response.json([{ id: before ? "1" : "2", content: before ? "older" : "newer", timestamp: "2026-01-01", author: { username: "Pat" } }]);
	}));
	// When
	const messages = await client.read({ id: "20", name: "Team/general", unread: null }, 2);
	// Then
	expect(cursors).toEqual([null, "2"]);
	expect(messages.map((message) => message.text)).toEqual(["older", "newer"]);
});

test("suppresses mention pings when sending exact approved Discord text", async () => {
	// Given
	let body: unknown;
	const client = new DiscordClient("bot.fixture.token", wire(async (request) => {
		if (request.method === "GET") return Response.json({ bot: true });
		body = await request.json();
		return Response.json({ id: "123", channel_id: "20" });
	}));
	// When
	const message = await client.post({ id: "20", name: "Team/general", unread: null }, "@everyone hello");
	// Then
	expect(message).toBe("123");
	expect(body).toEqual({ content: "@everyone hello", allowed_mentions: { parse: [] } });
});

test("fails without a POST when a bot message exceeds Discord's limit", async () => {
	// Given
	const methods: string[] = [];
	const client = new DiscordClient("bot.fixture.token", wire((request) => { methods.push(request.method); return Response.json({ bot: true }); }));
	// When
	const result = client.post({ id: "20", name: "Team/general", unread: null }, "x".repeat(2001));
	// Then
	await expect(result).rejects.toMatchObject({ code: "length" });
	expect(methods).toEqual(["GET"]);
});
