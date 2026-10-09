import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type JsonObject = Record<string, unknown>;

export interface ProviderInfo {
	id: string;
	type: string;
	accounts: string[];
}

export const SETTINGS_KEYS = ["defaultProvider", "defaultModel", "defaultThinkingLevel", "enabledModels", "modelThinkingLevels", "modelServiceTiers", "retry", "skills", "theme", "packages"];
export const MODELS_KEYS = ["providers"];
export const MCP_KEYS = ["mcpServers", "servers"];

const REMOTE_SOURCE = /^(npm:|git:|https?:)/;

export function isRecord(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readJson(path: string): unknown {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return undefined;
	}
}

function pad(n: number, width = 2): string {
	return String(n).padStart(width, "0");
}

export function stamp(date: Date, seconds: boolean): string {
	const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
	return `${day}-${pad(date.getHours())}${pad(date.getMinutes())}${seconds ? pad(date.getSeconds()) : ""}`;
}

export function remoteOnly(packages: unknown): unknown[] {
	if (!Array.isArray(packages)) return [];
	return packages.filter((entry) => {
		const source = typeof entry === "string" ? entry : isRecord(entry) ? entry.source : undefined;
		return typeof source === "string" && REMOTE_SOURCE.test(source);
	});
}

export function packageSource(entry: unknown): string | undefined {
	const source = typeof entry === "string" ? entry : isRecord(entry) ? entry.source : undefined;
	return typeof source === "string" ? source : undefined;
}

export function omoConfigPath(home: string): string | undefined {
	return [join(home, ".omo", "omo.jsonc"), join(home, ".omo", "omo.json")].find((path) => existsSync(path));
}

export function accountNames(entry: unknown): string[] {
	if (!isRecord(entry)) return [];
	const accounts = entry.accounts;
	if (Array.isArray(accounts)) {
		return accounts.flatMap((account) => {
			const name = typeof account === "string" ? account : isRecord(account) ? (account.name ?? account.id) : undefined;
			return typeof name === "string" ? [name] : [];
		});
	}
	return isRecord(accounts) ? Object.keys(accounts) : [];
}

export function registry(file: unknown, keys: string[]): { key: string; entries: JsonObject } | undefined {
	if (!isRecord(file)) return undefined;
	const key = keys.find((name) => isRecord(file[name]));
	return key ? { key, entries: file[key] as JsonObject } : undefined;
}
