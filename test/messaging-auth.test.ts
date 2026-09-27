import { expect, test } from "bun:test";
import { activePath, messagingCommand } from "../src/modules/messaging/index.ts";
import { Keychain, parseToken } from "../src/modules/messaging/keychain.ts";
import { MessagingError } from "../src/modules/messaging/types.ts";
import type { ProcessRequest } from "../src/modules/messaging/process.ts";
import { commandFixture, sandbox, wire } from "./messaging-fixtures.ts";

test("writes a token only to security stdin when logging in", async () => {
	// Given
	const calls: ProcessRequest[] = [];
	const keychain = new Keychain(async (request) => { calls.push(request); return { code: 0, stdout: "" }; }, "darwin");
	// When
	await keychain.set("slack", "xoxp-private");
	// Then
	expect(calls).toHaveLength(1);
	expect(calls[0]?.command).toBe("/usr/bin/security");
	expect(calls[0]?.args).toEqual(["-i"]);
	expect(calls[0]?.input).toContain(' -w "xoxp-private"');
});

test("returns no credential only when Keychain reports item not found", async () => {
	// Given
	const keychain = new Keychain(async () => ({ code: 44, stdout: "" }), "darwin");
	// When
	const token = await keychain.get("slack");
	// Then
	expect(token).toBeUndefined();
});

test("reports locked Keychain instead of selecting fallback when access fails", async () => {
	// Given
	const keychain = new Keychain(async () => ({ code: 36, stdout: "sensitive diagnostics" }), "darwin");
	// When
	const result = keychain.get("slack");
	// Then
	await expect(result).rejects.toMatchObject({ code: "keychain" });
});

test("does not echo secret diagnostics when Keychain cannot store a token", async () => {
	// Given
	const secret = "xoxp-private";
	const keychain = new Keychain(async () => ({ code: 1, stdout: secret }), "darwin");
	// When
	const result = keychain.set("slack", secret);
	// Then
	await expect(result).rejects.toMatchObject({ code: "keychain" });
	await expect(result).rejects.not.toThrow(secret);
});

test.each(["xoxp-a\"\nquit", "xoxp-a;other", "xoxc-cookie"])("rejects invalid token input when it contains %s", (token) => {
	// Given / When / Then
	expect(() => parseToken("slack", token)).toThrow(MessagingError);
});

test.each([
	[undefined, "accessibility"],
	["xoxp-test", "api"],
] as const)("selects the expected path when credential is %s", (token, expected) => {
	// Given / When
	const path = activePath(token);
	// Then
	expect(path.kind).toBe(expected);
});

test("reports only API status when a Keychain token exists", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	// When
	const code = await messagingCommand("slack", ["status", "--json"], fixture.io);
	// Then
	expect(code).toBe(0);
	expect(fixture.result()["path"]).toBe("api");
	expect(fixture.output.join("")).not.toContain("xoxp-fixture");
	expect(fixture.reads).toEqual([]);
});

test("uses the desktop adapter when no token is configured", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	fixture.setToken(undefined);
	// When
	const code = await messagingCommand("slack", ["chats", "--json"], fixture.io);
	// Then
	expect(code).toBe(0);
	expect(fixture.desktopCalls()).toBe(1);
	expect(fixture.reads).toEqual([]);
});

test("does not switch accounts through AX when the API token is rejected", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	const io = { ...fixture.io, fetcher: wire(() => new Response("secret", { status: 401 })) };
	// When
	const code = await messagingCommand("slack", ["chats", "--json"], io);
	// Then
	expect(code).toBe(1);
	expect(fixture.desktopCalls()).toBe(0);
	expect(fixture.result()["code"]).toBe("http_401");
});

test("keeps raw transport errors private when fetch exposes Authorization", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	const io = { ...fixture.io, fetcher: wire(() => { throw new Error("Authorization: Bearer xoxp-fixture"); }) };
	// When
	await messagingCommand("slack", ["chats", "--json"], io);
	// Then
	expect(fixture.result()["code"]).toBe("transport");
	expect(fixture.output.join("")).not.toContain("xoxp-fixture");
});

test("refuses to persist a user token when Discord login cannot verify a bot", async () => {
	// Given
	using box = sandbox();
	const fixture = commandFixture(box.path);
	let stored = false;
	const io = {
		...fixture.io, input: async () => "user.fake.token",
		fetcher: wire(() => Response.json({ bot: false })),
		keychain: { ...fixture.io.keychain, set: async () => { stored = true; } },
	};
	// When
	const code = await messagingCommand("discord", ["login", "--json"], io);
	// Then
	expect(code).toBe(1);
	expect(stored).toBe(false);
	expect(fixture.output.join("")).not.toContain("user.fake.token");
});

test("removes only the local Keychain entry when logging out", async () => {
	// Given
	const calls: ProcessRequest[] = [];
	const keychain = new Keychain(async (request) => { calls.push(request); return { code: 0, stdout: "" }; }, "darwin");
	// When
	await keychain.remove("discord");
	// Then
	expect(calls).toEqual([{ command: "/usr/bin/security", args: ["delete-generic-password", "-s", "omo-extension.messaging.discord", "-a", "omo-extension"] }]);
});
