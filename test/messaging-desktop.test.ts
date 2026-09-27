import { expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { Desktop } from "../src/modules/messaging/ax/client.ts";
import { record, json, text } from "../src/modules/messaging/parse.ts";
import type { RunProcess } from "../src/modules/messaging/process.ts";
import { sandbox } from "./messaging-fixtures.ts";

function desktopFixture(path: string) {
	let value = "";
	let truncated = false;
	const actions: string[] = [];
	const chat = "general - Workspace - Slack :: Message #general";
	const run: RunProcess = async (request) => {
		if (request.command === "/usr/bin/xcrun") {
			const output = request.args.at(-1);
			if (!output) throw new Error("Missing compile output");
			await writeFile(output, "test helper placeholder");
			return { code: 0, stdout: "" };
		}
		const input = record(json(request.input ?? ""));
		const action = text(input["action"]);
		actions.push(action);
		switch (action) {
			case "snapshot": return { code: 0, stdout: JSON.stringify({
				truncated, windows: [{ title: "general - Workspace - Slack", nodes: [{
					index: 0, parent: -1, role: "AXTextArea", label: "Message #general",
					value, identifier: "", url: "",
				}] }],
			}) };
			case "draft": value = text(input["text"]); return { code: 0, stdout: '{"status":"drafted","sent":false}' };
			case "clear": value = ""; return { code: 0, stdout: '{"status":"cleared","sent":false}' };
			case "send":
				if (input["text"] !== value) return { code: 1, stdout: '{"error":"Compose mismatch"}' };
				return { code: 0, stdout: '{"status":"submitted","sent":null}' };
			default: throw new Error("Unexpected helper action");
		}
	};
	const desktop = new Desktop(path, { run, installed: () => true, platform: "darwin" });
	return { desktop, chat, actions, value: () => value, edit: (content: string) => { value = content; }, truncate: () => { truncated = true; } };
}

test("enters text without Enter when the AX adapter is asked to draft", async () => {
	// Given
	using box = sandbox();
	const fixture = desktopFixture(box.path);
	// When
	const result = await fixture.desktop.execute("slack", { kind: "draft", chat: "#general", text: "approved" });
	// Then
	expect(result).toMatchObject({ status: "drafted", sent: false, chat: fixture.chat });
	expect(fixture.value()).toBe("approved");
	expect(fixture.actions).toEqual(["snapshot", "draft"]);
});

test("refuses a changed compose box before asking the native helper to send", async () => {
	// Given
	using box = sandbox();
	const fixture = desktopFixture(box.path);
	await fixture.desktop.execute("slack", { kind: "draft", chat: "#general", text: "approved" });
	fixture.edit("user changed this");
	// When
	const result = fixture.desktop.execute("slack", { kind: "send", chat: fixture.chat, text: "approved" });
	// Then
	await expect(result).rejects.toMatchObject({ code: "approval" });
	expect(fixture.actions).not.toContain("send");
});

test("refuses partial chat names when sending through AX", async () => {
	// Given
	using box = sandbox();
	const fixture = desktopFixture(box.path);
	await fixture.desktop.execute("slack", { kind: "draft", chat: "#general", text: "approved" });
	// When
	const result = fixture.desktop.execute("slack", { kind: "send", chat: "#general", text: "approved" });
	// Then
	await expect(result).rejects.toMatchObject({ code: "approval" });
	expect(fixture.actions).not.toContain("send");
});

test("does not claim delivery when the AX helper submits Enter once", async () => {
	// Given
	using box = sandbox();
	const fixture = desktopFixture(box.path);
	await fixture.desktop.execute("slack", { kind: "draft", chat: "#general", text: "approved" });
	// When
	const result = await fixture.desktop.execute("slack", { kind: "send", chat: fixture.chat, text: "approved" });
	// Then
	expect(result).toMatchObject({ status: "submitted", sent: null });
	expect(fixture.actions.filter((action) => action === "send")).toHaveLength(1);
});

test("refuses repeated Enter when an AX send has already been attempted", async () => {
	// Given
	using box = sandbox();
	const fixture = desktopFixture(box.path);
	await fixture.desktop.execute("slack", { kind: "draft", chat: "#general", text: "approved" });
	await fixture.desktop.execute("slack", { kind: "send", chat: fixture.chat, text: "approved" });
	// When
	const result = fixture.desktop.execute("slack", { kind: "send", chat: fixture.chat, text: "approved" });
	// Then
	await expect(result).rejects.toMatchObject({ code: "approval" });
	expect(fixture.actions.filter((action) => action === "send")).toHaveLength(1);
});

test("clears the compose box without Enter when an AX draft is cancelled", async () => {
	// Given
	using box = sandbox();
	const fixture = desktopFixture(box.path);
	await fixture.desktop.execute("slack", { kind: "draft", chat: "#general", text: "approved" });
	// When
	const result = await fixture.desktop.execute("slack", { kind: "clear", chat: "#general" });
	// Then
	expect(result).toMatchObject({ status: "cleared" });
	expect(fixture.value()).toBe("");
	expect(fixture.actions).not.toContain("send");
});

test("refuses compose changes when the AX traversal is truncated", async () => {
	// Given
	using box = sandbox();
	const fixture = desktopFixture(box.path);
	fixture.truncate();
	// When
	const result = fixture.desktop.execute("slack", { kind: "draft", chat: "#general", text: "approved" });
	// Then
	await expect(result).rejects.toMatchObject({ code: "ax_incomplete" });
	expect(fixture.actions).toEqual(["snapshot"]);
});

test("reports an absent Discord app before compiling or probing AX", async () => {
	// Given
	using box = sandbox();
	let invoked = false;
	const desktop = new Desktop(box.path, { platform: "darwin", installed: () => false, run: async () => { invoked = true; return { code: 0, stdout: "" }; } });
	// When
	const result = desktop.execute("discord", { kind: "chats" });
	// Then
	await expect(result).rejects.toMatchObject({ code: "app_missing" });
	expect(invoked).toBe(false);
});
