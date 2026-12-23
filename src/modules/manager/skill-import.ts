import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { extensionPackageRoot } from "../../shared/paths.ts";
import { findSkillDirs, NAME_PATTERN, parseFrontmatter } from "./skill-discovery.ts";
import { excludedSkills, readGroupManifest } from "./skill-groups.ts";
import type { ProvenanceEntry, SkillCandidate, SkillManager, SkillOrigin } from "./skills.ts";

const run = promisify(execFile);
const BUNDLED_SOURCE = "omo-mods (bundled)";
/** Records written before the extension was renamed from omo-extension to omo-mods. */
const LEGACY_BUNDLED_SOURCE = "omo-extension (bundled)";

export function isBundledSource(source: string | undefined): boolean {
	return source === BUNDLED_SOURCE || source === LEGACY_BUNDLED_SOURCE;
}
export interface ImportOptions {
	names?: string[];
	origin?: SkillOrigin;
	overwrite?: boolean;
}

async function fetchSource(source: string, cwd: string): Promise<{ dir: string; subpath?: string; cleanup: () => void }> {
	const trimmed = source.trim();
	const local = trimmed.startsWith("~") ? join(homedir(), trimmed.slice(1)) : trimmed;
	if (isAbsolute(local) || local.startsWith(".")) {
		const full = resolve(cwd, local);
		if (!existsSync(full)) throw new Error(`no such path: ${full}`);
		return { dir: full, cleanup: () => undefined };
	}
	const tmp = mkdtempSync(join(tmpdir(), "omo-mods-skill-"));
	const cleanup = (): void => rmSync(tmp, { recursive: true, force: true });
	try {
		if (/^https?:\/\/.+\/SKILL\.md$/i.test(trimmed) || /^https?:\/\/raw\./i.test(trimmed)) {
			const response = await fetch(trimmed, { signal: AbortSignal.timeout(15_000) });
			if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
			const text = await response.text();
			const name = parseFrontmatter(text).name ?? basename(dirname(new URL(trimmed).pathname));
			const dir = join(tmp, name);
			mkdirSync(dir, { recursive: true });
			writeFileSync(join(dir, "SKILL.md"), text);
			return { dir: tmp, cleanup };
		}
		const gh = /^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^/]+)\/?(.*))?$/.exec(trimmed);
		const url = gh ? `https://github.com/${gh[1]}/${gh[2]}.git` : trimmed.replace(/^git:/, "https://");
		const branch = gh?.[3];
		await run("git", ["clone", "--depth", "1", ...(branch ? ["--branch", branch] : []), url, join(tmp, "repo")], { timeout: 120_000 });
		return { dir: join(tmp, "repo"), ...(gh?.[4] ? { subpath: gh[4] } : {}), cleanup };
	} catch (error) {
		cleanup();
		throw error;
	}
}

export async function inspectSkillSource(manager: SkillManager, source: string, cwd: string): Promise<SkillCandidate[]> {
	const fetched = await fetchSource(source, cwd);
	try {
		const base = fetched.subpath ? join(fetched.dir, fetched.subpath) : fetched.dir;
		const existing = new Set(manager.list().map((s) => s.name));
		return findSkillDirs(base, 4).map((dir) => {
			const fm = parseFrontmatter(readFileSync(join(dir, "SKILL.md"), "utf8"));
			const name = fm.name || basename(dir);
			return { name, description: fm.description ?? "", relPath: relative(fetched.dir, dir), hasScripts: existsSync(join(dir, "scripts")), exists: existing.has(name) };
		});
	} finally {
		fetched.cleanup();
	}
}

