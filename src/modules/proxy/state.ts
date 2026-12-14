import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { extensionDataDir, extensionPackageRoot, resolveAgentDir } from "../../shared/paths.ts";

export interface ProxyState { pid: number; port: number; startedAt: string; url: string; protocols?: readonly string[]; build?: string }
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
		if (value.build !== undefined && typeof value.build !== "string") return undefined;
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

/**
 * The built proxy code a proxy process runs, as a short hash of dist/src/modules/proxy. A proxy outlives the session
 * that started it, so after an omo-mods update a live proxy may still serve the old code; a different build means
 * it is replaced. The CLI that runs the proxy and the extension that checks it read the same built files.
 */
export function proxyBuild(root: string = extensionPackageRoot()): string | undefined {
	const dir = join(root, "dist", "src", "modules", "proxy");
	try {
		const hash = createHash("sha256");
		for (const name of readdirSync(dir).filter((entry) => entry.endsWith(".js")).sort()) hash.update(name).update("\0").update(readFileSync(join(dir, name)));
		return hash.digest("hex").slice(0, 16);
	} catch {
		return undefined;
	}
}
