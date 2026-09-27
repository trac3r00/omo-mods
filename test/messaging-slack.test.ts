import { expect, test } from "bun:test";
import { SlackClient, statusExpiration } from "../src/modules/messaging/slack/client.ts";
import { wire } from "./messaging-fixtures.ts";

test("lists unread first when Slack info exposes counts across pages", async () => {
	// Given
	const methods: string[] = [];
	const client = new SlackClient("xoxp-test", wire((request) => {
		const url = new URL(request.url);
		methods.push(request.method);
		expect(request.headers.get("authorization")).toBe("Bearer xoxp-test");
		switch (url.pathname) {
			case "/api/conversations.list": return Response.json(url.searchParams.get("cursor") === "next"
				? { ok: true, channels: [{ id: "C2", name: "new" }] }
				: { ok: true, channels: [{ id: "C1", name: "old" }], response_metadata: { next_cursor: "next" } });
			case "/api/conversations.info": {
				const id = url.searchParams.get("channel");
				return Response.json({ ok: true, channel: { id, name: id, unread_count: id === "C2" ? 3 : 0 } });
			}
			default: throw new Error("Unexpected route");
		}
	}));
	// When
	const chats = await client.chats();
	// Then
	expect(chats.map((chat) => [chat.id, chat.unread])).toEqual([["C2", 3], ["C1", 0]]);
	expect(methods.every((method) => method === "GET")).toBe(true);
});

test("keeps unread unknown when Slack scopes deny channel details", async () => {
	// Given
	const client = new SlackClient("xoxb-test", wire((request) => Response.json(new URL(request.url).pathname.endsWith(".list")
		? { ok: true, channels: [{ id: "C1", name: "team" }] }
		: { ok: false, error: "missing_scope" })));
	// When
	const chats = await client.chats();
	// Then
	expect(chats).toEqual([{ id: "C1", name: "team", unread: null }]);
});

test("reads chronological messages and cached sender names when history is paginated", async () => {
	// Given
	let users = 0;
	const client = new SlackClient("xoxp-test", wire((request) => {
		const url = new URL(request.url);
		if (url.pathname.endsWith("users.info")) {
			users++;
			return Response.json({ ok: true, user: { profile: { display_name: "Sam" } } });
		}
		return Response.json(url.searchParams.get("cursor") === "older"
			? { ok: true, messages: [{ ts: "1", user: "U1", text: "old" }] }
			: { ok: true, messages: [{ ts: "2", user: "U1", text: "new" }], response_metadata: { next_cursor: "older" } });
	}));
	// When
	const messages = await client.read({ id: "C1", name: "team", unread: null }, 2);
	// Then
	expect(messages.map((message) => [message.sender, message.text])).toEqual([["Sam", "old"], ["Sam", "new"]]);
	expect(users).toBe(1);
});

test("posts exact text without unfurls when Slack accepts the message", async () => {
	// Given
	let body: unknown;
	const client = new SlackClient("xoxp-test", wire(async (request) => {
		body = await request.json();
		return Response.json({ ok: true, channel: "C1", ts: "12.3" });
	}));
	// When
	const message = await client.post({ id: "C1", name: "team", unread: null }, " exact\ntext ");
	// Then
	expect(message).toBe("12.3");
	expect(body).toEqual({ channel: "C1", text: " exact\ntext ", mrkdwn: false, parse: "none", unfurl_links: false, unfurl_media: false });
});

test("rejects malformed history when the API returns the wrong schema", async () => {
	// Given
	const client = new SlackClient("xoxp-test", wire(() => Response.json({ ok: true, messages: "bad" })));
	// When
	const result = client.read({ id: "C1", name: "team", unread: null }, 1);
	// Then
	await expect(result).rejects.toMatchObject({ code: "response" });
});

test("does not retry a send when the API rate limits it", async () => {
	// Given
	let requests = 0;
	const client = new SlackClient("xoxp-test", wire(() => { requests++; return new Response("", { status: 429 }); }));
	// When
	const result = client.post({ id: "C1", name: "team", unread: null }, "text");
	// Then
	await expect(result).rejects.toMatchObject({ code: "http_429" });
	expect(requests).toBe(1);
});

test("builds a Slack channel deep link from the resolved conversation and workspace", async () => {
	const client = new SlackClient("xoxp-test", wire((request) => {
		const url = new URL(request.url);
		if (url.pathname.endsWith("conversations.list")) {
			return Response.json({ ok: true, channels: [{ id: "C1", name: "general" }] });
		}
		if (url.pathname.endsWith("conversations.info")) {
			return Response.json({ ok: true, channel: { id: "C1", name: "general" } });
		}
		if (url.pathname.endsWith("auth.test")) return Response.json({ ok: true, team_id: "T1" });
		throw new Error("Unexpected route");
	}));
	await expect(client.openLink("general")).resolves.toEqual({
		chat: { id: "C1", name: "general", unread: null },
		url: "slack://channel?team=T1&id=C1",
	});
});

test("sends the profile status through users.profile.set and computes expiration", async () => {
	let payload: unknown;
	const client = new SlackClient("xoxp-test", wire(async (request) => {
		payload = await request.json();
		return Response.json({ ok: true, profile: { status_text: "Focus" } });
	}));
	await client.setStatus("Focus", ":calendar:", "30m");
	expect(payload).toMatchObject({
		profile: { status_text: "Focus", status_emoji: ":calendar:" },
	});
	const expiration = (payload as { profile: { status_expiration: number } }).profile.status_expiration;
	expect(expiration).toBeGreaterThan(0);
	const now = new Date("2026-09-26T12:00:00Z");
	expect(statusExpiration("1h", now)).toBe(Math.floor(now.getTime() / 1000) + 3600);
	expect(statusExpiration("never", now)).toBe(0);
});

test("maps missing profile and DND scopes to actionable relogin guidance", async () => {
	const client = new SlackClient("xoxp-test", wire((request) => {
		const path = new URL(request.url).pathname;
		if (path.endsWith("users.profile.set")) {
			return Response.json({ ok: false, error: "missing_scope", needed: "users.profile:write" });
		}
		return Response.json({ ok: false, error: "missing_scope", needed: "dnd:read" });
	}));
	await expect(client.setStatus("Focus", "", "today")).rejects.toMatchObject({
		code: "missing_scope",
		message: expect.stringContaining("users.profile:write"),
	});
	await expect(client.dndInfo()).rejects.toMatchObject({
		code: "missing_scope",
		message: expect.stringContaining("dnd:read"),
	});
});
