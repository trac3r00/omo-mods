import type { ExtensionContext } from "@code-yeongyu/senpi";
import { randomUUID } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord } from "../../shared/data.ts";

export type McpConfig =
	| { type: "stdio"; command: string; args?: string[]; env?: Record<string, string> }
	| { type: "http" | "sse"; url: string; headers?: Record<string, string> };
export type McpRequest = { action: "mcp"; op: "add"; name: string; config: McpConfig } | { action: "mcp"; op: "remove"; name: string } | { action: "mcp"; op: "reconnect"; name: string };

function stringMap(raw: unknown): Record<string, string> {
	if (!isRecord(raw) || Object.values(raw).some((value) => typeof value !== "string")) throw new Error("MCP environment and headers must contain string values");
	return Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, String(value)]));
}

export function parseMcpRequest(raw: Record<string, unknown>): McpRequest {
	if (typeof raw.name !== "string" || !/^[A-Za-z0-9._-]{1,128}$/.test(raw.name) || ["__proto__", "constructor", "prototype"].includes(raw.name)) throw new Error("Invalid MCP server name");
	if (raw.op === "remove" || raw.op === "reconnect") return { action: "mcp", op: raw.op, name: raw.name };
	if (raw.op !== "add" || !isRecord(raw.config)) throw new Error("MCP add needs a server config");
	const config = raw.config;
	const type = config.type ?? (config.url === undefined ? "stdio" : "http");
	let parsed: McpConfig;
	if (type === "stdio") {
		if (typeof config.command !== "string" || !config.command.trim() || config.command.includes("\0") || config.url !== undefined || config.headers !== undefined) throw new Error("Invalid stdio MCP config");
		if (config.args !== undefined && (!Array.isArray(config.args) || config.args.some((arg) => typeof arg !== "string"))) throw new Error("MCP args must be strings");
		parsed = { type, command: config.command, ...(Array.isArray(config.args) ? { args: config.args.map(String) } : {}), ...(config.env === undefined ? {} : { env: stringMap(config.env) }) };
	} else if (type === "http" || type === "sse") {
		if (typeof config.url !== "string" || config.command !== undefined || config.args !== undefined || config.env !== undefined) throw new Error("Invalid remote MCP config");
		let url: URL;
		try { url = new URL(config.url); } catch { throw new Error("Invalid MCP URL"); }
		if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("MCP URL must use HTTP or HTTPS");
		parsed = { type, url: config.url, ...(config.headers === undefined ? {} : { headers: stringMap(config.headers) }) };
	} else throw new Error("Invalid MCP transport");
	if (Object.keys(config).some((key) => !["type", "command", "args", "env", "url", "headers"].includes(key))) throw new Error("Unknown MCP config field");
	return { action: "mcp", op: "add", name: raw.name, config: parsed };
}

export interface McpOutcome { id: string; ok: boolean; error?: string }

/**
 * MCP changes the panel asked for during a turn, latest per server (`id` is the panel request it answers).
 * Once the session is idle and no reload veto stands, every config edit is applied, then the session reloads
 * once. Each request ends with an outcome; a veto or busy session keeps them all queued for the next try.
 */
export class McpQueue {
	private readonly pending = new Map<string, { request: McpRequest; id: string }>();

	/** Returns the id of an earlier queued request for the same server that this one replaces, so it can be answered. */
	add(request: McpRequest, id: string): string | undefined {
		const replaced = this.pending.get(request.name)?.id;
		this.pending.set(request.name, { request, id });
		return replaced;
	}

	/** `apply` gets each request's position: edits in one flush need distinct backup stamps (`mcp.json.bak-<now>`). */
	async flush(ctx: Pick<ExtensionContext, "isIdle" | "isCompacting" | "checkReloadVeto">, apply: (request: McpRequest, index: number) => Promise<() => Promise<void>>): Promise<McpOutcome[]> {
		if (!this.pending.size || !ctx.isIdle() || ctx.isCompacting?.()) return [];
		if ((await ctx.checkReloadVeto?.())?.cancelled) return [];
		const entries = [...this.pending.values()];
		this.pending.clear();
		const outcomes: McpOutcome[] = [];
		const applied: string[] = [];
		let reload: (() => Promise<void>) | undefined;
		for (const [index, { request, id }] of entries.entries()) {
			try {
				reload = await apply(request, index);
				applied.push(id);
			} catch (error) {
				outcomes.push({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
			}
		}
		if (!reload) return outcomes;
		try {
			await reload();
			return [...applied.map((id) => ({ id, ok: true })), ...outcomes];
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return [...applied.map((id) => ({ id, ok: false, error: message })), ...outcomes];
		}
	}
}

/** Full reload is the public lifecycle API; the native service is session-owned, not getMcpService(). */
export async function applyMcpRequest(request: McpRequest, ctx: Pick<ExtensionContext, "agentDir" | "isIdle" | "isCompacting" | "requestReload" | "checkReloadVeto">, known: readonly string[], now = Date.now()): Promise<() => Promise<void>> {
	if (!ctx.requestReload) throw new Error("This host does not expose MCP reload");
	if (!ctx.isIdle() || ctx.isCompacting?.()) throw new Error("MCP changes require an idle session; retry after the current turn");
	if ((await ctx.checkReloadVeto?.())?.cancelled) throw new Error("Session reload is currently blocked");
	const path = join(ctx.agentDir, "mcp.json");
	let text = "";
	let raw: unknown = {};
	try {
		if (existsSync(path)) { text = readFileSync(path, "utf8"); raw = JSON.parse(text); }
	} catch { throw new Error("Cannot read MCP config; existing file was not changed"); }
	if (!isRecord(raw) || (raw.mcpServers !== undefined && !isRecord(raw.mcpServers))) throw new Error("Invalid existing MCP config");
	const servers = { ...(isRecord(raw.mcpServers) ? raw.mcpServers : {}) };
	if (request.op === "reconnect") {
		if (!known.includes(request.name) && !Object.hasOwn(servers, request.name)) throw new Error("Unknown MCP server");
	} else {
		if (request.op === "remove") {
			if (!Object.hasOwn(servers, request.name)) throw new Error("Cannot remove this server: it is registered by an extension, built-in, or project, not the user's mcp.json");
			delete servers[request.name];
		} else {
			if (Object.hasOwn(servers, request.name) || known.includes(request.name)) throw new Error("MCP server already exists");
			servers[request.name] = request.config;
		}
		const temp = `${path}.${randomUUID()}.tmp`;
		let created = false;
		try {
			mkdirSync(ctx.agentDir, { recursive: true });
			if (text) copyFileSync(path, `${path}.bak-${now}`, 1);
			const indent = /\r?\n([ \t]+)"/.exec(text)?.[1] ?? "  ";
			const fd = openSync(temp, "wx", 0o600);
			created = true;
			try { writeFileSync(fd, JSON.stringify({ ...raw, mcpServers: servers }, null, indent) + (text.endsWith("\n") ? "\n" : "")); }
			finally { closeSync(fd); }
			renameSync(temp, path);
		} catch { throw new Error("Cannot update MCP config; inspect mcp.json and its backup"); }
		finally { if (created) rmSync(temp, { force: true }); }
	}
	const reload = ctx.requestReload.bind(ctx);
	return async () => {
		try { await reload(); } catch { throw new Error("MCP config saved but session reload failed; use /reload when idle"); }
	};
}
