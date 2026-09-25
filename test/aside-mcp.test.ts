import { afterEach, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conversation, handleMcp, type McpDeps, TOOLS, within, writeMcpConfig } from "../src/modules/aside/mcp.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tempDir = (): string => {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "omo-ext-aside-mcp-")));
	dirs.push(dir);
	return dir;
};

function writeSession(sessionsRoot: string, cwd: string, id: string, lines: unknown[]): string {
	const dir = join(sessionsRoot, `--${cwd.replace(/\//g, "-")}--`);
	mkdirSync(dir, { recursive: true });
	const file = join(dir, `2026-09-24T00-00-00-000Z_${id}.jsonl`);
	writeFileSync(file, `${[{ type: "session", version: 3, id, timestamp: "2026-09-24T00:00:00.000Z", cwd }, ...lines].map((l) => JSON.stringify(l)).join("\n")}\n`);
	return file;
}

const message = (role: string, content: unknown, extra: Record<string, unknown> = {}): unknown => ({ type: "message", message: { role, content, ...extra } });

function fixture(): { deps: McpDeps; shared: string; secretId: string; sharedId: string; agentDir: string } {
	const root = tempDir();
	const agentDir = join(root, "agent");
	const sessionsRoot = join(agentDir, "sessions");
	const dataDir = join(agentDir, "omo-extension");
	const shared = join(root, "work", "app");
	const sibling = join(root, "work", "app-secrets");
	mkdirSync(shared, { recursive: true });
	mkdirSync(sibling, { recursive: true });
	const sharedId = "11111111-aaaa-bbbb-cccc-000000000001";
	const secretId = "22222222-aaaa-bbbb-cccc-000000000002";
	writeSession(sessionsRoot, shared, sharedId, [
		{ type: "session_info", name: "Fix the login bug" },
		message("user", "why does login fail?"),
		message("assistant", [{ type: "thinking", thinking: "private reasoning" }, { type: "text", text: "The token expired." }, { type: "toolCall", name: "bash", arguments: { command: "cat .env" } }]),
		message("toolResult", [{ type: "text", text: "API_KEY=sk-live-123" }], { toolName: "bash" }),
		message("assistant", [{ type: "text", text: "Fixed it." }]),
	]);
	writeSession(sessionsRoot, sibling, secretId, [message("user", "rotate the prod keys")]);
	return { deps: { dataDir, sessionsRoot, alive: () => false }, shared, secretId, sharedId, agentDir };
}

function call(deps: McpDeps, name: string, args: Record<string, unknown> = {}): { text: string; isError: boolean } {
	const response = handleMcp({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } }, deps) as { result: { content: Array<{ text: string }>; isError?: boolean } };
	return { text: response.result.content[0]?.text ?? "", isError: response.result.isError === true };
}

