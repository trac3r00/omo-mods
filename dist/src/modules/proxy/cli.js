import { spawnScriptDetached } from "./auto.js";
import { delay } from "./http.js";
import { startGoProxyServer } from "./go-server.js";
import { GO_PROXY_APIS } from "./go-routing.js";
import { clearProxyState, proxyAlive, proxyBuild, readProxyState, writeProxyState } from "./state.js";
const USAGE = "usage: omo-mods proxy start|stop|status --provider opencode-go [--agent-dir PATH] [--port N] [--foreground]";
const LABEL = "proxy (opencode-go)";
const WAIT_MS = 5_000;
const POLL_MS = 100;
function out(line) {
    process.stdout.write(`${line}\n`);
}
function err(line) {
    process.stderr.write(`${line}\n`);
}
function flagValue(argv, name) {
    const at = argv.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
    if (at === -1)
        return undefined;
    const flag = argv[at];
    return flag.includes("=") ? flag.slice(flag.indexOf("=") + 1) : argv[at + 1];
}
function portFrom(rest) {
    const raw = flagValue(rest, "--port");
    if (raw === undefined) {
        if (rest.includes("--port"))
            throw new Error("proxy: invalid --port (missing)");
        return undefined;
    }
    const value = Number(raw);
    if (raw === "" || !Number.isInteger(value) || value < 0 || value > 65535) {
        throw new Error(`proxy: invalid --port ${JSON.stringify(raw)}`);
    }
    return value;
}
function waitForShutdown() {
    return new Promise((resolve) => {
        const stop = () => {
            process.off("SIGTERM", stop);
            process.off("SIGINT", stop);
            resolve();
        };
        process.on("SIGTERM", stop);
        process.on("SIGINT", stop);
    });
}
async function waitForState(agentDir) {
    const deadline = Date.now() + WAIT_MS;
    for (;;) {
        const state = readProxyState(agentDir);
        if (state && proxyAlive(state))
            return state;
        if (Date.now() >= deadline)
            return undefined;
        await delay(POLL_MS);
    }
}
async function startForeground(port, agentDir, overrides) {
    const live = readProxyState(agentDir);
    if (live && proxyAlive(live)) {
        err(`${LABEL}: already running at ${live.url} (pid ${live.pid})`);
        return 1;
    }
    const server = await (overrides.startGoServer ?? startGoProxyServer)({ port, agentDir });
    const url = `http://127.0.0.1:${server.port}`;
    const build = proxyBuild();
    writeProxyState({ pid: process.pid, port: server.port, startedAt: new Date().toISOString(), url, protocols: GO_PROXY_APIS, ...(build ? { build } : {}) }, agentDir);
    out(`${LABEL}: listening on ${url}`);
    try {
        await (overrides.shutdown ?? waitForShutdown)();
    }
    finally {
        await server.close();
        const current = readProxyState(agentDir);
        if (current?.pid === process.pid)
            clearProxyState(agentDir);
    }
    out(`${LABEL}: stopped`);
    return 0;
}
async function startDetached(port, agentDir, overrides) {
    const live = readProxyState(agentDir);
    if (live && proxyAlive(live)) {
        out(`${LABEL}: running at ${live.url} (pid ${live.pid})`);
        return 0;
    }
    const childArgv = ["proxy", "start", "--foreground", "--provider", "opencode-go"];
    if (port !== undefined)
        childArgv.push("--port", String(port));
    if (agentDir !== undefined)
        childArgv.push("--agent-dir", agentDir);
    const spawnDetached = overrides.spawnDetached ?? ((argv) => {
        const entry = process.argv[1];
        if (entry === undefined)
            throw new Error("proxy: cannot resolve the CLI entry to detach");
        return spawnScriptDetached([process.execPath, entry, ...argv]);
    });
    spawnDetached(childArgv);
    const state = await waitForState(agentDir);
    if (!state) {
        err(`${LABEL}: did not start (no live state file appeared)`);
        return 1;
    }
    out(`${LABEL}: running at ${state.url} (pid ${state.pid})`);
    return 0;
}
function liveState(agentDir) {
    const state = readProxyState(agentDir);
    if (!state) {
        out(`${LABEL}: not running`);
        return undefined;
    }
    if (!proxyAlive(state)) {
        clearProxyState(agentDir);
        out(`${LABEL}: not running (stale state cleared)`);
        return undefined;
    }
    return state;
}
async function stopCommand(agentDir) {
    const state = liveState(agentDir);
    if (!state)
        return 0;
    process.kill(state.pid, "SIGTERM");
    const deadline = Date.now() + WAIT_MS;
    while (proxyAlive(state) && Date.now() < deadline)
        await delay(POLL_MS);
    if (proxyAlive(state)) {
        err(`${LABEL}: pid ${state.pid} did not exit`);
        return 1;
    }
    clearProxyState(agentDir);
    out(`${LABEL}: stopped`);
    return 0;
}
async function probeHealth(url, fetchImpl) {
    try {
        const response = await fetchImpl(`${url}/healthz`, { signal: AbortSignal.timeout(8_000) });
        if (!response.ok)
            return false;
        const body = await response.json();
        return typeof body === "object" && body !== null;
    }
    catch {
        return false;
    }
}
async function statusCommand(agentDir, overrides) {
    const state = liveState(agentDir);
    if (!state)
        return 0;
    const health = await probeHealth(state.url, overrides.fetchImpl ?? fetch);
    out(`${LABEL}: ${health ? "running" : "unresponsive"} at ${state.url} (pid ${state.pid})`);
    return 0;
}
export async function proxyCommand(argv, overrides = {}) {
    if (argv.includes("--help") || argv.includes("-h")) {
        out(USAGE);
        return 0;
    }
    const subIndex = argv.findIndex((arg, index) => {
        if (index > 0 && ["--provider", "--agent-dir", "--port"].includes(argv[index - 1]))
            return false;
        return !arg.startsWith("--") && !arg.includes("=");
    });
    const sub = subIndex < 0 ? "" : argv[subIndex];
    const rest = argv.filter((_, index) => index !== subIndex);
    try {
        if (sub === "help") {
            out(USAGE);
            return 0;
        }
        if (flagValue(rest, "--provider") !== "opencode-go" || rest.filter((arg) => arg === "--provider" || arg.startsWith("--provider=")).length !== 1) {
            err(USAGE);
            return 2;
        }
        const agentDir = overrides.stateDir ?? flagValue(rest, "--agent-dir");
        switch (sub) {
            case "start": {
                const port = portFrom(rest);
                return rest.includes("--foreground") ? startForeground(port, agentDir, overrides) : startDetached(port, agentDir, overrides);
            }
            case "stop":
                return stopCommand(agentDir);
            case "status":
                return statusCommand(agentDir, overrides);
            default:
                err(`proxy: unknown subcommand ${sub === "" ? "(none)" : JSON.stringify(sub)}`);
                err(USAGE);
                return 2;
        }
    }
    catch (error) {
        err(error instanceof Error ? error.message : String(error));
        return 2;
    }
}
