import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configuredMcp, pluginsSnapshot, writePlugins } from "../src/modules/dashboard/plugins.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function box(): string {
	const root = mkdtempSync(join(tmpdir(), "dashboard-plugins-"));
	roots.push(root);
	return root;
}

test("plugins snapshot publishes resource paths and available models without configuration secrets", () => {
	const root = box();
	const agentDir = join(root, "agent");
	mkdirSync(agentDir);
	mkdirSync(join(root, ".omo"));
	mkdirSync(join(root, ".senpi"));
	writeFileSync(join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: {
		stdio: { command: "/opt/tools/server", args: ["argument-secret"], env: { API_KEY: "env-secret" } },
		http: { url: "https://user:password-secret@example.com:8443/private?token=query-secret", headers: { Authorization: "header-secret" }, token: "token-secret" },
		disabled: { type: "sse", url: "https://example.org/events", enabled: false },
		inline: { command: "server --token=inline-secret" },
	} }));
	writeFileSync(join(root, ".omo/mcp.json"), JSON.stringify({ mcpServers: { local: { command: "/bin/local" } } }));
	writeFileSync(join(root, ".senpi/mcp.json"), JSON.stringify({ mcpServers: { senpi: { command: "/bin/senpi-server" } } }));
	const ctx = { agentDir, cwd: root, isProjectTrusted: () => true,
		sessionManager: { getSessionId: () => "session" }, model: { provider: "p", id: "m" },
		modelRegistry: { getAvailable: () => [{ provider: "p", id: "m", name: "Model", reasoning: true, contextWindow: 1000, apiKey: "model-secret", headers: { key: "model-header-secret" } }] },
	} as unknown as ExtensionContext;
	const pi = {
		getThinkingLevel: () => "high",
		getCommands: () => [
			{ name: "skill", source: "skill", description: "Skill", sourceInfo: { path: "/skills/skill/SKILL.md", scope: "user" } },
			{ name: "prompt", source: "prompt", description: "Prompt" },
			{ name: "extension", source: "extension" },
		],
		getMcpServers: () => [
			{ name: "extension", extensionPath: "/extensions/main.ts", config: { command: "/bin/extension", args: ["extension-secret"], env: { key: "other-secret" } } },
			{ name: "stdio", extensionPath: "/extensions/main.ts", config: { command: "/wrong" } },
		],
	} as unknown as ExtensionAPI;

	writePlugins(root, "pane/unsafe", pluginsSnapshot(pi, ctx));
	const text = readFileSync(join(root, "dashboard/plugins/pane_unsafe.json"), "utf8");
	const snapshot = JSON.parse(text);
	expect(snapshot).toMatchObject({
		sessionId: "session", updatedAt: expect.any(Number),
		skills: [{ name: "skill", description: "Skill", path: "/skills/skill/SKILL.md", scope: "user" }],
		prompts: [{ name: "prompt", description: "Prompt" }],
		models: [{ provider: "p", id: "m", name: "Model", reasoning: true, contextWindow: 1000 }],
		thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
		current: { provider: "p", model: "m", thinking: "high" },
	});
	expect(snapshot.mcp).toEqual([
		{ name: "stdio", kind: "stdio", target: "server", source: join(agentDir, "mcp.json"), enabled: true, removable: true },
		{ name: "http", kind: "http", target: "https://example.com:8443", source: join(agentDir, "mcp.json"), enabled: true, removable: true },
		{ name: "disabled", kind: "sse", target: "https://example.org", source: join(agentDir, "mcp.json"), enabled: false, removable: true, status: "disabled" },
		{ name: "inline", kind: "stdio", source: join(agentDir, "mcp.json"), enabled: true, removable: true },
		{ name: "senpi", kind: "stdio", target: "senpi-server", source: join(root, ".senpi/mcp.json"), enabled: true, removable: false },
		{ name: "local", kind: "stdio", target: "local", source: join(root, ".omo/mcp.json"), enabled: true, removable: false },
		{ name: "extension", kind: "stdio", target: "extension", source: "/extensions/main.ts", enabled: true, removable: false },
	]);
	expect(text).not.toContain("secret");
	expect(text).not.toContain("headers");
	expect(text).not.toContain("env");
	expect(text).not.toContain("args");
	expect(text).not.toContain("token");
	const live = pluginsSnapshot(pi, ctx, ctx.model, { servers: [
		{ name: "stdio", status: "connected" },
		{ name: "http", status: "degraded", lastError: "Authorization: header-secret" },
		{ name: "skill-server", status: "connecting", env: { TOKEN: "native-secret" } },
		{ name: "inline", status: "idle" },
		{ name: "senpi", status: "closed", lastError: "connect ECONNREFUSED" },
	] });
	expect(live.mcp.find((item) => item.name === "senpi")).toMatchObject({ status: "failed", error: "MCP connection failed; inspect /mcp status locally" });
	expect(live.mcp.find((item) => item.name === "inline")?.status).toBe("idle");
	expect(live.mcp.find((item) => item.name === "stdio")?.status).toBe("connected");
	expect(live.mcp.find((item) => item.name === "http")).toMatchObject({ status: "failed", error: "MCP connection failed; inspect /mcp status locally" });
	expect(live.mcp.find((item) => item.name === "skill-server")).toEqual({ name: "skill-server", kind: "unknown", source: "engine", removable: false, status: "connecting" });
	// The engine answered without a connection for these: they start on first use.
	expect(live.mcp.find((item) => item.name === "local")?.status).toBe("idle");
	expect(live.mcp.find((item) => item.name === "disabled")?.status).toBe("disabled");
	expect(snapshot.mcp.find((item: { name: string }) => item.name === "local").status).toBeUndefined();
	expect(JSON.stringify(live)).not.toContain("secret");
});

test("untrusted project configuration cannot shadow a trusted server and unsafe URL has no target", () => {
	const root = box();
	const agentDir = join(root, "agent");
	mkdirSync(agentDir);
	mkdirSync(join(root, ".omo"));
	writeFileSync(join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: { shared: { command: "/trusted" }, invalid: { url: "not-a-url" } } }));
	writeFileSync(join(root, ".omo/mcp.json"), JSON.stringify({ mcpServers: { shared: { command: "/untrusted" }, local: { command: "/local" } } }));
	expect(configuredMcp({ agentDir, cwd: root, isProjectTrusted: () => false })).toEqual([
		{ name: "shared", kind: "stdio", target: "trusted", source: join(agentDir, "mcp.json"), enabled: true, removable: true },
		{ name: "invalid", kind: "http", source: join(agentDir, "mcp.json"), enabled: true, removable: true },
		{ name: "local", kind: "stdio", target: "local", source: join(root, ".omo/mcp.json"), enabled: false, removable: false },
	]);
});