describe("Aside MCP server (read-only)", () => {
	test("speaks the MCP handshake and lists only read-only tools", () => {
		const { deps } = fixture();
		const init = handleMcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, deps) as { result: { protocolVersion: string; capabilities: unknown } };
		expect(init.result.protocolVersion).toBe("2025-06-18");
		expect(init.result.capabilities).toEqual({ tools: {} });
		expect(handleMcp({ jsonrpc: "2.0", method: "notifications/initialized" }, deps)).toBeUndefined();
		const list = handleMcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }, deps) as { result: { tools: typeof TOOLS } };
		expect(list.result.tools.map((t) => t.name)).toEqual(["omo_folders", "omo_sessions", "omo_session_read"]);
		expect(list.result.tools.every((t) => t.annotations.readOnlyHint)).toBe(true);
		expect(handleMcp({ jsonrpc: "2.0", id: 3, method: "tools/unknown" }, deps)).toMatchObject({ error: { code: -32601 } });
	});

	test("shares nothing until a folder is installed", () => {
		const { deps } = fixture();
		expect(call(deps, "omo_sessions")).toMatchObject({ isError: true });
		expect(call(deps, "omo_sessions").text).toContain("/aside mcp install");
	});

	test("lists and reads sessions only inside shared folders, by path segment", () => {
		const { deps, shared, sharedId, secretId } = fixture();
		writeMcpConfig(deps.dataDir, { folders: [shared] });
		const list = call(deps, "omo_sessions");
		expect(list.text).toContain(`${sharedId} | Fix the login bug | ${shared}`);
		expect(list.text).not.toContain(secretId);
		expect(call(deps, "omo_session_read", { session: secretId })).toMatchObject({ isError: true });
		expect(call(deps, "omo_sessions", { folder: join(shared, "..", "app-secrets") })).toMatchObject({ isError: true });
	});

	test("reads what was said, leaving out tool outputs and thinking", () => {
		const { deps, shared, sharedId } = fixture();
		writeMcpConfig(deps.dataDir, { folders: [shared] });
		const read = call(deps, "omo_session_read", { session: sharedId.slice(0, 8) });
		expect(read.isError).toBe(false);
		expect(read.text).toContain("why does login fail?");
		expect(read.text).toContain("The token expired.");
		expect(read.text).toContain("(used tools: bash)");
		expect(read.text).toContain("Status: saved");
		expect(read.text).not.toContain("sk-live-123");
		expect(read.text).not.toContain("cat .env");
		expect(read.text).not.toContain("private reasoning");
		expect(call(deps, "omo_session_read", { session: sharedId, last: 1 }).text).not.toContain("why does login fail?");
	});

	test("folds tool-only turns so the latest entries stay readable", () => {
		const tools = (...names: string[]) => ({ role: "assistant" as const, text: "", tools: names.map((name) => ({ name, summary: "" })) });
		expect(conversation([{ role: "user", text: "run the tests" }, tools("bash"), tools("bash", "read"), { role: "assistant", text: "All green." }, tools("edit")])).toEqual([
			"[user]\nrun the tests",
			"[OmO worked: used bash x2, read]",
			"[OmO]\nAll green.",
			"[OmO worked: used edit]",
		]);
	});

	test("containment follows real paths", () => {
		const root = tempDir();
		mkdirSync(join(root, "a"));
		mkdirSync(join(root, "a-b"));
		mkdirSync(join(root, "outside"));
		symlinkSync(join(root, "outside"), join(root, "a", "link"));
		expect(within(join(root, "a"), join(root, "a", "x"))).toBe(true);
		expect(within(join(root, "a"), join(root, "a-b"))).toBe(false);
		expect(within(join(root, "a"), join(root, "a", "link"))).toBe(false);
	});

	test("the CLI serves it over stdio", async () => {
		const { shared, sharedId, agentDir, deps } = fixture();
		writeMcpConfig(deps.dataDir, { folders: [shared] });
		const child = spawn(process.execPath, [join(import.meta.dir, "..", "bin", "omo-extension.ts"), "aside-mcp"], { env: { ...process.env, OMO_CODING_AGENT_DIR: agentDir }, stdio: ["pipe", "pipe", "inherit"] });
		const responses: Array<{ id: number; result: { content?: Array<{ text: string }> } }> = [];
		const done = new Promise<void>((resolve, reject) => {
			let buffer = "";
			child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
				buffer += chunk;
				const lines = buffer.split("\n");
				buffer = lines.pop() ?? "";
				for (const line of lines) if (line.trim()) responses.push(JSON.parse(line));
				if (responses.length === 2) resolve();
			});
			child.on("exit", (code) => reject(new Error(`aside-mcp exited early (${code})`)));
		});
		child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } })}\n`);
		child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
		child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "omo_sessions", arguments: {} } })}\n`);
		try {
			await done;
		} finally {
			child.kill();
		}
		expect(responses.map((r) => r.id)).toEqual([1, 2]);
		expect(responses[1]?.result.content?.[0]?.text).toContain(sharedId);
	}, 15_000);
});
