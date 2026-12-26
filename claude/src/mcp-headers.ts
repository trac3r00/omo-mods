/** Reads the MCP headers OMO keeps by reference, at connect time, so their values never enter Claude Code's configuration. */
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isRecord, type Json, parseJson } from "./json.ts";
import { omoAgentDir } from "./omo.ts";

const MAX_BYTES = 64 * 1024;
const WRITABLE_BY_OTHERS = 0o022;

function readSecretFile(reference: string, base: string): string {
	const path = reference.startsWith("~/") ? join(homedir(), reference.slice(2)) : resolve(base, reference);
	const stat = existsSync(path) ? statSync(path) : undefined;
	if (!stat?.isFile() || stat.size > MAX_BYTES) throw new Error(`${path} is missing or is not a small file`);
	if (process.platform !== "win32" && stat.mode & WRITABLE_BY_OTHERS) throw new Error(`${path} can be changed by other users`);
	return readFileSync(path, "utf8").trim();
}

function resolveReference(value: unknown, base: string, env: NodeJS.ProcessEnv): string {
	if (typeof value === "string") return value;
	if (isRecord(value) && Array.isArray(value.$concat)) return value.$concat.map((part) => resolveReference(part, base, env)).join("");
	const found = isRecord(value) && typeof value.$file === "string" ? readSecretFile(value.$file, base) : isRecord(value) && typeof value.$env === "string" ? env[value.$env] : undefined;
	if (!found) throw new Error("a header points to a value that is missing or empty");
	return found;
}

export function omoServers(env: NodeJS.ProcessEnv): Json {
	const path = join(omoAgentDir(env), "mcp.json");
	const servers = existsSync(path) ? parseJson(readFileSync(path, "utf8"))?.mcpServers : undefined;
	return isRecord(servers) ? servers : {};
}

export function referencedHeaders(name: string, env = process.env): Record<string, string> {
	const server = omoServers(env)[name];
	if (!isRecord(server) || !isRecord(server.headers)) throw new Error(`OMO has no headers for ${name}`);
	const base = dirname(join(omoAgentDir(env), "mcp.json"));
	return Object.fromEntries(Object.entries(server.headers).filter(([, value]) => typeof value !== "string").map(([header, value]) => [header, resolveReference(value, base, env)]));
}
