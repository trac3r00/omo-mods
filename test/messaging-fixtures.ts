import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Fetch } from "../src/modules/messaging/http.ts";
import type { MessagingRuntime } from "../src/modules/messaging/index.ts";
import { record, json, text } from "../src/modules/messaging/parse.ts";
import { MessagingError } from "../src/modules/messaging/types.ts";

export function sandbox(): { readonly path: string; [Symbol.dispose](): void } {
	const path = mkdtempSync(join(tmpdir(), "omo-messaging-"));
	return { path, [Symbol.dispose]: () => rmSync(path, { recursive: true, force: true }) };
}
export function wire(handler: (request: Request) => Promise<Response> | Response): Fetch {
	return async (url, init) => handler(new Request(url, init));
}
export function commandFixture(path: string) {
	const output: string[] = [];
	const posts: unknown[] = [];
	const reads: string[] = [];
	const opened: string[] = [];
	const admin: unknown[] = [];
	let token: string | undefined = "xoxp-fixture";
	let desktopCalls = 0;
	let posting: "ok" | "lost" = "ok";
	const io: MessagingRuntime = {
		dataDir: path,
		output: (value) => output.push(value),
		input: async () => "xoxp-new-fixture",
		keychain: {
			get: async () => token,
			set: async (_service, value) => { token = value; },
			remove: async () => { token = undefined; },
		},
		desktop: {
			status: () => ({ path: "accessibility", installed: false, note: "fixture" }),
			execute: async () => { desktopCalls++; return { path: "accessibility", chats: [] }; },
		},
		openURL: async (url) => { opened.push(url); },
		fetcher: wire(async (request) => {
			const url = new URL(request.url);
			reads.push(url.pathname);
			switch (url.pathname) {
				case "/api/auth.test":
					return Response.json({ ok: true, team_id: "T1" });
				case "/api/conversations.info":
					return Response.json({ ok: true, channel: { id: url.searchParams.get("channel"), name: "general" } });
				case "/api/conversations.list":
					return Response.json({ ok: true, channels: [{ id: "C1", name: "general" }] });
				case "/api/chat.postMessage":
					posts.push(await request.json());
					if (posting === "lost") throw new MessagingError("transport", "Uncertain delivery");
					return Response.json({ ok: true, channel: "C1", ts: "1" });
				case "/api/conversations.history":
					return Response.json({ ok: true, messages: [{ ts: "1", text: "hello" }] });
				case "/api/users.profile.set":
					admin.push(await request.json());
					return Response.json({ ok: true, profile: { status_text: "hello" } });
				case "/api/dnd.info":
					return Response.json({ ok: true, dnd_enabled: false, next_dnd_start_ts: 0, next_dnd_end_ts: 0 });
				case "/api/dnd.setSnooze":
					admin.push(await request.json());
					return Response.json({ ok: true, snooze_enabled: true, snooze_endtime: 1800 });
				case "/api/dnd.endSnooze":
					admin.push(await request.json());
					return Response.json({ ok: true, snooze_enabled: false });
				default: throw new MessagingError("fixture", `Unexpected fixture route ${url.pathname}`);
			}
		}),
	};
	return {
		io, output, posts, reads, opened, admin,
		desktopCalls: () => desktopCalls,
		setToken: (value: string | undefined) => { token = value; },
		loseResponse: () => { posting = "lost"; },
		result: () => record(json(text(output.at(-1)))),
	};
}