export async function importSkills(manager: SkillManager, source: string, cwd: string, options: ImportOptions = {}): Promise<string[]> {
	const root = manager.roots().find((r) => r.origin === (options.origin ?? "custom") && r.writable);
	if (!root) throw new Error("not a writable location");
	const fetched = await fetchSource(source, cwd);
	try {
		const base = fetched.subpath ? join(fetched.dir, fetched.subpath) : fetched.dir;
		const dirs = findSkillDirs(base, 4);
		if (dirs.length === 0) throw new Error("no SKILL.md found at that source");
		const selected = dirs
			.map((dir) => ({ dir, name: parseFrontmatter(readFileSync(join(dir, "SKILL.md"), "utf8")).name || basename(dir) }))
			.filter(({ name }) => !options.names || options.names.includes(name));
		for (const { name } of selected) {
			if (!NAME_PATTERN.test(name)) throw new Error(`refusing unsafe skill name "${name}"`);
			if (existsSync(join(root.path, name)) && !options.overwrite) throw new Error(`${name} already exists in ${root.label}; choose overwrite to replace it`);
		}
		const imported: string[] = [];
		const imports = manager.provenance();
		for (const { dir, name } of selected) {
			const target = join(root.path, name);
			if (existsSync(target)) manager.remove(target);
			mkdirSync(root.path, { recursive: true });
			cpSync(dir, target, { recursive: true, dereference: true, filter: (src) => !src.split(sep).includes(".git") });
			imports[target] = { source, importedAt: Date.now() };
			imported.push(name);
		}
		manager.recordProvenance(imports);
		return imported;
	} finally {
		fetched.cleanup();
	}
}

/** A dangling symlink is the user's entry too: existsSync follows it and says "free", then the copy dies with EEXIST. */
function occupied(path: string): boolean {
	try {
		lstatSync(path);
		return true;
	} catch {
		return false;
	}
}

/** Entries that never count toward a skill's identity: caches, VCS data and tool scratch. */
const HASH_SKIP = new Set([".pro-review", "__pycache__", ".DS_Store", "node_modules", ".git"]);
function skillFiles(dir: string): Array<{ rel: string; stamp: string }> {
	const out: Array<{ rel: string; stamp: string }> = [];
	const walk = (current: string, prefix: string): void => {
		for (const entry of readdirSync(current, { withFileTypes: true })) {
			if (HASH_SKIP.has(entry.name)) continue;
			const full = join(current, entry.name);
			const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
			let stat;
			try {
				stat = statSync(full, { bigint: true });
			} catch {
				continue;
			}
			if (stat.isDirectory()) walk(full, rel);
			else if (stat.isFile()) out.push({ rel, stamp: `${rel}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.ino}` });
		}
	};
	walk(dir, "");
	return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

/** Remembers tree hashes across sessions; an entry counts only while every file's size, times and inode are unchanged. */
export interface HashMemo {
	get(dir: string, stamp: string): string | undefined;
	set(dir: string, stamp: string, hash: string): void;
}

export function fileHashMemo(path: string): HashMemo & { save(): void } {
	let entries: Record<string, { stamp: string; hash: string }> = {};
	try {
		entries = JSON.parse(readFileSync(path, "utf8")) as typeof entries;
	} catch {
		// Missing or torn memo: every tree is hashed again.
	}
	let dirty = false;
	return {
		get: (dir, stamp) => (entries[dir]?.stamp === stamp ? entries[dir]?.hash : undefined),
		set: (dir, stamp, hash) => {
			entries[dir] = { stamp, hash };
			dirty = true;
		},
		save: () => {
			if (!dirty) return;
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, JSON.stringify(entries));
			dirty = false;
		},
	};
}

/** Deterministic identity of a skill directory: sorted relative paths plus file bytes, links followed like the install copy. */
export function skillTreeHash(dir: string, memo?: HashMemo): string {
	const files = skillFiles(dir);
	const stamp = memo ? createHash("sha256").update(files.map((file) => file.stamp).join("\n")).digest("hex") : "";
	const known = memo?.get(dir, stamp);
	if (known) return known;
	const hash = createHash("sha256");
	for (const { rel } of files) {
		const bytes = readFileSync(join(dir, rel));
		hash.update(`${rel}\0${bytes.length}\0`);
		hash.update(bytes);
	}
	const digest = hash.digest("hex");
	memo?.set(dir, stamp, digest);
	return digest;
}

