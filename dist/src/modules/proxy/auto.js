import { spawn } from "node:child_process";
import { join } from "node:path";
import { extensionPackageRoot } from "../../shared/paths.js";
import { clearProxyState, proxyAlive, proxyBuild, readProxyState } from "./state.js";
/** Providers that this proxy can serve today; the override is applied only to the live proxy URL. */
export const PROXIED_PROVIDERS = ["opengateway"];
/**
 * Points a provider at the live proxy so its traffic is actually gated and discounted.
 * Only the base URL is overridden: models, auth and everything else stay exactly as the
 * engine composed them. Returns the providers whose base URL changed.
 */
export function useProxyFor(result, registry, providers = PROXIED_PROVIDERS) {
    if (!registry || result.status !== "running")
        return [];
    const applied = [];
    for (const provider of providers) {
        try {
            // OpenAI-compatible clients append `/chat/completions` to the base URL, so the `/v1`
            // prefix must be part of it (the bare proxy URL produced upstream 404s).
            registry.registerProvider(provider, { baseUrl: `${result.url}/v1` });
            applied.push(provider);
        }
        catch {
            // An unknown provider id must not break startup; it simply keeps its direct endpoint.
        }
    }
    return applied;
}
const WAIT_MS = 5_000;
const POLL_MS = 100;
const SESSION_ENDED = "the session ended before the proxy came up";
function delay(ms, signal) {
    return new Promise((resolve) => {
        if (signal?.aborted)
            return resolve();
        const done = () => {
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
export function spawnScriptDetached(argv) {
    const child = spawn(argv[0], argv.slice(1), { detached: true, stdio: "ignore", env: { ...process.env, BUN_BE_BUN: "1" } });
    child.unref();
    return child.pid ?? 0;
}
/**
 * The host process is OmO itself, so argv[1] is the OmO bundle - never reuse it.
 * The extension ships its own CLI, which is what must run the proxy.
 */
export function proxyCliEntry() {
    return join(extensionPackageRoot(), "dist", "bin", "omo-mods.js");
}
export function proxyArgv(port, provider = "opengateway", agentDir) {
    const argv = [process.execPath, proxyCliEntry(), "proxy", "start"];
    if (port !== undefined)
        argv.push("--port", String(port));
    if (provider !== "opengateway")
        argv.push("--provider", provider);
    if (provider === "opencode-go" && agentDir !== undefined)
        argv.push("--agent-dir", agentDir);
    return argv;
}
async function waitForLive(agentDir, provider, waitMs, now, signal) {
    const deadline = now() + waitMs;
    for (;;) {
        const state = readProxyState(agentDir, provider);
        if (state && proxyAlive(state))
            return state;
        if (signal?.aborted || now() >= deadline)
            return undefined;
        await delay(POLL_MS, signal);
    }
}
/** Stops a live proxy that runs another build. False when it does not exit in time: it then keeps serving. */
async function replaced(state, options) {
    try {
        (options.stop ?? ((pid) => process.kill(pid, "SIGTERM")))(state.pid);
    }
    catch {
        return false;
    }
    const deadline = (options.now ?? Date.now)() + (options.waitMs ?? WAIT_MS);
    while (proxyAlive(state)) {
        if (options.signal?.aborted || (options.now ?? Date.now)() >= deadline)
            return false;
        await delay(POLL_MS, options.signal);
    }
    return true;
}
/**
 * Starts the local proxy unless one of this build is already live, so a session loaded after install or an update
 * has it without any manual step. Never throws: an unusable proxy must leave the
 * session itself working.
 */
export async function ensureProxy(options = {}) {
    const provider = options.provider ?? "opengateway";
    const existing = readProxyState(options.agentDir, provider);
    if (existing && proxyAlive(existing)) {
        const build = options.build === undefined ? proxyBuild() : options.build;
        if (!build || existing.build === build || !await replaced(existing, options)) {
            return { status: "running", url: existing.url, port: existing.port, pid: existing.pid, started: false };
        }
        clearProxyState(options.agentDir, provider);
    }
    if (options.signal?.aborted)
        return { status: "unavailable", reason: SESSION_ENDED };
    try {
        const pid = (options.spawnDetached ?? spawnScriptDetached)(proxyArgv(options.port, provider, options.agentDir));
        if (pid === 0)
            return { status: "unavailable", reason: "spawn reported no pid" };
        const state = await waitForLive(options.agentDir, provider, options.waitMs ?? WAIT_MS, options.now ?? Date.now, options.signal);
        if (!state)
            return { status: "unavailable", reason: options.signal?.aborted ? SESSION_ENDED : "no live state file appeared" };
        return { status: "running", url: state.url, port: state.port, pid: state.pid, started: true };
    }
    catch (error) {
        return { status: "unavailable", reason: error instanceof Error ? error.message : String(error) };
    }
}
