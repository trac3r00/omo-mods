import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "../usage/util.ts";

/** Strings in Aside's daemon the handoff keys its behaviour on; each names what stops working without it. */
export const ASIDE_MARKERS = [
	{ id: "agent-prompt", needle: "You are Aside, a helpful", affects: "chat turns get the terminal context and the return tool" },
	{ id: "memory-prompt", needle: "You are now acting as the memory extraction subagent", affects: "memory notes share the chat's prompt cache" },
	{ id: "title-prompt", needle: "You are a title generator", affects: "title calls are told apart from chats" },
	{ id: "dream-prompt", needle: "You are Aside's memory dreaming pass", affects: "memory consolidation is skipped during a handoff" },
	{ id: "subagent-tool", needle: "subagent_profile", affects: "subagent calls are told apart from chats" },
	{ id: "capability-list", needle: "HIGH_CAPABILITY_UNTRUSTED_OUTPUT_MODEL_IDS", affects: "Aside's lower-capability warning is skipped for known models" },
] as const;

export interface AsideCompatReport {
	daemonVersion: string;
	checkedAt: number;
	missing: { id: string; affects: string }[];
	highCapabilityModels: string[];
}

function compareVersions(a: string, b: string): number {
	const pa = a.split(".").map(Number);
	const pb = b.split(".").map(Number);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

export function daemonBinary(home = homedir()): { version: string; path: string } | undefined {
	const base = join(home, "Library", "Application Support", "Aside", "AsideDaemon", process.arch === "arm64" ? "mac-arm64" : "mac-x64");
	if (!existsSync(base)) return undefined;
	const versions = readdirSync(base).filter((v) => /^\d+(\.\d+)+$/.test(v)).sort(compareVersions);
	for (const version of versions.reverse()) {
		const path = join(base, version, "Aside Daemon.app", "Contents", "MacOS", "aside-daemon");
		if (existsSync(path)) return { version, path };
	}
	return undefined;
}

export function scanDaemon(bytes: Buffer, daemonVersion: string, now = Date.now()): AsideCompatReport {
	const missing = ASIDE_MARKERS.filter((m) => bytes.indexOf(m.needle) === -1).map(({ id, affects }) => ({ id, affects }));
	const at = bytes.indexOf("HIGH_CAPABILITY_UNTRUSTED_OUTPUT_MODEL_IDS=");
	const list = at === -1 ? undefined : /`([^`]*)`/.exec(bytes.subarray(at, at + 4000).toString("utf8"))?.[1];
	return { daemonVersion, checkedAt: now, missing, highCapabilityModels: list ? list.split(",").map((s) => s.trim()).filter(Boolean) : [] };
}

/** Scans the installed daemon once per Aside version; later calls read the cached report. */
export function asideCompat(dataDir: string, home = homedir()): AsideCompatReport | undefined {
	const daemon = daemonBinary(home);
	if (!daemon) return undefined;
	const cacheFile = join(dataDir, "aside-compat.json");
	const cached = readJson<AsideCompatReport | undefined>(cacheFile, undefined);
	if (cached?.daemonVersion === daemon.version) return cached;
	const report = scanDaemon(readFileSync(daemon.path), daemon.version);
	writeJsonAtomic(cacheFile, report);
	return report;
}

export function describeCompat(report: AsideCompatReport, modelId?: string): { ok: boolean; detail: string; notes: string[] } {
	const notes = report.missing.map((m) => `Aside ${report.daemonVersion} no longer has "${m.id}": ${m.affects} will not work`);
	if (modelId && report.highCapabilityModels.length && !report.highCapabilityModels.includes(modelId))
		notes.push(`Aside ${report.daemonVersion} treats ${modelId} as lower-capability and wraps every tool result in a warning (about 100 tokens each)`);
	const ok = report.missing.length === 0;
	return { ok, detail: ok ? `ok (Aside ${report.daemonVersion})` : notes.slice(0, report.missing.length).join("; "), notes };
}
