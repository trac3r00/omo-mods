import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveAgentDir } from "../../shared/paths.ts";
import { NAME_PATTERN } from "./skill-discovery.ts";
import { isBundledSource, skillTreeHash } from "./skill-import.ts";
import { SkillManager, type SkillEntry } from "./skills.ts";

export type SkillOwner = "native" | "bundled" | "edited-bundled" | "user";

export interface SkillFinding {
	kind: "shadowed" | "broken-reference";
	/** A problem fails the command; a note is context that needs no action. */
	level: "problem" | "note";
	skill: string;
	path: string;
	owner: SkillOwner;
	detail: string;
	fix: string;
}

export interface SkillHealth {
	active: number;
	findings: SkillFinding[];
	problems: number;
}

function versionOf(entry: SkillEntry): string | undefined {
	const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(join(entry.path, "SKILL.md"), "utf8"))?.[1] ?? "";
	return /^\s*version:\s*["']?([^\s"']+)/m.exec(frontmatter)?.[1];
}

/** Numeric dotted compare; a missing or non-numeric version never claims to be newer. */
function isNewer(candidate: string | undefined, current: string | undefined): boolean {
	if (!candidate || !current) return false;
	const a = candidate.split(".").map(Number), b = current.split(".").map(Number);
	if (a.concat(b).some(Number.isNaN)) return false;
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		const diff = (a[i] ?? 0) - (b[i] ?? 0);
		if (diff) return diff > 0;
	}
	return false;
}

function ownerOf(entry: SkillEntry): SkillOwner {
	if (entry.origin === "default" || entry.origin === "conditional") return "native";
	if (!entry.imported || !isBundledSource(entry.imported.source)) return "user";
	try {
		return entry.imported.hash && skillTreeHash(entry.path) === entry.imported.hash ? "bundled" : "edited-bundled";
	} catch {
		return "edited-bundled";
	}
}

/** What the person owning the file can do; native skills are read-only and are never edited in place. */
function fixFor(owner: SkillOwner, path: string, edit: string): string {
	if (owner === "native") return "OmO's own skill is read-only here: report it upstream, or fork it to Custom in /skills and fix the fork.";
	if (owner === "bundled") return "An unedited bundled copy: restart OmO or run `omo-mods update` to replace it with the shipped version.";
	if (owner === "edited-bundled") return `You edited this bundled copy, so it is kept as yours. In ${join(path, "SKILL.md")}, ${edit}; or take the shipped version from /skills (the old copy goes to the trash).`;
	return `Yours. In ${join(path, "SKILL.md")}, ${edit}.`;
}

/** Skill names a description routes to: the parenthesised names of its `Not for` boundary and any `$skill` token. */
export function referencedSkills(description: string): string[] {
	const names = new Set<string>();
	for (const sentence of description.split(/(?<=\.)\s+/)) {
		if (!sentence.startsWith("Not for")) continue;
		for (const [, group] of sentence.matchAll(/\(([^)]*)\)/g)) {
			for (const part of (group ?? "").split(/,|\bor\b|\band\b/)) if (NAME_PATTERN.test(part.trim())) names.add(part.trim());
		}
	}
	for (const [, name] of description.matchAll(/(?<![\w$])\$([a-z][a-z0-9_-]*)/g)) if (name) names.add(name);
	return [...names];
}

export function collectSkillHealth(manager: SkillManager): SkillHealth {
	const all = manager.list();
	const active = new Map<string, SkillEntry>();
	for (const entry of all) if (entry.enabled && !entry.shadowedBy) active.set(entry.name, entry);
	const disabled = new Set(all.filter((entry) => !entry.enabled).map((entry) => entry.name));
	const nativeVisible = all.some((entry) => entry.origin === "default" || entry.origin === "conditional");
	const findings: SkillFinding[] = [];

	for (const entry of all) {
		const winner = entry.shadowedBy ? active.get(entry.name) : undefined;
		if (!winner) continue;
		const [hidden, hiding] = [versionOf(entry), versionOf(winner)];
		const staleWinner = isNewer(hidden, hiding);
		findings.push({
			kind: "shadowed", level: staleWinner ? "problem" : "note", skill: entry.name, path: entry.path, owner: ownerOf(entry),
			detail: `${winner.rootLabel} v${hiding ?? "?"} (${winner.path}) shadows ${entry.rootLabel} v${hidden ?? "?"} (${entry.path})${staleWinner ? "; the hidden copy is newer" : ""}`,
			fix: ownerOf(winner) === "native"
				? `The native copy wins and this one never loads: rename or remove ${entry.path} (read-only native skills stay untouched).`
				: `Precedence is inferred from root order, not runtime-verified: confirm which copy loads before removing ${winner.path} or ${entry.path} in /skills.`,
		});
	}

	for (const entry of active.values()) {
		for (const target of referencedSkills(entry.description)) {
			if (target === entry.name || active.has(target)) continue;
			const owner = ownerOf(entry);
			const state = disabled.has(target) ? "is disabled" : "is not installed (retired, renamed or never shipped)";
			findings.push({
				kind: "broken-reference", level: nativeVisible || disabled.has(target) ? "problem" : "note", skill: entry.name, path: entry.path, owner,
				detail: `description routes to "${target}", which ${state}${nativeVisible ? "" : "; OmO's own skills were not found, so it may be a native skill"}`,
				fix: disabled.has(target) ? `Enable ${target} in /skills.` : fixFor(owner, entry.path, `point the reference at the skill that replaced ${target} or drop it`),
			});
		}
	}
	return { active: active.size, findings, problems: findings.filter((finding) => finding.level === "problem").length };
}

export function renderSkillHealth(health: SkillHealth): string[] {
	const lines = [`Skills: ${health.active} active; ${health.findings.length} finding(s), ${health.problems} problem(s).`];
	for (const finding of health.findings) {
		lines.push(`${finding.level === "problem" ? "!" : "-"} ${finding.kind} ${finding.skill} [${finding.owner}]: ${finding.detail}`, `    fix: ${finding.fix}`);
	}
	lines.push(health.problems ? `${health.problems} skill problem(s) need attention; no files changed.` : "Healthy; no files changed.");
	return lines;
}

const USAGE = "omo-mods skills health [--json]";

/** Read-only: lists active and shadowed skill copies and routing references that name no installed skill. */
export function skillsCommand(argv: readonly string[], manager: SkillManager = new SkillManager(resolveAgentDir(), process.cwd())): number {
	const flags = argv.slice(1);
	if (argv[0] !== "health" || flags.some((flag) => flag !== "--json")) {
		process.stderr.write(`${USAGE}\n`);
		return 2;
	}
	const health = collectSkillHealth(manager);
	process.stdout.write(flags.includes("--json") ? `${JSON.stringify(health, null, 2)}\n` : `${renderSkillHealth(health).join("\n")}\n`);
	return health.problems ? 1 : 0;
}
