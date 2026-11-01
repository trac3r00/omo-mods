import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
export const SETTINGS_KEYS = ["defaultProvider", "defaultModel", "defaultThinkingLevel", "enabledModels", "modelThinkingLevels", "modelServiceTiers", "retry", "skills", "theme", "packages"];
export const MODELS_KEYS = ["providers"];
export const MCP_KEYS = ["mcpServers", "servers"];
const REMOTE_SOURCE = /^(npm:|git:|https?:)/;
export function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function readJson(path) {
    try {
        return JSON.parse(readFileSync(path, "utf8"));
    }
    catch {
        return undefined;
    }
}
function pad(n, width = 2) {
    return String(n).padStart(width, "0");
}
export function stamp(date, seconds) {
    const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
    return `${day}-${pad(date.getHours())}${pad(date.getMinutes())}${seconds ? pad(date.getSeconds()) : ""}`;
}
export function remoteOnly(packages) {
    if (!Array.isArray(packages))
        return [];
    return packages.filter((entry) => {
        const source = typeof entry === "string" ? entry : isRecord(entry) ? entry.source : undefined;
        return typeof source === "string" && REMOTE_SOURCE.test(source);
    });
}
export function packageSource(entry) {
    const source = typeof entry === "string" ? entry : isRecord(entry) ? entry.source : undefined;
    return typeof source === "string" ? source : undefined;
}
export function omoConfigPath(home) {
    return [join(home, ".omo", "omo.jsonc"), join(home, ".omo", "omo.json")].find((path) => existsSync(path));
}
export function accountNames(entry) {
    if (!isRecord(entry))
        return [];
    const accounts = entry.accounts;
    if (Array.isArray(accounts)) {
        return accounts.flatMap((account) => {
            const name = typeof account === "string" ? account : isRecord(account) ? (account.name ?? account.id) : undefined;
            return typeof name === "string" ? [name] : [];
        });
    }
    return isRecord(accounts) ? Object.keys(accounts) : [];
}
export function registry(file, keys) {
    if (!isRecord(file))
        return undefined;
    const key = keys.find((name) => isRecord(file[name]));
    return key ? { key, entries: file[key] } : undefined;
}
