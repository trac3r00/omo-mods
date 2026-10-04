import { mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { extensionDataDir, resolveAgentDir } from "../../shared/paths.ts";

export interface ProxyState { pid: number; port: number; startedAt: string; url: string }

const STATE_DIR = "proxy";
const LEGACY_STATE_DIR = "ogproxy";

export function proxyStatePath(agentDir?: string): string {
	return join(extensionDataDir(agentDir ?? resolveAgentDir()), STATE_DIR, "proxy.json");
}

function legacyProxyStatePath(agentDir?: string): string {
	return join(extensionDataDir(agentDir ?? resolveAgentDir()), LEGACY_STATE_DIR, "proxy.json");
}

function parseProxyState(raw: string): ProxyState | undefined {
	try {
		const state: unknown = JSON.parse(raw);
		if (typeof state !== "object" || state === null) return undefined;
		const value = state as Partial<ProxyState>;
		if (typeof value.pid !== "number" || typeof value.port !== "number" || typeof value.startedAt !== "string" || typeof value.url !== "string") return undefined;
		return value as ProxyState;
	} catch {
		return undefined;
	}
}

/** Falls back to the pre-rename `ogproxy` directory so a live proxy from an older build is still seen. */
export function readProxyState(agentDir?: string): ProxyState | undefined {
	try {
		const state = parseProxyState(readFileSync(proxyStatePath(agentDir), "utf8"));
		if (state) return state;
	} catch {
		// Falls through to the legacy path below.
	}
	try {
		return parseProxyState(readFileSync(legacyProxyStatePath(agentDir), "utf8"));
	} catch {
		return undefined;
	}
}

export function writeProxyState(state: ProxyState, agentDir?: string): void {
	const path = proxyStatePath(agentDir);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
}

export function clearProxyState(agentDir?: string): void {
	for (const path of [proxyStatePath(agentDir), legacyProxyStatePath(agentDir)]) {
		try {
			unlinkSync(path);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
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
