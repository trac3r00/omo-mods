import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { extensionDataDir, isSessionHost } from "../../shared/paths.js";
import { isTailscaleAddress, tailscaleAddress } from "../../shared/remote.js";
import { safeInterval } from "../../shared/timers.js";
import { processAlive, takeLease } from "../herdr/runtime.js";
import { readJson } from "../usage/util.js";
import { RemoteStore } from "./store.js";
const run = promisify(execFile);
const TICK_MS = 15_000;
const LEASE_STALE_MS = 45_000;
const TAILSCALE_CLI = ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"];
async function tailscale(args, timeout = 4_000) {
    let lastError;
    for (const cli of TAILSCALE_CLI) {
        try {
            return (await run(cli, [...args], { timeout })).stdout;
        }
        catch (error) {
            lastError = error;
            if (error.code !== "ENOENT")
                break;
        }
    }
    throw lastError;
}
export async function tailnet() {
    try {
        const status = JSON.parse(await tailscale(["status", "--json"]));
        const ip = status.Self?.TailscaleIPs?.find((a) => isTailscaleAddress(a));
        const name = status.Self?.DNSName?.replace(/\.$/, "");
        if (ip || name)
            return { ...(ip ? { ip } : {}), ...(name ? { name, https: !!status.CertDomains?.includes(name) } : {}) };
    }
    catch {
        // Tailscale CLI missing or not running; fall back to the interfaces.
    }
    const ip = tailscaleAddress();
    return ip ? { ip } : {};
}
/** HTTPS through Tailscale Serve when the tailnet has certificates and no --host was pinned; otherwise plain HTTP on the address. */
export function planRemote(net, state) {
    if (!state.host && net.name && net.https)
        return { bind: "127.0.0.1", port: state.port, hosts: [net.name], url: `https://${net.name}/`, serve: net.name };
    const bind = state.host ?? net.ip;
    if (!bind)
        return undefined;
    const names = [...new Set([net.name, net.name?.split(".")[0], bind].filter((n) => !!n))];
    return { bind, port: state.port, hosts: names.map((n) => `${n}:${state.port}`), url: `http://${names[0]}:${state.port}/` };
}
async function serveTarget(name) {
    const status = JSON.parse((await tailscale(["serve", "status", "--json"])) || "{}");
    const proxy = status.Web?.[`${name}:443`]?.Handlers?.["/"]?.Proxy;
    return { used: !!status.TCP?.["443"], ...(proxy ? { proxy } : {}) };
}
/** Points Tailscale Serve's https port at the loopback listener; refuses to replace someone else's Serve config. */
export async function ensureServe(plan) {
    if (!plan.serve)
        return;
    const target = `http://127.0.0.1:${plan.port}`;
    const current = await serveTarget(plan.serve);
    if (current.proxy === target)
        return;
    if (current.used)
        throw new Error(`Tailscale Serve already uses https for something else (see: tailscale serve status). Free it, or use /mods remote on --host <tailscale ip> for plain http.`);
    await tailscale(["serve", "--bg", "--https=443", target], 20_000);
}
/** Removes the Serve route only when it still points at our listener. */
export async function removeServe(plan) {
    if (!plan.serve)
        return;
    if ((await serveTarget(plan.serve)).proxy === `http://127.0.0.1:${plan.port}`)
        await tailscale(["serve", "--https=443", "off"], 20_000);
}
let cachedNet;
export async function chatLink(dataDir, sessionId) {
    const state = new RemoteStore(remotePaths(dataDir).state).read();
    if (!state.enabled)
        return undefined;
    if (!cachedNet || Date.now() - cachedNet.at > 5 * 60_000)
        cachedNet = { at: Date.now(), net: await tailnet() };
    const plan = planRemote(cachedNet.net, state);
    return plan ? `${plan.url}#tab=chat${sessionId ? `&open=${encodeURIComponent(sessionId)}` : ""}` : undefined;
}
function auth(store) {
    return {
        login: (secret, deviceName) => (store.checkSecret(secret, Date.now()) ? store.addDevice(deviceName, Date.now()) : undefined),
        device: (token) => store.checkDevice(token, Date.now()),
    };
}
export function remotePaths(dataDir) {
    return { state: join(dataDir, "web-remote.json"), lease: join(dataDir, "remote-lease.json") };
}
export class RemoteService {
    hub;
    dataDir;
    serving;
    constructor(hub, dataDir) {
        this.hub = hub;
        this.dataDir = dataDir;
    }
    get store() {
        return new RemoteStore(remotePaths(this.dataDir).state);
    }
    async plan() {
        return planRemote(await tailnet(), this.store.read());
    }
    async url() {
        return (await this.plan())?.url;
    }
    servedBy() {
        const lease = readJson(remotePaths(this.dataDir).lease, {});
        return typeof lease.pid === "number" && typeof lease.beat === "number" && Date.now() - lease.beat < LEASE_STALE_MS && processAlive(lease.pid) ? lease.pid : undefined;
    }
    /** Serves remote access from this process while it holds the lease; any other OmO window takes over when this one exits. */
    async tick() {
        const state = this.store.read();
        if (!state.enabled || !takeLease(remotePaths(this.dataDir).lease, process.pid, Date.now(), LEASE_STALE_MS)) {
            if (this.serving)
                await this.stop();
            return undefined;
        }
        if (this.serving)
            return this.serving;
        const plan = await this.plan();
        if (!plan)
            return undefined;
        // The Serve route is machine-wide and outlives this window, so whichever window takes the lease next re-checks it.
        await ensureServe(plan);
        this.serving = await this.hub.openRemote(plan.bind, plan.port, plan.hosts, plan.url, auth(this.store));
        return this.serving;
    }
    async stop() {
        await this.hub.closeRemote();
        this.serving = undefined;
    }
    release() {
        const lease = readJson(remotePaths(this.dataDir).lease, {});
        if (lease.pid === process.pid)
            rmSync(remotePaths(this.dataDir).lease, { force: true });
    }
}
const USAGE = "/mods remote [on [--host <ip>] [--port <n>] | off | pair | devices | revoke <n|all> | new-passphrase]";
export async function remoteCommand(service, words) {
    const [verb = "status"] = words;
    const flag = (name) => {
        const index = words.indexOf(name);
        return index === -1 ? undefined : words[index + 1];
    };
    const store = service.store;
    switch (verb) {
        case "on": {
            const port = Number(flag("--port") ?? store.read().port);
            if (!Number.isInteger(port) || port < 1024 || port > 65535)
                throw new Error("--port must be between 1024 and 65535");
            const host = flag("--host");
            store.update((s) => ({ ...s, enabled: true, port, ...(host ? { host } : {}) }));
            const passphrase = store.read().hash ? undefined : store.newPassphrase();
            const plan = await service.plan();
            if (!plan) {
                store.update((s) => ({ ...s, enabled: false }));
                throw new Error("No Tailscale address on this Mac. Connect Tailscale, or pass --host <ip> (then traffic is not encrypted; use it only on a network you trust).");
            }
            try {
                await service.tick();
            }
            catch (error) {
                store.update((s) => ({ ...s, enabled: false }));
                throw error;
            }
            const code = store.newPairingCode(Date.now());
            const warning = plan.serve || isTailscaleAddress(plan.bind) ? "" : "\nThis address is not Tailscale: traffic is plain HTTP. Use it only on a network you trust.";
            return [
                `Remote access on: ${await service.url()}`,
                `On your phone, open that address and enter the code ${code} (valid 10 minutes). The phone then stays signed in.`,
                passphrase ? `Your passphrase for signing in later, shown once: ${passphrase}` : "",
                "It keeps working while any OmO window is open; /mods remote off turns it off.",
            ]
                .filter(Boolean)
                .join("\n") + warning;
        }
        case "pair": {
            if (!store.read().enabled)
                throw new Error("Remote access is off. /mods remote on first.");
            return `Enter ${store.newPairingCode(Date.now())} on your phone at ${await service.url()} (valid 10 minutes, once).`;
        }
        case "off": {
            const plan = await service.plan();
            store.update((s) => ({ ...s, enabled: false }));
            await service.stop();
            if (plan)
                await removeServe(plan);
            return "Remote access off. Signed-in phones stay remembered for when you turn it on again; /mods remote revoke all forgets them.";
        }
        case "devices": {
            const devices = store.read().devices;
            return devices.length ? devices.map((d, i) => `${i + 1}. ${d.name} · signed in ${new Date(d.createdAt).toLocaleDateString()} · last used ${new Date(d.lastSeen).toLocaleString()}`).join("\n") : "No signed-in devices.";
        }
        case "revoke": {
            const which = words[1];
            if (!which)
                throw new Error("usage: /mods remote revoke <n|all>");
            const removed = store.revoke(which);
            return removed ? `Signed out ${removed} device${removed === 1 ? "" : "s"}.` : `No device "${which}".`;
        }
        case "new-passphrase":
            return `New passphrase, shown once: ${store.newPassphrase()}`;
        case "status": {
            const state = store.read();
            if (!state.enabled)
                return `Remote access off · /mods remote on opens the dashboard to your phone over Tailscale · ${state.devices.length} remembered device(s)`;
            const by = service.servedBy();
            return `Remote access on: ${await service.url()} · ${by === process.pid ? "served by this window" : by ? `served by OmO pid ${by}` : "waiting for an OmO window to serve it"} · ${state.devices.length} signed-in device(s)`;
        }
        default:
            throw new Error(USAGE);
    }
}
let shared;
export function remoteService(hub, dataDir) {
    shared ??= new RemoteService(hub, dataDir);
    return shared;
}
export default function remoteModule(pi, hub) {
    let ticker;
    pi.on("session_start", async (_event, ctx) => {
        const dataDir = extensionDataDir(ctx.agentDir);
        hub.configure(dataDir);
        const service = remoteService(hub, dataDir);
        if (ctx.mode !== "tui" || isSessionHost() || ticker)
            return;
        ticker = safeInterval("remote access", () => service.tick(), TICK_MS);
        void service.tick().catch(() => undefined);
    });
    pi.on("session_shutdown", async () => {
        if (ticker)
            clearInterval(ticker);
        ticker = undefined;
        await shared?.stop().catch(() => undefined);
        shared?.release();
    });
}
