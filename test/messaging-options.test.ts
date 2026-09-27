import { expect, test } from "bun:test";
import { parseOptions } from "../src/modules/messaging/options.ts";

test.each(["0", "-1", "1.5", "NaN", "1001"])("rejects an invalid message limit when given %s", (limit) => {
	// Given / When / Then
	expect(() => parseOptions(["read", "C1", "-n", limit])).toThrow();
});

test("preserves literal option-like text when the separator is supplied", () => {
	// Given
	const argv = ["send", "--yes", "--json", "--", "C1", "--yes"];
	// When
	const options = parseOptions(argv);
	// Then
	expect(options).toEqual({ json: true, command: { kind: "send", chat: "C1", text: "--yes" } });
});

test("parses Slack desktop controls with explicit confirmation state", () => {
	expect(parseOptions(["open", "general"]).command).toEqual({ kind: "open", chat: "general" });
	expect(parseOptions(["open"]).command).toEqual({ kind: "open" });
	expect(parseOptions(["unread"]).command).toEqual({ kind: "unread" });
	expect(parseOptions(["status-set", "In a meeting", "--emoji", ":calendar:", "--expires", "1h"]).command).toEqual({
		kind: "status-set", text: "In a meeting", emoji: ":calendar:", expires: "1h", yes: false,
	});
	expect(parseOptions(["status-set", "Focus", "--yes"]).command).toEqual({
		kind: "status-set", text: "Focus", emoji: "", expires: "today", yes: true,
	});
	expect(parseOptions(["status-clear", "--yes"]).command).toEqual({ kind: "status-clear", yes: true });
	expect(parseOptions(["dnd", "status"]).command).toEqual({ kind: "dnd", action: "status", yes: false });
	expect(parseOptions(["dnd", "on", "45", "--yes"]).command).toEqual({ kind: "dnd", action: "on", minutes: 45, yes: true });
	expect(parseOptions(["dnd", "off"]).command).toEqual({ kind: "dnd", action: "off", yes: false });
});

test.each([
	["status-set", "Focus", "--expires", "bogus"],
	["status-set", "Focus", "--emoji", "calendar"],
	["dnd", "on", "1441", "--yes"],
	["dnd", "off", "extra", "--yes"],
].map((argv) => ({ argv })))("rejects invalid Slack desktop control argv %j", ({ argv }) => {
	expect(() => parseOptions(argv)).toThrow();
});

test.each([
	["send", "C1", " "],
	["send", "C1", "text", "--yes", "extra"],
	["login", "xoxp-secret"],
	["delete", "C1"],
	["call", "C1"],
	["leave", "C1"],
].map((argv) => ({ argv })))("rejects out-of-contract input when argv is %j", ({ argv }) => {
	// Given / When / Then
	expect(() => parseOptions(argv)).toThrow();
});
