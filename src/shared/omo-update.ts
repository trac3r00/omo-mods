import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { engineEntryCandidates } from "./engine.ts";
import { standaloneInstall } from "./standalone.ts";

export interface OmoUpdateCheck {
	available?: string;
	source: "host" | "registry" | "standalone" | "none";
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface Release {
	version: string;
	packageName?: string;
}

function isRelease(value: unknown): value is Release {
	return typeof value === "object" && value !== null && "version" in value && typeof value.version === "string";
}

function parseStable(version: string): [number, number, number] | undefined {
	const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
	return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

/** Numeric ordering for stable releases only; a prerelease pair is never advertised by the registry fallback. */
export function compareReleaseVersions(left: string, right: string): number | undefined {
	const a = parseStable(left);
	const b = parseStable(right);
	if (!a || !b) return undefined;
	for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return (a[index] ?? 0) - (b[index] ?? 0);
	return 0;
}

async function hostRelease(currentVersion: string): Promise<Release | undefined> {
	const entry = engineEntryCandidates().map((candidate) => join(dirname(candidate), "utils", "version-check.js")).find(existsSync);
	if (!entry) return undefined;
	const checker = await import(pathToFileURL(entry).href);
	const release: unknown = await checker.checkForNewPiVersion(currentVersion);
	return isRelease(release) ? release : undefined;
}

/** The newest release in what `omo update --dry-run` prints: "omo X is the newest ..." or "omo X is available ...". */
export function newestInDryRun(text: string): string | undefined {
	return /^omo (\S+) is (?:the newest|available)\b/m.exec(text)?.[1];
}

/** A standalone OmO updates from its own release channel, which npm's omo-ai can trail; undefined when `omo` is a package. */
export async function checkStandaloneUpdate(currentVersion: string, dryRun?: () => Promise<string>): Promise<OmoUpdateCheck | undefined> {
	const install = dryRun ? undefined : standaloneInstall();
	const ask = dryRun ?? (install && (async () => (await promisify(execFile)(install.command, ["update", "--dry-run"], { timeout: 30_000 })).stdout));
	if (!ask) return undefined;
	const newest = await ask().then(newestInDryRun, () => undefined);
	if (!newest) return { source: "none" };
	return { source: "standalone", ...((compareReleaseVersions(newest, currentVersion) ?? 0) > 0 ? { available: newest } : {}) };
}

async function registryRelease(currentVersion: string, fetchImpl: FetchLike, timeoutMs: number): Promise<string | undefined> {
	if (currentVersion.includes("-")) return undefined;
	const response = await fetchImpl("https://registry.npmjs.org/omo-ai", {
		headers: { Accept: "application/json" },
		signal: AbortSignal.timeout(timeoutMs),
	});
	if (!response.ok) return undefined;
	const body: unknown = await response.json();
	if (typeof body !== "object" || body === null || !("dist-tags" in body)) return undefined;
	const tags = (body as { "dist-tags"?: unknown })["dist-tags"];
	if (typeof tags !== "object" || tags === null) return undefined;
	const latest = (tags as Record<string, unknown>).latest;
	if (typeof latest !== "string") return undefined;
	const comparison = compareReleaseVersions(latest, currentVersion);
	return comparison !== undefined && comparison > 0 ? latest : undefined;
}

/**
 * A host release is used only when it names `omo-ai`; a host checker that imported another engine
 * module graph has no brand and checks the wrong package. Stable builds therefore fall back to the
 * npm `latest` tag, while a prerelease build never gets a stable registry answer.
 */
export async function checkOmoUpdate(
	currentVersion: string,
	options: { hostCheck?: (current: string) => Promise<unknown>; fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<OmoUpdateCheck> {
	try {
		const host = options.hostCheck ? await options.hostCheck(currentVersion) : await hostRelease(currentVersion);
		if (isRelease(host) && host.packageName === "omo-ai") return { available: host.version, source: "host" };
	} catch {
		// fall through to the registry
	}
	if (currentVersion.includes("-")) return { source: "none" };
	try {
		const available = await registryRelease(currentVersion, options.fetchImpl ?? fetch, options.timeoutMs ?? 10_000);
		return available ? { available, source: "registry" } : { source: "registry" };
	} catch {
		return { source: "none" };
	}
}

