import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startHubServer } from "../src/hub/hub.ts";
import { lastPage, readTranscript } from "../src/modules/chat/bridge.ts";
import { Inbox, PresenceBoard } from "../src/modules/chat/presence.ts";
import { imageFromDataUrl, projectCommands, projectEvent, projectMessage } from "../src/modules/chat/project.ts";
import { inHerdr } from "../src/shared/herdr.ts";
import { isSessionHost } from "../src/shared/paths.ts";
import { planRemote } from "../src/modules/remote/index.ts";
import { RemoteStore } from "../src/modules/remote/store.ts";
import { isTailscaleAddress } from "../src/shared/remote.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tempDir = (): string => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-chat-"));
	dirs.push(dir);
	return dir;
};

describe("chat projections", () => {
	test("assistant messages keep text, thinking and tool calls; tool results are cut; hidden custom messages are dropped", () => {
		expect(
			projectMessage({
				role: "assistant",
				content: [{ type: "thinking", thinking: "plan" }, { type: "text", text: "Done." }, { type: "toolCall", name: "bash", arguments: { command: "npm test" } }],
				provider: "opencode-go",
				model: "deepseek-v4-flash",
				stopReason: "stop",
				timestamp: 5,
			}),
		).toEqual({ role: "assistant", text: "Done.", thinking: "plan", tools: [{ name: "bash", summary: "npm test" }], stopReason: "stop", model: "opencode-go/deepseek-v4-flash", at: 5 });
		expect(projectMessage({ role: "user", content: [{ type: "text", text: "hi" }, { type: "image", data: "x", mimeType: "image/png" }] })).toEqual({ role: "user", text: "hi", images: 1 });
		expect(projectMessage({ role: "toolResult", toolName: "read", content: [{ type: "text", text: "x".repeat(2_000) }] })?.text.length).toBeLessThan(1_600);
		expect(projectMessage({ role: "custom", customType: "x", display: false, content: "secret" })).toBeUndefined();
	});

	test("stream events map to the few the page draws", () => {
		expect(projectEvent({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "OK" } })).toEqual({ type: "text", delta: "OK" });
		expect(projectEvent({ type: "tool_execution_start", toolCallId: "t1", toolName: "bash", args: { command: "ls -la" } })).toEqual({ type: "tool-start", id: "t1", name: "bash", summary: "ls -la" });
		expect(projectEvent({ type: "agent_settled" })).toEqual({ type: "idle" });
		expect(projectEvent({ type: "extension_ui_request", id: "q", method: "confirm", title: "Go?", message: "sure" })).toEqual({ type: "dialog", dialog: { id: "q", kind: "confirm", title: "Go?", message: "sure" } });
		expect(projectEvent({ type: "extension_ui_request", id: "n", method: "notify", message: "hi", notifyType: "warning" })).toEqual({ type: "notice", level: "warning", text: "hi" });
		expect(projectEvent({ type: "turn_start" })).toBeUndefined();
	});

	test("the palette inserts slash commands and advertised skill syntax", () => {
		expect(projectCommands([{ name: "compact", source: "extension", description: "d" }, { name: "skill:herdr", source: "skill" }])).toEqual([
			{ name: "compact", description: "d", kind: "command", insert: "/compact " },
			{ name: "herdr", description: "", kind: "skill", insert: "$skill:herdr " },
		]);
	});

	test("only base64 image data URLs become attachments", () => {
		expect(imageFromDataUrl("data:image/png;base64,QUJD")).toEqual({ type: "image", data: "QUJD", mimeType: "image/png" });
		expect(imageFromDataUrl("data:text/html;base64,QUJD")).toBeUndefined();
		expect(imageFromDataUrl("https://x/y.png")).toBeUndefined();
	});
});

describe("terminal sessions", () => {
	test("an inbox command is taken exactly once by its owner", () => {
		const inbox = new Inbox(tempDir());
		inbox.push(42, { kind: "prompt", text: "hello", at: 1 });
		inbox.push(42, { kind: "abort", at: 2 });
		expect(inbox.take(7)).toEqual([]);
		expect(inbox.take(42)).toEqual([{ kind: "prompt", text: "hello", at: 1 }, { kind: "abort", at: 2 }]);
		expect(inbox.take(42)).toEqual([]);
	});

	test("a presence counts only while its process is alive and beating", () => {
		const dir = tempDir();
		const board = new PresenceBoard(dir);
		board.write({ pid: 11, sessionId: "a", sessionFile: "/s/a.jsonl", cwd: "/r", busy: true, beat: 1_000 });
		board.write({ pid: 12, sessionId: "b", cwd: "/r", busy: false, beat: 1_000 });
		expect(board.owner("/s/a.jsonl", undefined, 50_000, () => true)?.pid).toBe(11);
		expect(board.owner("/s/a.jsonl", undefined, 50_000, (pid) => pid !== 11)).toBeUndefined();
		expect(board.owner(undefined, "b", 200_000, () => true)).toBeUndefined();
		expect(board.live(200_000, () => true)).toEqual([]);
		expect(readdirSync(dir)).toEqual([]);
	});

	test("the transcript is read up to the last complete line and continues from there", () => {
		const file = join(tempDir(), "s.jsonl");
		const entry = (text: string) => `${JSON.stringify({ type: "message", message: { role: "user", content: text } })}\n`;
		writeFileSync(file, `${JSON.stringify({ type: "session" })}\n${entry("one")}`);
		appendFileSync(file, entry("two").slice(0, 12));
		const first = readTranscript(file);
		expect(first.messages.map((m) => m.text)).toEqual(["one"]);
		appendFileSync(file, entry("two").slice(12));
		expect(readTranscript(file, first.offset).messages.map((m) => m.text)).toEqual(["two"]);
	});
});

