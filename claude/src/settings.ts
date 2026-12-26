/** OMO's MCP servers and global instructions, for Claude Code. Nothing changes until `apply` is called. */
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeDir, stateDir, writeAtomically } from "./claude.ts";
import { isRecord, type Json, parseJson, text } from "./json.ts";
import { omoServers } from "./mcp-headers.ts";
import { omoAgentDir } from "./omo.ts";

export interface SettingsPlan {
	servers: { name: string; config: Json }[];
	/** Servers Claude Code already has under the same name. */
	present: string[];
	unsupported: { name: string; reason: string }[];
	/** Sections of OMO's global AGENTS.md that the user's CLAUDE.md does not already contain. */
	instructions: string | undefined;
	skippedSections: number;
}

interface Applied {
	servers: Record<string, string>;
	rule: string | undefined;
}

const RULE_FILE = "omo-instructions.md";

function claudeConfigFile(env: NodeJS.ProcessEnv): string {
	return env.CLAUDE_CONFIG_DIR ? join(env.CLAUDE_CONFIG_DIR, ".claude.json") : join(homedir(), ".claude.json");
}

function readObject(path: string): Json {
	if (!existsSync(path)) return {};
	const value = parseJson(readFileSync(path, "utf8"));
	if (!value) throw new Error(`${path} is not valid JSON`);
	return value;
}

function keysOf(value: unknown): string[] {
	return isRecord(value) ? Object.keys(value) : [];
}

function pluginServers(env: NodeJS.ProcessEnv): string[] {
	const enabled = readObject(join(claudeDir(env), "settings.json")).enabledPlugins;
	const installed = readObject(join(claudeDir(env), "plugins", "installed_plugins.json")).plugins;
	if (!isRecord(enabled) || !isRecord(installed)) return [];
	return Object.entries(installed).flatMap(([id, installs]) => {
		if (enabled[id] !== true || !Array.isArray(installs)) return [];
		return installs.flatMap((install) => {
			const root = isRecord(install) ? text(install.installPath) : undefined;
			if (!root || !existsSync(root)) return [];
			return keysOf(readObject(join(root, ".mcp.json")).mcpServers);
		});
	});
}

const isLiteral = (value: unknown): boolean => typeof value === "string";
const COMMAND = fileURLToPath(new URL("../bin/claude-mods", import.meta.url));

/** OMO-only fields are dropped; the ones Claude Code shares keep their value. A string says why it cannot be copied. */
function toClaudeServer(name: string, server: Json): Json | string {
	if (server.disabled === true || server.enabled === false) return "turned off in OMO";
	const timeout = typeof server.requestTimeoutMs === "number" ? { timeout: server.requestTimeoutMs } : {};
	if (typeof server.command === "string") {
		const args = Array.isArray(server.args) ? server.args : [];
		const values = isRecord(server.env) ? server.env : {};
		if (![...args, ...Object.values(values)].every(isLiteral)) return "it reads a secret by reference, which Claude Code cannot do for a local server; add it yourself with claude mcp add";
		return { type: "stdio", command: server.command, args, ...(isRecord(server.env) ? { env: values } : {}), ...timeout };
	}
	if (typeof server.url !== "string") return "it has neither a command nor a url";
	const headers = Object.entries(isRecord(server.headers) ? server.headers : {});
	const literal = headers.filter(([, value]) => isLiteral(value));
	const byReference = literal.length < headers.length;
	if (byReference && !/^[\w.-]+$/.test(name)) return "its name cannot be passed to the header helper";
	return {
		type: server.type === "sse" ? "sse" : "http",
		url: server.url,
		...(literal.length ? { headers: Object.fromEntries(literal) } : {}),
		...(byReference ? { headersHelper: `'${COMMAND.replaceAll("'", "'\\''")}' mcp-headers ${name}` } : {}),
		...timeout,
	};
}

