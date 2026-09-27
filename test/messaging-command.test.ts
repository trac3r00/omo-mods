import { expect, test } from "bun:test";
import { readdirSync, statSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { messagingCommand } from "../src/modules/messaging/index.ts";
import { credentialScope, Drafts } from "../src/modules/messaging/drafts.ts";
import { commandFixture, sandbox } from "./messaging-fixtures.ts";

test("stages exact text privately without posting when asked to draft", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	// When
	const code = await messagingCommand("slack", ["draft", "general", " exact\ntext ", "--json"], fixture.io);
	// Then
	expect(code).toBe(0);
	expect(fixture.result()).toMatchObject({ chat: "C1", text: " exact\ntext ", sent: false });
	expect(fixture.posts).toEqual([]);
	const directory = join(box.path, "messaging", "drafts");
	const files = readdirSync(directory);
	expect(files).toHaveLength(1);
	for (const file of files) {
		expect(statSync(join(directory, file)).mode & 0o777).toBe(0o600);
		expect(readFileSync(join(directory, file), "utf8")).not.toContain("xoxp-fixture");
	}
});

test.each([
	["C1", "different", true],
	["general", "approved", true],
	["C2", "approved", true],
	["C1", "approved ", true],
	["C1", "approved", false],
])("refuses a send when chat %s or text %s or approval %s differs", async (chat, text, yes) => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	await messagingCommand("slack", ["draft", "C1", "approved", "--json"], fixture.io);
	// When
	const code = await messagingCommand("slack", ["send", chat, text, ...(yes ? ["--yes"] : []), "--json"], fixture.io);
	// Then
	expect(code).toBe(1);
	expect(fixture.result()["code"]).toBe("approval");
	expect(fixture.posts).toEqual([]);
});

test("posts once and clears the file when exact staged text is approved", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	await messagingCommand("slack", ["draft", "C1", "approved", "--json"], fixture.io);
	// When
	const code = await messagingCommand("slack", ["send", "C1", "approved", "--yes", "--json"], fixture.io);
	// Then
	expect(code).toBe(0);
	expect(fixture.posts).toHaveLength(1);
	expect(fixture.result()).toMatchObject({ status: "sent", sent: true, chat: "C1" });
	expect(readdirSync(join(box.path, "messaging", "drafts"))).toEqual([]);
});

test("blocks reuse when the matching draft was already sent", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	await messagingCommand("slack", ["draft", "C1", "approved"], fixture.io);
	await messagingCommand("slack", ["send", "C1", "approved", "--yes"], fixture.io);
	// When
	const code = await messagingCommand("slack", ["send", "C1", "approved", "--yes", "--json"], fixture.io);
	// Then
	expect(code).toBe(1);
	expect(fixture.posts).toHaveLength(1);
	expect(fixture.result()["code"]).toBe("approval");
});

test("blocks replay when a POST may have succeeded but its response was lost", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	await messagingCommand("slack", ["draft", "C1", "approved"], fixture.io);
	fixture.loseResponse();
	await messagingCommand("slack", ["send", "C1", "approved", "--yes"], fixture.io);
	// When
	const code = await messagingCommand("slack", ["send", "C1", "approved", "--yes", "--json"], fixture.io);
	// Then
	expect(code).toBe(1);
	expect(fixture.posts).toHaveLength(1);
	expect(fixture.result()["code"]).toBe("approval");
});

test("refuses approval from another account when the token changes", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	await messagingCommand("slack", ["draft", "C1", "approved"], fixture.io);
	fixture.setToken("xoxp-another-account");
	// When
	const code = await messagingCommand("slack", ["send", "C1", "approved", "--yes", "--json"], fixture.io);
	// Then
	expect(code).toBe(1);
	expect(fixture.posts).toEqual([]);
});

test("protects unsent text when a different draft is staged", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	await messagingCommand("slack", ["draft", "C1", "first"], fixture.io);
	// When
	const code = await messagingCommand("slack", ["draft", "C1", "second", "--json"], fixture.io);
	// Then
	expect(code).toBe(1);
	expect(fixture.result()["code"]).toBe("draft_exists");
});

test("refuses an overlong draft before staging it", async () => {
	using box = sandbox();
	const fixture = commandFixture(box.path);
	const code = await messagingCommand("slack", ["draft", "C1", "x".repeat(40_001), "--json"], fixture.io);
	expect(code).toBe(1);
	expect(fixture.result()["code"]).toBe("length");
	expect(await messagingCommand("slack", ["draft", "C1", "short"], fixture.io)).toBe(0);
	expect(fixture.posts).toEqual([]);
});

