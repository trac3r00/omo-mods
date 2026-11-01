import { mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { extensionDataDir, resolveAgentDir } from "../../shared/paths.ts";

export interface ProxyState { pid: number; port: number; startedAt: string; url: string; protocols?: readonly string[] }
export type ProxyProvider = "opengateway" | "opencode-go";

const STATE_DIR = "proxy";

export function proxyStatePath(agentDir?: string, provider: ProxyProvider = "opengateway"): string {
	return join(extensionDataDir(agentDir ?? resolveAgentDir()), provider === "opencode-go" ? "opencode-go-proxy" : STATE_DIR, "proxy.json");
}

function parseProxyState(raw: string): ProxyState | undefined {
	try {
		const state: unknown = JSON.parse(raw);
		if (typeof state !== "object" || state === null) return undefined;
		const value = state as Partial<ProxyState>;
		if (typeof value.pid !== "number" || typeof value.port !== "number" || typeof value.startedAt !== "string" || typeof value.url !== "string") return undefined;
		if (value.protocols !== undefined && (!Array.isArray(value.protocols) || !value.protocols.every((api) => typeof api === "string"))) return undefined;
		return value as ProxyState;
	} catch {
		return undefined;
	}
}

export function readProxyState(agentDir?: string, provider: ProxyProvider = "opengateway"): ProxyState | undefined {
	try {
		return parseProxyState(readFileSync(proxyStatePath(agentDir, provider), "utf8"));
	} catch {
		return undefined;
	}
}

export function writeProxyState(state: ProxyState, agentDir?: string, provider: ProxyProvider = "opengateway"): void {
	const path = proxyStatePath(agentDir, provider);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
}

export function clearProxyState(agentDir?: string, provider: ProxyProvider = "opengateway"): void {
	try {
		unlinkSync(proxyStatePath(agentDir, provider));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
}

export function proxyAlive(state: ProxyState): boolean {
	try {
		process.kill(state.pid, 0);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
		throw error;
	}
}