function sections(markdown: string): string[] {
	return markdown.split(/\n(?=## )/).map((section) => section.trim()).filter(Boolean);
}

export function planSettings(env = process.env): SettingsPlan {
	const known = new Set([...keysOf(readObject(claudeConfigFile(env)).mcpServers), ...pluginServers(env)]);
	const plan: SettingsPlan = { servers: [], present: [], unsupported: [], instructions: undefined, skippedSections: 0 };
	for (const [name, server] of Object.entries(omoServers(env))) {
		const config = isRecord(server) ? toClaudeServer(name, server) : "it is not a server description";
		if (known.has(name)) plan.present.push(name);
		else if (typeof config === "string") plan.unsupported.push({ name, reason: config });
		else plan.servers.push({ name, config });
	}
	const agentsPath = join(omoAgentDir(env), "AGENTS.md");
	if (existsSync(agentsPath)) {
		const claudePath = join(claudeDir(env), "CLAUDE.md");
		const own = existsSync(claudePath) ? readFileSync(claudePath, "utf8") : "";
		const all = sections(readFileSync(agentsPath, "utf8"));
		const missing = all.filter((section) => !own.includes(section));
		plan.skippedSections = all.length - missing.length;
		if (missing.length) plan.instructions = missing.join("\n\n");
	}
	return plan;
}

function appliedPath(env: NodeJS.ProcessEnv): string {
	return join(stateDir(env), "settings-from-omo.json");
}

const digest = (content: string): string => createHash("sha256").update(content).digest("hex");

function readApplied(env: NodeJS.ProcessEnv): Applied {
	const { servers, rule } = readObject(appliedPath(env));
	return { servers: isRecord(servers) ? Object.fromEntries(Object.entries(servers).map(([name, hash]) => [name, String(hash)])) : {}, rule: text(rule) };
}

/** Fingerprint of a server as Claude Code stores it now, so a later change by the user is noticed. */
function storedServer(name: string, env: NodeJS.ProcessEnv): string | undefined {
	const servers = readObject(claudeConfigFile(env)).mcpServers;
	return isRecord(servers) && name in servers ? digest(JSON.stringify(servers[name])) : undefined;
}

function storedRule(env: NodeJS.ProcessEnv): string | undefined {
	const path = rulePath(env);
	return existsSync(path) ? digest(readFileSync(path, "utf8")) : undefined;
}

function rulePath(env: NodeJS.ProcessEnv): string {
	return join(claudeDir(env), "rules", RULE_FILE);
}

export interface AppliedSettings {
	added: string[];
	failed: { name: string; reason: string }[];
	ruleFile: string | undefined;
}

export function applySettings(plan: SettingsPlan, env = process.env): AppliedSettings {
	const added: string[] = [];
	const failed: AppliedSettings["failed"] = [];
	const applied = readApplied(env);
	for (const { name, config } of plan.servers) {
		const run = addServerKeepingSecretsOffTheCommandLine(name, config, env);
		if (run.status === 0) {
			added.push(name);
			applied.servers[name] = storedServer(name, env) ?? "";
		} else failed.push({ name, reason: (run.stderr || run.stdout || run.error?.message || "unknown error").trim() });
	}
	const path = rulePath(env);
	const current = storedRule(env);
	const free = current === undefined || current === applied.rule;
	if (plan.instructions && !free) failed.push({ name: path, reason: "it already exists and was not written by claude-mods, or was edited since" });
	if (plan.instructions && free) {
		const content = `<!-- Copied from OMO's global AGENTS.md by claude-mods. Delete this file to undo. -->\n\n${plan.instructions}\n`;
		writeAtomically(path, content);
		applied.rule = digest(content);
	}
	if (Object.keys(applied.servers).length || applied.rule) writeAtomically(appliedPath(env), JSON.stringify(applied));
	return { added, failed, ruleFile: plan.instructions && free ? path : undefined };
}

function addServerKeepingSecretsOffTheCommandLine(name: string, config: Json, env: NodeJS.ProcessEnv): SpawnSyncReturns<string> {
	return spawnSync("claude", ["mcp", "add-json", "--scope", "user", name, "-"], { env, input: JSON.stringify(config), encoding: "utf8" });
}

/** Removes what `applySettings` added and nobody changed since. */
export function removeSettings(env = process.env): { servers: string[]; ruleFile: boolean } {
	const applied = readApplied(env);
	const servers = Object.entries(applied.servers)
		.filter(([name, hash]) => storedServer(name, env) === hash)
		.map(([name]) => name)
		.filter((name) => spawnSync("claude", ["mcp", "remove", "--scope", "user", name], { env, stdio: "ignore" }).status === 0);
	const ruleFile = applied.rule !== undefined && storedRule(env) === applied.rule;
	if (ruleFile) rmSync(rulePath(env));
	rmSync(appliedPath(env), { force: true });
	const state = stateDir(env);
	if (existsSync(state) && readdirSync(state).length === 0) rmdirSync(state);
	return { servers, ruleFile };
}
