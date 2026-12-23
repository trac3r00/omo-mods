import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "../../shared/data.ts";

/** The system prompts that start Aside's title calls: before 1.26, and since 1.26.1126. */
export const TITLE_PROMPTS = ["You are a title generator", "You name conversations in the app's task list"] as const;

/**
 * Strings in Aside's daemon the handoff keys its behaviour on; each names what stops working without it.
 * A marker holds when any of its alternatives is present (Aside rewrites prompts between releases).
 * Since 2.26 Aside fences every tool result for every model instead of keeping a trusted-model rule.
 */
export const ASIDE_MARKERS: readonly { id: string; needles: readonly string[]; affects: string }[] = [
	{ id: "agent-prompt", needles: ["You are Aside, a helpful"], affects: "chat turns get the terminal context and the return tool" },
	{ id: "memory-prompt", needles: ["You are now acting as the memory extraction subagent"], affects: "memory notes share the chat's prompt cache" },
	{ id: "title-prompt", needles: TITLE_PROMPTS, affects: "title calls are told apart from chats" },
	{ id: "dream-prompt", needles: ["You are Aside's memory dreaming pass"], affects: "memory consolidation is skipped during a handoff" },
	{ id: "subagent-tool", needles: ["subagent_profile"], affects: "subagent calls are told apart from chats" },
	{ id: "capability-list", needles: ["HIGH_CAPABILITY_UNTRUSTED_OUTPUT_MODEL_IDS", "MIN_TRUSTED_MODEL_VERSIONS=", "<untrusted_tool_output_"], affects: "Aside's lower-capability warning is skipped for known models" },
];

/** Bumped when scanning learns something new, so a report cached for the same Aside version is redone. */
const SCANNER = 3;

/** Aside 1.26+: a model is trusted (no tool-output warning) by family and minimum version, never as a small tier. */
export interface TrustRule {
	minVersions: Record<string, [number, number]>;
	versionPattern: string;
	smallPattern: string;
}

export interface AsideCompatReport {
	daemonVersion: string;
	checkedAt: number;
	scanner?: number;
	missing: { id: string; affects: string }[];
	highCapabilityModels: string[];
	trustRule?: TrustRule;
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

function readTrustRule(bytes: Buffer): TrustRule | undefined {
	const at = bytes.indexOf("MIN_TRUSTED_MODEL_VERSIONS=");
	if (at === -1) return undefined;
	const text = bytes.subarray(at, at + 2000).toString("utf8");
	const map = /^MIN_TRUSTED_MODEL_VERSIONS=\{([^}]*)\}/.exec(text)?.[1];
	const versionPattern = /MODEL_VERSION_PATTERN=\/(.+?)\/[a-z]*,/.exec(text)?.[1];
	const smallPattern = /SMALL_MODEL_TIER_PATTERN=\/(.+?)\/[a-z]*[,}]/.exec(text)?.[1];
	if (!map || !versionPattern || !smallPattern) return undefined;
	const minVersions: Record<string, [number, number]> = {};
	for (const [, family, major, minor] of map.matchAll(/(\w+):\[(\d+),(\d+)\]/g)) minVersions[family!] = [Number(major), Number(minor)];
	try {
		new RegExp(versionPattern);
		new RegExp(smallPattern);
	} catch {
		return undefined;
	}
	return Object.keys(minVersions).length > 0 ? { minVersions, versionPattern, smallPattern } : undefined;
}

/** Mirrors Aside's `shouldGuardUntrustedToolOutput`: true when Aside wraps the model's tool results in a warning. */
export function guardsToolOutput(rule: TrustRule, modelId: string): boolean {
	const id = modelId.split("/").at(-1) ?? modelId;
	const match = !new RegExp(rule.smallPattern).test(id) && new RegExp(rule.versionPattern).exec(id);
	if (!match) return true;
	const [, family = "", major = "0", minor = "0"] = match;
	const floor = rule.minVersions[family];
	if (!floor) return true;
	return Number(major) < floor[0] || (Number(major) === floor[0] && Number(minor) < floor[1]);
}

export function scanDaemon(bytes: Buffer, daemonVersion: string, now = Date.now()): AsideCompatReport {
	const missing = ASIDE_MARKERS.filter((m) => m.needles.every((needle) => bytes.indexOf(needle) === -1)).map(({ id, affects }) => ({ id, affects }));
	const at = bytes.indexOf("HIGH_CAPABILITY_UNTRUSTED_OUTPUT_MODEL_IDS=");
	const list = at === -1 ? undefined : /`([^`]*)`/.exec(bytes.subarray(at, at + 4000).toString("utf8"))?.[1];
	const trustRule = readTrustRule(bytes);
	return {
		daemonVersion, checkedAt: now, scanner: SCANNER, missing,
		highCapabilityModels: list ? list.split(",").map((s) => s.trim()).filter(Boolean) : [],
		...(trustRule ? { trustRule } : {}),
	};
}

/** Scans the installed daemon once per Aside version; later calls read the cached report. */
export function asideCompat(dataDir: string, home = homedir()): AsideCompatReport | undefined {
	const daemon = daemonBinary(home);
	if (!daemon) return undefined;
	const cacheFile = join(dataDir, "aside-compat.json");
	const cached = readJson<AsideCompatReport | undefined>(cacheFile, undefined);
	if (cached?.daemonVersion === daemon.version && cached.scanner === SCANNER) return cached;
	const report = scanDaemon(readFileSync(daemon.path), daemon.version);
	writeJsonAtomic(cacheFile, report);
	return report;
}

export function describeCompat(report: AsideCompatReport, modelId?: string): { ok: boolean; detail: string; notes: string[] } {
	const notes = report.missing.map((m) => `Aside ${report.daemonVersion} no longer has "${m.id}": ${m.affects} will not work`);
	const guarded = !modelId ? false
		: report.highCapabilityModels.length ? !report.highCapabilityModels.includes(modelId)
		: report.trustRule ? guardsToolOutput(report.trustRule, modelId) : false;
	if (modelId && guarded)
		notes.push(`Aside ${report.daemonVersion} treats ${modelId} as lower-capability and wraps every tool result in a warning (about 100 tokens each)`);
	const ok = report.missing.length === 0;
	return { ok, detail: ok ? `ok (Aside ${report.daemonVersion})` : notes.slice(0, report.missing.length).join("; "), notes };
}
