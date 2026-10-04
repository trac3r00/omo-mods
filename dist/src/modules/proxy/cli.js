import { spawn } from "node:child_process";
import { startProxyServer } from "./server.js";
import { clearProxyState, proxyAlive, readProxyState, writeProxyState } from "./state.js";
const USAGE = "usage: omo-extension proxy start [--port N] [--foreground] | stop | status";
const WAIT_MS = 5_000;
const POLL_MS = 100;
function out(line) {
    process.stdout.write(`${line}\n`);
}
function err(line) {
    process.stderr.write(`${line}\n`);
}
function portFrom(rest) {
    const at = rest.findIndex((arg) => arg === "--port" || arg.startsWith("--port="));
    if (at === -1)
        return undefined;
    const flag = rest[at];
    const raw = flag.includes("=") ? flag.slice(flag.indexOf("=") + 1) : rest[at + 1];
    const value = Number(raw);
    if (raw === undefined || raw === "" || !Number.isInteger(value) || value < 0 || value > 65535) {
        throw new Error(`proxy: invalid --port ${raw === undefined || raw === "" ? "(missing)" : JSON.stringify(raw)}`);
    }
    return value;
}
async function delay(ms) {
    await new Promise((resolve) => setTimeout(resolve, ms));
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
async function waitForState(agentDir, predicate) {
    const deadline = Date.now() + WAIT_MS;
    for (;;) {
        const state = readProxyState(agentDir);
        if (state && predicate(state))
            return state;
        if (Date.now() >= deadline)
            return undefined;
        await delay(POLL_MS);
    }
}
async function startForeground(port, overrides) {
    const live = readProxyState(overrides.stateDir);
    if (live && proxyAlive(live)) {
        err(`proxy: already running at ${live.url} (pid ${live.pid})`);
        return 1;
    }
    const server = await (overrides.startServer ?? startProxyServer)({ port });
    const url = `http://127.0.0.1:${server.port}`;
    writeProxyState({ pid: process.pid, port: server.port, startedAt: new Date().toISOString(), url }, overrides.stateDir);
    out(`proxy: listening on ${url}`);
    try {
        await (overrides.shutdown ?? waitForShutdown)();
    }
    finally {
        await server.close();
        const current = readProxyState(overrides.stateDir);
        if (current?.pid === process.pid)
            clearProxyState(overrides.stateDir);
    }
    out("proxy: stopped");
    return 0;
}
async function startDetached(port, overrides) {
    const live = readProxyState(overrides.stateDir);
    if (live && proxyAlive(live)) {
        out(`proxy: running at ${live.url} (pid ${live.pid})`);
        return 0;
    }
    const childArgv = ["proxy", "start", "--foreground", ...(port !== undefined ? ["--port", String(port)] : [])];
    const spawnDetached = overrides.spawnDetached ?? ((argv) => {
        const entry = process.argv[1];
        if (entry === undefined)
            throw new Error("proxy: cannot resolve the CLI entry to detach");
        const child = spawn(process.execPath, [entry, ...argv], { detached: true, stdio: "ignore" });
        child.unref();
        return child.pid ?? 0;
    });
    spawnDetached(childArgv);
    const state = await waitForState(overrides.stateDir, (candidate) => proxyAlive(candidate));
    if (!state) {
        err("proxy: did not start (no live state file appeared)");
        return 1;
    }
    out(`proxy: running at ${state.url} (pid ${state.pid})`);
    return 0;
}
async function stopCommand(overrides) {
    const state = readProxyState(overrides.stateDir);
    if (!state) {
        out("proxy: not running");
        return 0;
    }
    if (!proxyAlive(state)) {
        clearProxyState(overrides.stateDir);
        out("proxy: not running (stale state cleared)");
        return 0;
    }
    process.kill(state.pid, "SIGTERM");
    const deadline = Date.now() + WAIT_MS;
    while (proxyAlive(state) && Date.now() < deadline)
        await delay(POLL_MS);
    if (proxyAlive(state)) {
        err(`proxy: pid ${state.pid} did not exit`);
        return 1;
    }
    clearProxyState(overrides.stateDir);
    out("proxy: stopped");
    return 0;
}
async function probeHealth(url, fetchImpl) {
    try {
        const response = await fetchImpl(`${url}/healthz`, { signal: AbortSignal.timeout(8_000) });
        if (!response.ok)
            return undefined;
        const body = await response.json();
        return typeof body === "object" && body !== null ? body : undefined;
    }
    catch {
        return undefined;
    }
}
async function statusCommand(overrides) {
    const state = readProxyState(overrides.stateDir);
    if (!state) {
        out("proxy: not running");
        return 0;
    }
    if (!proxyAlive(state)) {
        clearProxyState(overrides.stateDir);
        out("proxy: not running (stale state cleared)");
        return 0;
    }
    const health = await probeHealth(state.url, overrides.fetchImpl ?? fetch);
    if (!health) {
        out(`proxy: unresponsive at ${state.url} (pid ${state.pid})`);
        return 0;
    }
    const gated = Array.isArray(health.gatedModels) ? health.gatedModels.length : 0;
    out(`proxy: running at ${state.url} (pid ${state.pid}, ${gated} gated models)`);
    return 0;
}
export async function proxyCommand(argv, overrides = {}) {
    const [sub = "", ...rest] = argv;
    try {
        switch (sub) {
            case "start": {
                const port = portFrom(rest);
                return rest.includes("--foreground") ? startForeground(port, overrides) : startDetached(port, overrides);
            }
            case "stop":
                return stopCommand(overrides);
            case "status":
                return statusCommand(overrides);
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
    }
    catch (error) {
        err(error instanceof Error ? error.message : String(error));
        return 2;
    }
}
