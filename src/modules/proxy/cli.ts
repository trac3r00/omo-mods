import { spawnScriptDetached } from "./auto.ts";
import { startProxyServer, type ProxyServer } from "./server.ts";
import { startGoProxyServer } from "./go-server.ts";
import { GO_PROXY_APIS } from "./go-routing.ts";
import { clearProxyState, proxyAlive, proxyBuild, readProxyState, writeProxyState, type ProxyProvider, type ProxyState } from "./state.ts";

export interface ProxyCliOverrides {
	stateDir?: string;
	startServer?: typeof startProxyServer;
	startGoServer?: typeof startGoProxyServer;
	fetchImpl?: typeof fetch;
	spawnDetached?: (argv: readonly string[]) => number;
	shutdown?: () => Promise<void>;
}

const USAGE = "usage: omo-mods proxy [--provider opengateway|opencode-go] start [--port N] [--agent-dir PATH] [--foreground] | [--provider opengateway|opencode-go] stop | status";
const WAIT_MS = 5_000;
const POLL_MS = 100;

function out(line: string): void {
	process.stdout.write(`${line}\n`);
}

function err(line: string): void {
	process.stderr.write(`${line}\n`);
}

function flagValue(argv: readonly string[], name: string): string | undefined {
	const at = argv.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
	if (at === -1) return undefined;
	const flag = argv[at]!;
	return flag.includes("=") ? flag.slice(flag.indexOf("=") + 1) : argv[at + 1];
}

function portFrom(rest: readonly string[]): number | undefined {
	const raw = flagValue(rest, "--port");
	if (raw === undefined) {
		if (rest.includes("--port")) throw new Error("proxy: invalid --port (missing)");
		return undefined;
	}
	const value = Number(raw);
	if (raw === "" || !Number.isInteger(value) || value < 0 || value > 65535) {
		throw new Error(`proxy: invalid --port ${JSON.stringify(raw)}`);
	}
	return value;
}

async function delay(ms: number): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForShutdown(): Promise<void> {
	return new Promise((resolve) => {
		const stop = (): void => {
			process.off("SIGTERM", stop);
			process.off("SIGINT", stop);
			resolve();
		};
		process.on("SIGTERM", stop);
		process.on("SIGINT", stop);
	});
}

async function waitForState(agentDir: string | undefined, provider: ProxyProvider, predicate: (state: ProxyState) => boolean): Promise<ProxyState | undefined> {
	const deadline = Date.now() + WAIT_MS;
	for (;;) {
		const state = readProxyState(agentDir, provider);
		if (state && predicate(state)) return state;
		if (Date.now() >= deadline) return undefined;
		await delay(POLL_MS);
	}
}

async function startForeground(port: number | undefined, provider: ProxyProvider, agentDir: string | undefined, overrides: ProxyCliOverrides, serverAgentDir: string | undefined): Promise<number> {
	const live = readProxyState(agentDir, provider);
	if (live && proxyAlive(live)) {
		err(`proxy (${provider}): already running at ${live.url} (pid ${live.pid})`);
		return 1;
	}
	const server: ProxyServer = provider === "opencode-go"
		? await (overrides.startGoServer ?? startGoProxyServer)({ port, agentDir: serverAgentDir })
		: await (overrides.startServer ?? startProxyServer)({ port });
	const url = `http://127.0.0.1:${server.port}`;
	const build = proxyBuild();
	writeProxyState({ pid: process.pid, port: server.port, startedAt: new Date().toISOString(), url, ...(provider === "opencode-go" ? { protocols: GO_PROXY_APIS } : {}), ...(build ? { build } : {}) }, agentDir, provider);
	out(provider === "opengateway" ? `proxy: listening on ${url}` : `proxy (${provider}): listening on ${url}`);
	try {
		await (overrides.shutdown ?? waitForShutdown)();
	} finally {
		await server.close();
		const current = readProxyState(agentDir, provider);
		if (current?.pid === process.pid) clearProxyState(agentDir, provider);
	}
	out(provider === "opengateway" ? "proxy: stopped" : `proxy (${provider}): stopped`);
	return 0;
}

async function startDetached(port: number | undefined, provider: ProxyProvider, agentDir: string | undefined, overrides: ProxyCliOverrides): Promise<number> {
	const live = readProxyState(agentDir, provider);
	if (live && proxyAlive(live)) {
		out(provider === "opengateway" ? `proxy: running at ${live.url} (pid ${live.pid})` : `proxy (${provider}): running at ${live.url} (pid ${live.pid})`);
		return 0;
	}
	const childArgv = ["proxy", "start", "--foreground", ...(port !== undefined ? ["--port", String(port)] : []), ...(provider !== "opengateway" ? ["--provider", provider] : []), ...(provider === "opencode-go" && agentDir !== undefined ? ["--agent-dir", agentDir] : [])];
	const spawnDetached = overrides.spawnDetached ?? ((argv: readonly string[]): number => {
		const entry = process.argv[1];
		if (entry === undefined) throw new Error("proxy: cannot resolve the CLI entry to detach");
		return spawnScriptDetached([process.execPath, entry, ...argv]);
	});
	spawnDetached(childArgv);
	const state = await waitForState(agentDir, provider, (candidate) => proxyAlive(candidate));
	if (!state) {
		err(`proxy (${provider}): did not start (no live state file appeared)`);
		return 1;
	}
	out(provider === "opengateway" ? `proxy: running at ${state.url} (pid ${state.pid})` : `proxy (${provider}): running at ${state.url} (pid ${state.pid})`);
	return 0;
}

