import { spawn } from "node:child_process";
import { join } from "node:path";
import { extensionPackageRoot } from "../../shared/paths.ts";
import { clearProxyState, proxyAlive, proxyBuild, readProxyState, type ProxyState } from "./state.ts";

export interface EnsureProxyOptions {
	agentDir?: string;
	port?: number;
	spawnDetached?: (argv: readonly string[]) => number;
	waitMs?: number;
	now?: () => number;
	/** The session's lifetime: once aborted, no proxy is spawned and a running wait ends with its timer cleared. */
	signal?: AbortSignal;
	/** This copy's proxy build (default: proxyBuild()); null when unknown, which keeps any live proxy. */
	build?: string | null;
	stop?: (pid: number) => void;
}

export type EnsureProxyResult =
	| { status: "running"; url: string; port: number; pid: number; started: boolean }
	| { status: "unavailable"; reason: string };

const WAIT_MS = 5_000;
const POLL_MS = 100;

const SESSION_ENDED = "the session ended before the proxy came up";

function delay(ms: number, signal: AbortSignal | undefined): Promise<void> {
	return new Promise((resolve) => {
		if (signal?.aborted) return resolve();
		const done = (): void => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal?.addEventListener("abort", done, { once: true });
	});
}

/**
 * Runs `argv[0] <script> ...` detached. Under OmO.app, `process.execPath` is the compiled `omo`
 * binary, which ignores the script and boots a whole OmO session (whose extension would spawn the
 * proxy again) unless BUN_BE_BUN=1 makes it behave as plain bun. Bun and Node ignore the variable.
 */
export function spawnScriptDetached(argv: readonly string[]): number {
	const child = spawn(argv[0]!, argv.slice(1), { detached: true, stdio: "ignore", env: { ...process.env, BUN_BE_BUN: "1" } });
	child.unref();
	return child.pid ?? 0;
}

/**
 * The host process is OmO itself, so argv[1] is the OmO bundle - never reuse it.
 * The extension ships its own CLI, which is what must run the proxy.
 */
export function proxyCliEntry(): string {
	return join(extensionPackageRoot(), "dist", "bin", "omo-mods.js");
}

export function proxyArgv(port?: number, agentDir?: string): string[] {
	const argv = [process.execPath, proxyCliEntry(), "proxy", "start", "--provider", "opencode-go"];
	if (port !== undefined) argv.push("--port", String(port));
	if (agentDir !== undefined) argv.push("--agent-dir", agentDir);
	return argv;
}

async function waitForLive(agentDir: string | undefined, waitMs: number, now: () => number, signal: AbortSignal | undefined): Promise<ProxyState | undefined> {
	const deadline = now() + waitMs;
	for (;;) {
		const state = readProxyState(agentDir);
		if (state && proxyAlive(state)) return state;
		if (signal?.aborted || now() >= deadline) return undefined;
		await delay(POLL_MS, signal);
	}
}

/** Stops a live proxy that runs another build. False when it does not exit in time: it then keeps serving. */
async function replaced(state: ProxyState, options: EnsureProxyOptions): Promise<boolean> {
	try { (options.stop ?? ((pid) => process.kill(pid, "SIGTERM")))(state.pid); } catch { return false; }
	const deadline = (options.now ?? Date.now)() + (options.waitMs ?? WAIT_MS);
	while (proxyAlive(state)) {
		if (options.signal?.aborted || (options.now ?? Date.now)() >= deadline) return false;
		await delay(POLL_MS, options.signal);
	}
	return true;
}

/**
 * Starts the Go proxy unless one of this build is already live, so a session loaded after install or an update
 * has it without any manual step. Never throws: an unusable proxy must leave the
 * session itself working.
 */
export async function ensureGoProxy(options: EnsureProxyOptions = {}): Promise<EnsureProxyResult> {
	const existing = readProxyState(options.agentDir);
	if (existing && proxyAlive(existing)) {
		const build = options.build === undefined ? proxyBuild() : options.build;
		if (!build || existing.build === build || !await replaced(existing, options)) {
			return { status: "running", url: existing.url, port: existing.port, pid: existing.pid, started: false };
		}
		clearProxyState(options.agentDir);
	}
	if (options.signal?.aborted) return { status: "unavailable", reason: SESSION_ENDED };
	try {
		const pid = (options.spawnDetached ?? spawnScriptDetached)(proxyArgv(options.port, options.agentDir));
		if (pid === 0) return { status: "unavailable", reason: "spawn reported no pid" };
		const state = await waitForLive(options.agentDir, options.waitMs ?? WAIT_MS, options.now ?? Date.now, options.signal);
		if (!state) return { status: "unavailable", reason: options.signal?.aborted ? SESSION_ENDED : "no live state file appeared" };
		return { status: "running", url: state.url, port: state.port, pid: state.pid, started: true };
	} catch (error) {
		return { status: "unavailable", reason: error instanceof Error ? error.message : String(error) };
	}
}
