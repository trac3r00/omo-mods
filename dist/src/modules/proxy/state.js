import { mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { extensionDataDir, resolveAgentDir } from "../../shared/paths.js";
const STATE_DIR = "proxy";
export function proxyStatePath(agentDir) {
    return join(extensionDataDir(agentDir ?? resolveAgentDir()), STATE_DIR, "proxy.json");
}
function parseProxyState(raw) {
    try {
        const state = JSON.parse(raw);
        if (typeof state !== "object" || state === null)
            return undefined;
        const value = state;
        if (typeof value.pid !== "number" || typeof value.port !== "number" || typeof value.startedAt !== "string" || typeof value.url !== "string")
            return undefined;
        return value;
    }
    catch {
        return undefined;
    }
}
export function readProxyState(agentDir) {
    try {
        return parseProxyState(readFileSync(proxyStatePath(agentDir), "utf8"));
    }
    catch {
        return undefined;
    }
}
export function writeProxyState(state, agentDir) {
    const path = proxyStatePath(agentDir);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
}
export function clearProxyState(agentDir) {
    try {
        unlinkSync(proxyStatePath(agentDir));
    }
    catch (error) {
        if (error.code !== "ENOENT")
            throw error;
    }
}
export function proxyAlive(state) {
    try {
        process.kill(state.pid, 0);
        return true;
    }
    catch (error) {
        if (error.code === "ESRCH")
            return false;
        throw error;
    }
}