describe("session host detection", () => {
	test("the shared host never acts as a Herdr pane, even with an inherited Herdr environment", () => {
		const env = { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1" };
		expect(isSessionHost(["bun", "cli-main.js", "--mode", "rpc", "--multi-session"])).toBe(true);
		expect(isSessionHost(["bun", "omo.js"])).toBe(false);
		expect(inHerdr(env, ["bun", "omo.js"])).toBe(true);
		expect(inHerdr(env, ["bun", "cli-main.js", "--mode", "rpc", "--multi-session"])).toBe(false);
	});
});

describe("remote access", () => {
	test("a pairing code signs a phone in once, its device key survives another serving window, and revoking signs it out", async () => {
		const dir = tempDir();
		const store = new RemoteStore(join(dir, "web-remote.json"));
		const passphrase = store.newPassphrase();
		const code = store.newPairingCode(Date.now());
		const auth = { login: (s: string, d: string) => (store.checkSecret(s, Date.now()) ? store.addDevice(d, Date.now()) : undefined), device: (t: string) => store.checkDevice(t, Date.now()) };
		const sections = () => new Map([["x", { id: "x", title: "X", state: async () => ({ ok: 1 }) }]]);
		const first = await startHubServer({ port: 0, sections, infoPath: join(dir, "a.json") });
		const second = await startHubServer({ port: 0, sections, infoPath: join(dir, "b.json") });
		const portA = 40_000 + Math.floor(Math.random() * 5_000);
		const portB = portA + 5_000;
		const remoteA = await first.remote("127.0.0.1", portA, [`127.0.0.1:${portA}`], "x", auth);
		const remoteB = await second.remote("127.0.0.1", portB, [`127.0.0.1:${portB}`], "x", auth);
		try {
			const login = (port: number, password: string) => fetch(`http://127.0.0.1:${port}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password, device: "iPhone" }) });
			const state = (port: number, token: string) => fetch(`http://127.0.0.1:${port}/api/state/x`, { headers: { "x-omo-token": token } });
			expect((await fetch(`http://127.0.0.1:${portA}/api/state/x`)).status).toBe(401);
			const paired = await login(portA, code);
			expect(paired.status).toBe(200);
			const { token } = (await paired.json()) as { token: string };
			expect((await login(portA, code)).status).toBe(401);
			expect(await (await state(portA, token)).json()).toEqual({ ok: 1 });
			expect((await state(portB, token)).status).toBe(200);
			expect((await login(portB, passphrase)).status).toBe(200);
			expect(store.read().devices.map((d) => d.name)).toEqual(["iPhone", "iPhone"]);
			expect(store.revoke("1")).toBe(1);
			expect((await state(portA, token)).status).toBe(401);
			for (let i = 0; i < 5; i++) await login(portA, "nope");
			expect((await login(portA, passphrase)).status).toBe(429);
			expect((await fetch(`http://127.0.0.1:${portA}/manifest.webmanifest`)).headers.get("content-type")).toContain("manifest");
			const icon = await fetch(`http://127.0.0.1:${portA}/apple-touch-icon.png`);
			expect(icon.headers.get("content-type")).toBe("image/png");
			expect(new Uint8Array(await icon.arrayBuffer()).slice(1, 4)).toEqual(new Uint8Array([0x50, 0x4e, 0x47]));
			expect(isTailscaleAddress("100.101.4.2")).toBe(true);
			expect(isTailscaleAddress("192.168.1.4")).toBe(false);
		} finally {
			await remoteA.close();
			await remoteB.close();
			await first.close();
			await second.close();
		}
	});

	test("remote access goes through Tailscale Serve HTTPS when the tailnet has certificates, else plain HTTP on the address", () => {
		const name = "mac.tail1.ts.net";
		expect(planRemote({ ip: "100.64.0.5", name, https: true }, { port: 47900 })).toEqual({ bind: "127.0.0.1", port: 47900, hosts: [name], url: `https://${name}/`, serve: name });
		expect(planRemote({ ip: "100.64.0.5", name, https: false }, { port: 47900 })).toEqual({ bind: "100.64.0.5", port: 47900, hosts: [`${name}:47900`, "mac:47900", "100.64.0.5:47900"], url: `http://${name}:47900/` });
		expect(planRemote({ ip: "100.64.0.5", name, https: true }, { port: 47900, host: "192.168.1.4" })?.url).toBe(`http://${name}:47900/`);
		expect(planRemote({}, { port: 47900 })).toBeUndefined();
	});

	test("an expired pairing code is refused and the history page slices from the end", () => {
		const store = new RemoteStore(join(tempDir(), "r.json"));
		const code = store.newPairingCode(0);
		expect(store.checkSecret(code, 11 * 60_000)).toBe(false);
		const all = Array.from({ length: 400 }, (_, i) => i);
		expect(lastPage(all)).toEqual({ messages: all.slice(250), earlier: 250 });
		expect(lastPage(all, 250)).toEqual({ messages: all.slice(100, 250), earlier: 100 });
		expect(lastPage(all, 100)).toEqual({ messages: all.slice(0, 100), earlier: 0 });
	});
});