test("a pre-existing overlong draft stays staged when send rejects before POST", async () => {
	using box = sandbox();
	const fixture = commandFixture(box.path);
	const drafts = new Drafts(box.path);
	const scope = credentialScope("slack", "xoxp-fixture");
	const chat = { id: "C1", name: "general", unread: null };
	const long = "x".repeat(40_001);
	{
		await using lock = await drafts.lock();
		void lock;
		await drafts.stage(scope, chat, long);
	}
	const code = await messagingCommand("slack", ["send", "C1", long, "--yes", "--json"], fixture.io);
	expect(code).toBe(1);
	expect(fixture.result()["code"]).toBe("length");
	expect(fixture.posts).toEqual([]);
	await expect(drafts.stage(scope, chat, long)).resolves.toBeUndefined();
});

test("clears without sending when the user cancels a draft", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	await messagingCommand("slack", ["draft", "C1", "first"], fixture.io);
	// When
	const code = await messagingCommand("slack", ["clear", "C1", "--json"], fixture.io);
	// Then
	expect(code).toBe(0);
	expect(fixture.posts).toEqual([]);
	expect(readdirSync(join(box.path, "messaging", "drafts"))).toEqual([]);
});

test("previews Slack status and DND changes without contacting the API", async () => {
	using box = sandbox();
	const fixture = commandFixture(box.path);
	expect(await messagingCommand("slack", ["status-set", "In a meeting", "--emoji", ":calendar:", "--json"], fixture.io)).toBe(2);
	expect(fixture.result()).toMatchObject({
		confirmation_required: true, action: "set Slack status",
		text: "In a meeting", emoji: ":calendar:", expires: "today",
	});
	expect(fixture.reads).toEqual([]);
	expect(fixture.admin).toEqual([]);

	expect(await messagingCommand("slack", ["dnd", "on", "45", "--json"], fixture.io)).toBe(2);
	expect(fixture.result()).toMatchObject({ confirmation_required: true, action: "enable Slack DND for 45 minutes" });
	expect(fixture.admin).toEqual([]);
});

test("confirmed Slack status and DND changes call their API methods", async () => {
	using box = sandbox();
	const fixture = commandFixture(box.path);
	expect(await messagingCommand("slack", ["status-set", "Focus", "--emoji", ":dart:", "--expires", "1h", "--yes", "--json"], fixture.io)).toBe(0);
	expect(fixture.result()).toMatchObject({ path: "api", status: "updated", text: "Focus", emoji: ":dart:", expires: "1h" });
	expect(await messagingCommand("slack", ["status-clear", "--yes", "--json"], fixture.io)).toBe(0);
	expect(fixture.result()).toMatchObject({ path: "api", status: "cleared" });
	expect(await messagingCommand("slack", ["dnd", "on", "45", "--yes", "--json"], fixture.io)).toBe(0);
	expect(fixture.result()).toMatchObject({ path: "api", dnd: { snooze_enabled: true } });
	expect(await messagingCommand("slack", ["dnd", "off", "--yes", "--json"], fixture.io)).toBe(0);
	expect(fixture.result()).toMatchObject({ path: "api", dnd: { snooze_enabled: false } });
	expect(fixture.admin).toEqual([
		{ profile: { status_text: "Focus", status_emoji: ":dart:", status_expiration: expect.any(Number) } },
		{ profile: { status_text: "", status_emoji: "", status_expiration: 0 } },
		{ num_minutes: 45 },
		{},
	]);
});

test("opens Slack itself or a resolved conversation through URL handlers", async () => {
	using box = sandbox();
	const fixture = commandFixture(box.path);
	expect(await messagingCommand("slack", ["open", "--json"], fixture.io)).toBe(0);
	expect(fixture.opened).toEqual(["slack://open"]);
	expect(await messagingCommand("slack", ["open", "general", "--json"], fixture.io)).toBe(0);
	expect(fixture.opened[1]).toBe("slack://channel?team=T1&id=C1");
	expect(fixture.result()).toMatchObject({ path: "api", chat: { id: "C1", name: "general" } });
});

test("unread preserves unknown counts instead of reporting zero", async () => {
	using box = sandbox();
	const fixture = commandFixture(box.path);
	expect(await messagingCommand("slack", ["unread", "--json"], fixture.io)).toBe(0);
	expect(fixture.result()).toMatchObject({ path: "api", chats: [], unknown: [{ id: "C1", name: "general" }] });
});

test("serializes concurrent sends when two processes target the same draft", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	await messagingCommand("slack", ["draft", "C1", "approved"], fixture.io);
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const fetcher = fixture.io.fetcher;
	if (!fetcher) throw new Error("Missing fixture HTTP");
	const io = { ...fixture.io, fetcher: async (url: string, init: RequestInit) => {
		if (init.method === "POST") { entered.resolve(); await release.promise; }
		return fetcher(url, init);
	} };
	// When
	const first = messagingCommand("slack", ["send", "C1", "approved", "--yes"], io);
	let second: number;
	try {
		await entered.promise;
		second = await messagingCommand("slack", ["send", "C1", "approved", "--yes"], io);
	} finally { release.resolve(); }
	const firstCode = await first;
	// Then
	expect([firstCode, second]).toEqual([0, 1]);
	expect(fixture.posts).toHaveLength(1);
}, 2000);