/** parseFrontmatter drops indented keys, so the nested `metadata: { omo-mods: overrides-native }` flag is read here. */
function declaresNativeOverride(skillText: string): boolean {
	const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(skillText)?.[1];
	if (!block) return false;
	if (/^metadata:\s*\{[^}]*\bomo-mods:\s*["']?overrides-native["']?\s*[,}]/m.test(block)) return true;
	const nested = /^metadata:[ \t]*\r?\n((?:[ \t]+\S.*(?:\r?\n|$))+)/m.exec(block)?.[1];
	return nested !== undefined && /^[ \t]+omo-mods:\s*["']?overrides-native["']?\s*$/m.test(nested);
}

interface BundledSkill {
	name: string;
	dir: string;
	hash: string;
	overridesNative: boolean;
}

function bundledSkills(packageRoot: string, memo?: HashMemo): BundledSkill[] {
	const root = join(packageRoot, "skills");
	if (!existsSync(root)) return [];
	const out: BundledSkill[] = [];
	for (const dir of findSkillDirs(root, 1)) {
		const text = readFileSync(join(dir, "SKILL.md"), "utf8");
		const name = parseFrontmatter(text).name || basename(dir);
		if (NAME_PATTERN.test(name)) out.push({ name, dir, hash: skillTreeHash(dir, memo), overridesNative: declaresNativeOverride(text) });
	}
	return out;
}

type BundledState = "foreign" | "current" | "record-hash" | "update" | "outdated";

/** Whether the occupant of a bundled skill's target is ours, and if so how it relates to the shipped version. */
function bundledState(entry: ProvenanceEntry | undefined, target: string, bundled: BundledSkill, memo?: HashMemo): BundledState {
	if (entry && !isBundledSource(entry.source)) return "foreign";
	const stat = lstatSync(target);
	if (stat.isSymbolicLink() || !stat.isDirectory()) return "foreign";
	const installed = skillTreeHash(target, memo);
	// A copy without an install record (an older installer or a manual copy) is adopted when it is byte-identical to the
	// shipped version, so later releases reach it; a differing one is reported as outdated instead of silently left stale.
	if (installed === bundled.hash) return entry?.hash === installed ? "current" : "record-hash";
	return entry?.hash === installed ? "update" : "outdated";
}

/** Moves the installed copy to the restorable trash and copies the shipped one in; the caller records `imports`. */
function replaceWithShipped(manager: SkillManager, bundled: BundledSkill, target: string, imports: Record<string, ProvenanceEntry>): string {
	const { trashId } = manager.remove(target);
	cpSync(bundled.dir, target, { recursive: true, dereference: true });
	imports[target] = { source: BUNDLED_SOURCE, importedAt: Date.now(), hash: bundled.hash };
	return trashId;
}

export interface BundledSync {
	installed: string[];
	/** Unedited older copies replaced by the shipped version; the old copies are in the trash. */
	updated: string[];
	/** Edited or hash-less copies left untouched. */
	outdated: string[];
	/** Unedited copies of skills this package no longer ships, moved to the restorable trash. */
	retired: string[];
	/** Edited or unprovable copies of retired skills, kept once as user-owned and reported. */
	retained: string[];
	/** Unedited copies in groups turned off, moved to the disabled folder. */
	parked: string[];
	/** Parked copies whose group was turned back on, moved back into place. */
	unparked: string[];
	/** Edited copies in groups turned off, left active because the user owns the edit. */
	held: string[];
}

/**
 * Installs missing bundled skills and refreshes unedited ones. A bundled skill never shadows a same-named
 * skill, except one declaring `omo-mods: overrides-native`, which only yields to copies the user owns.
 * Skills in groups the user turned off are not installed, and unedited copies of them are parked in the
 * disabled folder; a copy the user disabled stays disabled.
 */
export function installBundledSkills(manager: SkillManager, packageRoot: string = extensionPackageRoot(), memo?: HashMemo & { save?(): void }): BundledSync {
	try {
		return syncBundledSkills(manager, packageRoot, memo);
	} finally {
		memo?.save?.();
	}
}

function syncBundledSkills(manager: SkillManager, packageRoot: string, memo: HashMemo | undefined): BundledSync {
	const result: BundledSync = { installed: [], updated: [], outdated: [], retired: [], retained: [], parked: [], unparked: [], held: [] };
	const custom = manager.roots().find((r) => r.origin === "custom");
	const shipped = bundledSkills(packageRoot, memo);
	if (!custom) return result;
	const present = manager.list();
	const imports = manager.provenance();
	const excluded = excludedSkills(readGroupManifest(packageRoot), manager.groupChoice());
	const disabledPath = (name: string): string => join(manager.disabledDir(custom.origin), name);
	let changed = false;
	for (const bundled of shipped) {
		const target = join(custom.path, bundled.name);
		const off = disabledPath(bundled.name);
		const entry = imports[target];
		if (excluded.has(bundled.name)) {
			if (!occupied(target)) continue;
			const state = bundledState(entry, target, bundled, memo);
			if (state === "foreign") continue;
			if (state === "outdated" || occupied(off)) {
				result.held.push(bundled.name);
				continue;
			}
			manager.setEnabled(target, false);
			imports[target] = { source: BUNDLED_SOURCE, importedAt: entry?.importedAt ?? Date.now(), hash: state === "update" ? entry?.hash : bundled.hash, parked: true };
			result.parked.push(bundled.name);
			changed = true;
			continue;
		}
		if (entry?.parked) {
			const { parked: _parked, ...unparked } = entry;
			imports[target] = unparked;
			changed = true;
			if (!occupied(target) && occupied(off)) {
				manager.setEnabled(off, true);
				result.unparked.push(bundled.name);
			}
		}
		if (occupied(target)) {
			const state = bundledState(imports[target], target, bundled, memo);
			if (state === "record-hash") {
				imports[target] = { source: BUNDLED_SOURCE, importedAt: imports[target]?.importedAt ?? Date.now(), hash: bundled.hash };
				changed = true;
			} else if (state === "update") {
				replaceWithShipped(manager, bundled, target, imports);
				result.updated.push(bundled.name);
				changed = true;
			} else if (state === "outdated") {
				result.outdated.push(bundled.name);
			}
			continue;
		}
		if (occupied(off)) continue;
		const shadowed = present.some((skill) => {
			if (!skill.enabled || skill.name !== bundled.name) return false;
			if (!bundled.overridesNative) return true;
			return !(skill.origin === "default" || skill.origin === "conditional" || (skill.imported && isBundledSource(skill.imported.source)));
		});
		if (shadowed) continue;
		mkdirSync(custom.path, { recursive: true });
		cpSync(bundled.dir, target, { recursive: true, dereference: true });
		imports[target] = { source: BUNDLED_SOURCE, importedAt: Date.now(), hash: bundled.hash };
		result.installed.push(bundled.name);
		changed = true;
	}
	const shippedNames = new Set(shipped.map((bundled) => bundled.name));
	for (const [target, entry] of Object.entries(imports)) {
		if (!isBundledSource(entry.source) || resolve(dirname(target)) !== resolve(custom.path)) continue;
		const name = basename(target);
		if (shippedNames.has(name)) continue;
		if (!occupied(target)) {
			if (entry.parked && occupied(disabledPath(name))) result.retained.push(name);
			delete imports[target];
			changed = true;
			continue;
		}
		let installed: string | undefined;
		try {
			if (lstatSync(target).isDirectory() && !lstatSync(target).isSymbolicLink()) installed = skillTreeHash(target, memo);
		} catch {
			installed = undefined;
		}
		if (entry.hash && installed === entry.hash) {
			try {
				manager.remove(target);
				result.retired.push(name);
			} catch {
				result.retained.push(name);
			}
		} else {
			result.retained.push(name);
		}
		delete imports[target];
		changed = true;
	}
	if (changed) manager.recordProvenance(imports);
	return result;
}

/** Bundled copies that differ from the shipped version and cannot be proven unedited. */
export function outdatedBundledSkills(manager: SkillManager, packageRoot: string = extensionPackageRoot()): string[] {
	const custom = manager.roots().find((r) => r.origin === "custom");
	if (!custom) return [];
	const imports = manager.provenance();
	return bundledSkills(packageRoot)
		.filter((bundled) => {
			const target = join(custom.path, bundled.name);
			return occupied(target) && bundledState(imports[target], target, bundled) === "outdated";
		})
		.map((bundled) => bundled.name);
}

/** Replaces an outdated (edited) bundled copy with the shipped one after the caller's confirmation; the old copy goes to the trash. */
export function forceUpdateBundled(manager: SkillManager, name: string, packageRoot: string = extensionPackageRoot()): { trashId: string } {
	const custom = manager.roots().find((r) => r.origin === "custom");
	const bundled = bundledSkills(packageRoot).find((b) => b.name === name);
	if (!custom || !bundled) throw new Error(`${name} is not a bundled skill`);
	const target = join(custom.path, name);
	const imports = manager.provenance();
	if (!occupied(target) || bundledState(imports[target], target, bundled) === "foreign") throw new Error(`${name} is not an installed bundled copy`);
	const trashId = replaceWithShipped(manager, bundled, target, imports);
	manager.recordProvenance(imports);
	return { trashId };
}
