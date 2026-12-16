import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord } from "../../shared/data.ts";

export const SKILL_GROUPS = ["core", "operations", "productivity", "specialized"] as const;
export type SkillGroup = (typeof SKILL_GROUPS)[number];

export interface GroupInfo {
	label: string;
	summary: string;
	skills: string[];
}
export type GroupManifest = Record<SkillGroup, GroupInfo>;

export const isSkillGroup = (value: unknown): value is SkillGroup => SKILL_GROUPS.includes(value as SkillGroup);

/** `skills/groups.json` beside the bundled skills. An unreadable manifest groups nothing, so every bundled skill installs. */
export function readGroupManifest(packageRoot: string): GroupManifest {
	let raw: unknown;
	try {
		raw = JSON.parse(readFileSync(join(packageRoot, "skills", "groups.json"), "utf8"));
	} catch {
		raw = {};
	}
	const out = {} as GroupManifest;
	for (const group of SKILL_GROUPS) {
		const info = isRecord(raw) && isRecord(raw[group]) ? raw[group] : {};
		out[group] = {
			label: typeof info.label === "string" ? info.label : group,
			summary: typeof info.summary === "string" ? info.summary : "",
			skills: Array.isArray(info.skills) ? info.skills.filter((name): name is string => typeof name === "string") : [],
		};
	}
	return out;
}

/** The stored choice; `null` is every group, the default for a missing, unreadable or full selection. Core is always in. */
export function normalizeGroups(value: unknown): SkillGroup[] | null {
	if (!Array.isArray(value)) return null;
	const picked = new Set<SkillGroup>(["core", ...value.filter(isSkillGroup)]);
	return picked.size === SKILL_GROUPS.length ? null : SKILL_GROUPS.filter((group) => picked.has(group));
}

/** Bundled skills the choice leaves out. A skill no group lists stays in, so a manifest gap never hides a skill. */
export function excludedSkills(manifest: GroupManifest, choice: SkillGroup[] | null): Set<string> {
	if (!choice) return new Set();
	return new Set(SKILL_GROUPS.filter((group) => group !== "core" && !choice.includes(group)).flatMap((group) => manifest[group].skills));
}

const USAGE = `usage: /skills groups [all|only <group,...>|on <group>|off <group>]; groups: ${SKILL_GROUPS.join(", ")} (core is always on)`;

export function changeGroups(choice: SkillGroup[] | null, words: readonly string[]): SkillGroup[] | null {
	const [verb, arg, ...extra] = words.map((word) => word.toLowerCase());
	if (verb === "all" && arg === undefined) return null;
	if (extra.length > 0 || arg === undefined) throw new Error(USAGE);
	const current = choice ?? [...SKILL_GROUPS];
	if (verb === "only") {
		const names = arg.split(",").filter(Boolean);
		if (names.length === 0 || !names.every(isSkillGroup)) throw new Error(USAGE);
		return normalizeGroups(names);
	}
	if (!isSkillGroup(arg)) throw new Error(USAGE);
	if (verb === "on") return normalizeGroups([...current, arg]);
	if (verb === "off") {
		if (arg === "core") throw new Error("core is always installed; turn off one of its skills in /skills instead");
		return normalizeGroups(current.filter((group) => group !== arg));
	}
	throw new Error(USAGE);
}

export function describeGroups(manifest: GroupManifest, choice: SkillGroup[] | null): string {
	return SKILL_GROUPS.map((group) => {
		const state = group === "core" ? "always" : !choice || choice.includes(group) ? "on" : "off";
		const { label, skills } = manifest[group];
		return `${label} (${group}) ${state}: ${skills.join(", ") || "none"}`;
	}).join("\n");
}
