import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Feature } from "../../shared/health.ts";
import { isRecord, readJson } from "../usage/util.ts";

export const SENPI_PACKAGE = "@code-yeongyu/senpi";

/** Engine internals this package relies on beyond the public extension API. Paths are relative to the engine's dist/. */
export interface SeamLocation {
	file: string;
	needle: string;
}

export interface Seam extends SeamLocation {
	feature: Feature;
	name: string;
	alternatives?: readonly SeamLocation[];
}

export const SEAMS: readonly Seam[] = [
	{ feature: "server-pause", name: "engine skips retry for no-turn-retry errors", file: "core/agent-session.js", needle: '"senpi:no-turn-retry:"' },
	{ feature: "server-pause", name: "message_end handlers may replace the message", file: "core/agent-session.js", needle: "emitMessageEnd(" },
	{ feature: "steering", name: "credential pool loader", file: "core/model-runtime.js", needle: "loadCredentialPool(" },
	{
		feature: "steering",
		name: "rotation slot listing",
		file: "core/credential-pool/rotation-stream.js",
		needle: "export async function listRotationSlots",
		alternatives: [{ file: "core/credential-pool/rotation-slots.js", needle: "export async function listRotationSlots" }],
	},
	{ feature: "steering", name: "slot health writes", file: "core/credential-pool/state-store.js", needle: "mutateSlotState(" },
	{ feature: "steering", name: "auth storage read", file: "core/auth-storage.js", needle: "async read(provider" },
	{ feature: "steering", name: "auth storage modify", file: "core/auth-storage.js", needle: "async modify(provider" },
	{ feature: "control", name: "input events carry their source", file: "core/extensions/types.d.ts", needle: 'export type InputSource = "interactive" | "rpc" | "extension"' },
	{ feature: "control", name: "steer and follow-up delivery", file: "core/extensions/types.d.ts", needle: 'deliverAs?: "steer" | "followUp"' },
	{ feature: "aside", name: "model registry streams with request-time auth", file: "core/model-registry.d.ts", needle: "streamSimple(model" },
	{ feature: "aside", name: "settings expose fallback chains", file: "core/settings-manager.js", needle: "getRawFallbackChains(" },
	{ feature: "aside", name: "session branch reads", file: "core/session-manager.d.ts", needle: '"getBranch"' },
];

export interface SeamResult extends Seam {
	ok: boolean;
}

export function probeSeams(engineDir: string): SeamResult[] {
	const cache = new Map<string, string | undefined>();
	const text = (file: string): string | undefined => {
		if (!cache.has(file)) {
			const path = join(engineDir, "dist", file);
			cache.set(file, existsSync(path) ? readFileSync(path, "utf8") : undefined);
		}
		return cache.get(file);
	};
	return SEAMS.map((seam) => ({
		...seam,
		ok: [seam, ...(seam.alternatives ?? [])].some((location) => text(location.file)?.includes(location.needle) === true),
	}));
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