async function stopCommand(provider: ProxyProvider, agentDir: string | undefined): Promise<number> {
	const state = readProxyState(agentDir, provider);
	if (!state) {
		out(provider === "opengateway" ? "proxy: not running" : `proxy (${provider}): not running`);
		return 0;
	}
	if (!proxyAlive(state)) {
		clearProxyState(agentDir, provider);
		out(provider === "opengateway" ? "proxy: not running (stale state cleared)" : `proxy (${provider}): not running (stale state cleared)`);
		return 0;
	}
	process.kill(state.pid, "SIGTERM");
	const deadline = Date.now() + WAIT_MS;
	while (proxyAlive(state) && Date.now() < deadline) await delay(POLL_MS);
	if (proxyAlive(state)) {
		err(`proxy (${provider}): pid ${state.pid} did not exit`);
		return 1;
	}
	clearProxyState(agentDir, provider);
	out(provider === "opengateway" ? "proxy: stopped" : `proxy (${provider}): stopped`);
	return 0;
}

async function probeHealth(url: string, fetchImpl: typeof fetch): Promise<{ gatedModels?: unknown } | undefined> {
	try {
		const response = await fetchImpl(`${url}/healthz`, { signal: AbortSignal.timeout(8_000) });
		if (!response.ok) return undefined;
		const body: unknown = await response.json();
		return typeof body === "object" && body !== null ? (body as { gatedModels?: unknown }) : undefined;
	} catch {
		return undefined;
	}
}

async function statusCommand(provider: ProxyProvider, agentDir: string | undefined, overrides: ProxyCliOverrides): Promise<number> {
	const state = readProxyState(agentDir, provider);
	if (!state) {
		out(provider === "opengateway" ? "proxy: not running" : `proxy (${provider}): not running`);
		return 0;
	}
	if (!proxyAlive(state)) {
		clearProxyState(agentDir, provider);
		out(provider === "opengateway" ? "proxy: not running (stale state cleared)" : `proxy (${provider}): not running (stale state cleared)`);
		return 0;
	}
	const health = await probeHealth(state.url, overrides.fetchImpl ?? fetch);
	if (!health) {
		out(provider === "opengateway" ? `proxy: unresponsive at ${state.url} (pid ${state.pid})` : `proxy (${provider}): unresponsive at ${state.url} (pid ${state.pid})`);
		return 0;
	}
	if (provider === "opencode-go") {
		out(`proxy (${provider}): running at ${state.url} (pid ${state.pid})`);
		return 0;
	}
	const gated = Array.isArray(health.gatedModels) ? health.gatedModels.length : 0;
	out(`proxy: running at ${state.url} (pid ${state.pid}, ${gated} gated models)`);
	return 0;
}

export async function proxyCommand(argv: string[], overrides: ProxyCliOverrides = {}): Promise<number> {
	if (argv.includes("--help") || argv.includes("-h")) {
		out(USAGE);
		return 0;
	}
	const subIndex = argv.findIndex((arg, index) => {
		if (index > 0 && ["--provider", "--agent-dir", "--port"].includes(argv[index - 1]!)) return false;
		return !arg.startsWith("--") && !arg.includes("=");
	});
	const sub = subIndex < 0 ? "" : argv[subIndex]!;
	const rest = argv.filter((_, index) => index !== subIndex);
	try {
		if (sub === "--help" || sub === "-h") {
			out(USAGE);
			return 0;
		}
		const providerFlag = rest.findIndex((arg) => arg === "--provider" || arg.startsWith("--provider="));
		const rawProvider = providerFlag === -1 ? "opengateway" : flagValue(rest, "--provider");
		if (rawProvider === undefined || rawProvider === "") {
			throw new Error("proxy: missing --provider value");
		}
		if (rawProvider !== "opengateway" && rawProvider !== "opencode-go") {
			throw new Error(`proxy: unknown provider ${JSON.stringify(rawProvider)}`);
		}
		const provider: ProxyProvider = rawProvider;
		const agentDir = overrides.stateDir ?? flagValue(rest, "--agent-dir");
		switch (sub) {
			case "start": {
				const port = portFrom(rest);
				return rest.includes("--foreground") ? startForeground(port, provider, agentDir, overrides, agentDir) : startDetached(port, provider, agentDir, overrides);
			}
			case "stop":
				return stopCommand(provider, agentDir);
			case "status":
				return statusCommand(provider, agentDir, overrides);
			case "help":
			case "--help":
			case "-h":
				out(USAGE);
				return 0;
			default:
				err(`proxy: unknown subcommand ${sub === "" ? "(none)" : JSON.stringify(sub)}`);
				err(USAGE);
				return 2;
		}
	} catch (error) {
		err(error instanceof Error ? error.message : String(error));
		return 2;
	}
}
