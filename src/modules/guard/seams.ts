import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isRecord, readJson } from "../../shared/data.ts";
import { CONTRACT, evaluateContract, type ContractItem, type ContractResult } from "./contract.ts";

export const SENPI_PACKAGE = "@code-yeongyu/senpi";

export interface Seam extends ContractItem {
	kind: "seam";
	file: string;
	needle: string | RegExp;
}

export type SeamResult = ContractResult;

/** The engine-internal seams of the contract; the contract in ./contract.ts is the single source. */
export const SEAMS: readonly Seam[] = CONTRACT.filter((item): item is Seam => item.kind === "seam");

export function probeSeams(engineDir: string): SeamResult[] {
	return evaluateContract(engineDir, SEAMS);
}

/** Bundled engines (senpi 2026.11.30+) ship no dist/core; omo-mods routes accounts there through the credential's own order. */
export function ordersAccountsNatively(engineDir: string): boolean {
	return !existsSync(join(engineDir, "dist", "core", "model-runtime.js")) && existsSync(join(engineDir, "dist", "bundle", "chunks", "session-worker.js"));
}

export function findEngineDir(from: string | undefined): string | undefined {
	let dir = from ? dirname(from) : undefined;
	while (dir && dir !== dirname(dir)) {
		const pkg = readJson<unknown>(join(dir, "package.json"), undefined);
		if (isRecord(pkg) && pkg.name === SENPI_PACKAGE) return dir;
		dir = dirname(dir);
	}
	return undefined;
}

export interface EngineVersions {
	senpi: string;
	omo?: string;
}

export function engineVersions(engineDir: string): EngineVersions {
	const senpi = readJson<{ version?: string }>(join(engineDir, "package.json"), {}).version ?? "unknown";
	const nested = join(engineDir, "..", "..", "..", "package.json");
	const hoisted = join(engineDir, "..", "..", "omo-ai", "package.json");
	const omo = [nested, hoisted].map((path) => readJson<{ name?: string; version?: string }>(path, {})).find((pkg) => pkg.name === "omo-ai" && pkg.version)?.version;
	return { senpi, ...(omo ? { omo } : {}) };
}

const EVENT_PATTERN = /^\s+on\(event: "([a-z_]+)"/gm;
const METHOD_PATTERN = /^\s{4}([a-zA-Z]+)\??(?:<[^>]*>)?\(/gm;

export function apiMembers(engineDir: string): string[] {
	const path = join(engineDir, "dist", "core", "extensions", "types.d.ts");
	if (!existsSync(path)) return [];
	const text = readFileSync(path, "utf8");
	const members = new Set<string>();
	for (const match of text.matchAll(EVENT_PATTERN)) members.add(`event:${match[1]}`);
	for (const match of text.matchAll(METHOD_PATTERN)) members.add(`fn:${match[1]}`);
	return [...members].sort();
}

/** Members of `removed` that this package's source actually references. */
export function usedMembers(removed: readonly string[], sources: readonly string[]): string[] {
	return removed.filter((member) => {
		const [kind, name] = member.split(":");
		if (!name) return false;
		const probe = kind === "event" ? `"${name}"` : `.${name}(`;
		return sources.some((source) => source.includes(probe));
	});
}
