import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { basename, join } from "node:path";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.ts";
import { dashboardDir } from "./config.ts";
import { THINKING_LEVELS } from "./requests.ts";

interface PluginItem { name: string; description?: string; path?: string; scope?: string }
interface McpItem { name: string; kind: string; target?: string; source: string; enabled?: boolean; removable: boolean; status?: "connected" | "connecting" | "failed" | "disabled" | "idle"; error?: string }
export interface PluginsSnapshot {
	sessionId: string;
	updatedAt: number;
	skills: PluginItem[];
	prompts: Array<{ name: string; description?: string }>;
	mcp: McpItem[];
	models: Array<{ provider: string; id: string; name?: string; reasoning?: boolean; contextWindow?: number }>;
	thinkingLevels: readonly string[];
	current: { provider?: string; model?: string; thinking?: string };
}

/** Never copy declaration objects: they can contain credentials, headers and process environment. */
function mcpItem(name: string, raw: unknown, source: string, trusted = true): McpItem | undefined {
	if (!isRecord(raw)) return undefined;
	const kind = typeof raw.type === "string" ? raw.type : typeof raw.url === "string" ? "http" : "stdio";
	let target: string | undefined;
	if (typeof raw.url === "string") {
		try {
			const url = new URL(raw.url);
			if (url.protocol === "https:" || url.protocol === "http:") target = url.origin;
		} catch {
			// Invalid or unresolved config references have no safe endpoint to publish.
		}
	} else if (typeof raw.command === "string") {
		if (!/\s/.test(raw.command)) target = basename(raw.command);
	}
	return { name, kind, ...(target ? { target } : {}), source, enabled: trusted && raw.enabled !== false, removable: false };
}

/** Raw config is deliberately not interpolated: env and token values never enter the snapshot. */
export function configuredMcp(ctx: Pick<ExtensionContext, "agentDir" | "cwd" | "isProjectTrusted">): McpItem[] {
	const global = join(ctx.agentDir, "mcp.json");
	const paths = [global, join(ctx.cwd, ".senpi", "mcp.json"), join(ctx.cwd, ".omo", "mcp.json")];
	const configs = paths.map((path) => ({ path, raw: readJson<unknown>(path, undefined) }));
	const importClaude = configs.some(({ raw }) => isRecord(raw) && isRecord(raw.settings) && Array.isArray(raw.settings.importConfigs) && raw.settings.importConfigs.includes("claude"));
	if (importClaude) configs.splice(1, 0, { path: join(ctx.cwd, ".mcp.json"), raw: readJson<unknown>(join(ctx.cwd, ".mcp.json"), undefined) });
	const servers = new Map<string, McpItem>();
	for (const { path, raw } of configs) {
		if (!isRecord(raw) || !isRecord(raw.mcpServers)) continue;
		const trusted = path === global || ctx.isProjectTrusted();
		for (const [name, config] of Object.entries(raw.mcpServers)) {
			if (!trusted && servers.get(name)?.source === global) continue;
			const item = mcpItem(name, config, path, trusted);
			if (item) servers.set(name, { ...item, removable: path === global });
		}
	}
	return [...servers.values()];
}

export function pluginsSnapshot(pi: Pick<ExtensionAPI, "getCommands" | "getMcpServers" | "getThinkingLevel">, ctx: ExtensionContext, model = ctx.model, inventory?: unknown): PluginsSnapshot {
	const commands = pi.getCommands();
	const mcp = new Map(configuredMcp(ctx).map((item) => [item.name, item]));
	for (const server of pi.getMcpServers()) {
		// Configured entries take precedence over extension registrations, as in the native gateway.
		const existing = mcp.get(server.name);
		if (existing && (existing.source === join(ctx.agentDir, "mcp.json") || ctx.isProjectTrusted())) continue;
		const item = mcpItem(server.name, server.config, server.extensionPath);
		if (item) mcp.set(server.name, item);
	}
	if (isRecord(inventory) && Array.isArray(inventory.servers)) {
		for (const server of inventory.servers) {
			if (isRecord(server) && typeof server.name === "string" && !mcp.has(server.name)) mcp.set(server.name, { name: server.name, kind: "unknown", source: "engine", removable: false });
		}
	}
	return {
		sessionId: ctx.sessionManager.getSessionId(), updatedAt: Date.now(),
		skills: commands.filter((command) => command.source === "skill").map((command) => ({
			name: command.name, ...(command.description ? { description: command.description } : {}),
			...(command.sourceInfo?.path ? { path: command.sourceInfo.path } : {}),
			...(command.sourceInfo?.scope ? { scope: command.sourceInfo.scope } : {}),
		})),
		prompts: commands.filter((command) => command.source === "prompt").map((command) => ({
			name: command.name, ...(command.description ? { description: command.description } : {}),
		})),
		mcp: [...mcp.values()].map((item) => {
			const live = isRecord(inventory) && Array.isArray(inventory.servers) ? inventory.servers.find((server: unknown) => isRecord(server) && server.name === item.name) : undefined;
			const state = isRecord(live) ? live.status : undefined;
			const status = item.enabled === false || state === "disabled" || state === "blocked" ? "disabled"
				: state === "connected" ? "connected"
				: state === "connecting" || state === "reconnecting" ? "connecting"
				: state === "failed" || state === "error" || state === "degraded" || state === "needs_auth" || state === "needs_client_registration" ? "failed"
				// The engine answered and holds no connection for it yet: it starts on first use.
				// Any other state with an error on record is a failure, never "not checked".
				: isRecord(live) && typeof live.lastError === "string" && live.lastError ? "failed"
				: state === "idle" || (isRecord(inventory) && Array.isArray(inventory.servers) && state === undefined) ? "idle" : undefined;
			// Native error text can contain resolved credentials; publish a fixed diagnostic instead.
			return { ...item, ...(status ? { status } : {}), ...(isRecord(live) && typeof live.lastError === "string" && live.lastError ? { error: "MCP connection failed; inspect /mcp status locally" } : {}) };
		}),
		models: ctx.modelRegistry.getAvailable().map((model) => ({
			provider: model.provider, id: model.id, name: model.name, reasoning: model.reasoning, contextWindow: model.contextWindow,
		})),
		thinkingLevels: THINKING_LEVELS,
		current: { ...(model ? { provider: model.provider, model: model.id } : {}), thinking: pi.getThinkingLevel() },
	};
}

export function writePlugins(dataDir: string, pane: string, snapshot: PluginsSnapshot): void {
	writeJsonAtomic(join(dashboardDir(dataDir), "plugins", `${pane.replace(/[^\w.-]/g, "_")}.json`), snapshot);
}
