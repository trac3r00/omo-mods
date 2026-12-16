import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { extensionDataDir, omoAiRoot } from "../../shared/paths.ts";
import { readJson, writeJsonAtomic } from "../../shared/data.ts";
import { dirSize, findSkillDirs, NAME_PATTERN, parseFrontmatter } from "./skill-discovery.ts";
import { normalizeGroups, type SkillGroup } from "./skill-groups.ts";
import { importSkills, inspectSkillSource, installBundledSkills, type ImportOptions } from "./skill-import.ts";

export { parseFrontmatter };
export type SkillOrigin = "default" | "conditional" | "custom" | "user" | "project";

/**
 * `hash` is the tree hash of what a bundled install or update put on disk; it proves the copy is unedited.
 * `parked` marks a bundled copy moved to the disabled folder because its group was turned off; the record stays
 * keyed by the live path so turning the group back on restores exactly that copy.
 */
export interface ProvenanceEntry {
	source: string;
	importedAt: number;
	hash?: string;
	parked?: boolean;
}

export interface SkillRoot {
	origin: SkillOrigin;
	label: string;
	path: string;
	writable: boolean;
}

export interface SkillEntry {
	name: string;
	description: string;
	origin: SkillOrigin;
	rootLabel: string;
	path: string;
	writable: boolean;
	enabled: boolean;
	explicitOnly: boolean;
	hasScripts: boolean;
	hasMcp: boolean;
	linked: boolean;
	imported?: ProvenanceEntry;
	shadowedBy?: string;
	sizeBytes: number;
}

export interface SkillCandidate {
	name: string;
	description: string;
	relPath: string;
	hasScripts: boolean;
	exists: boolean;
}

export class SkillManager {
	private readonly dataDir: string;
	private readonly agentDir: string;
	private readonly cwd: string;
	private readonly rootsOverride: SkillRoot[] | undefined;

	constructor(agentDir: string, cwd: string, rootsOverride?: SkillRoot[]) {
		this.agentDir = agentDir;
		this.cwd = cwd;
		this.rootsOverride = rootsOverride;
		this.dataDir = join(extensionDataDir(agentDir), "manager");
	}

	roots(): SkillRoot[] {
		if (this.rootsOverride) return this.rootsOverride;
		const omo = omoAiRoot();
		const roots: SkillRoot[] = [];
		if (omo) {
			roots.push({ origin: "default", label: "OmO default", path: join(omo, "plugin", "skills"), writable: false });
			roots.push({ origin: "conditional", label: "OmO conditional", path: join(omo, "plugin", "skills-conditional"), writable: false });
		}
		roots.push({ origin: "custom", label: "Custom (~/.agents/skills)", path: join(homedir(), ".agents", "skills"), writable: true });
		roots.push({ origin: "user", label: "OmO user skills", path: join(this.agentDir, "skills"), writable: true });
		roots.push({ origin: "project", label: "This project (.omo/skills)", path: join(this.cwd, ".omo", "skills"), writable: true });
		return roots;
	}

	private importsPath(): string {
		return join(this.dataDir, "imports.json");
	}

	provenance(): Record<string, ProvenanceEntry> {
		return readJson(this.importsPath(), {});
	}

	recordProvenance(entries: Record<string, ProvenanceEntry>): void {
		writeJsonAtomic(this.importsPath(), entries);
	}

	private groupsPath(): string {
		return join(this.dataDir, "skill-groups.json");
	}

	groupChoice(): SkillGroup[] | null {
		return normalizeGroups(readJson<{ groups?: unknown }>(this.groupsPath(), {}).groups);
	}

	setGroupChoice(choice: SkillGroup[] | null): void {
		const groups = normalizeGroups(choice);
		if (groups) writeJsonAtomic(this.groupsPath(), { groups });
		else rmSync(this.groupsPath(), { force: true });
	}

	installBundled(): string[] {
		return installBundledSkills(this).installed;
	}

	inspect(source: string): Promise<SkillCandidate[]> {
		return inspectSkillSource(this, source, this.cwd);
	}

	import(source: string, options: ImportOptions = {}): Promise<string[]> {
		return importSkills(this, source, this.cwd, options);
	}

	disabledDir(origin: SkillOrigin): string {
		return join(this.dataDir, "disabled", origin);
	}

	list(): SkillEntry[] {
		const imports = this.provenance();
		const entries: SkillEntry[] = [];
		const seen = new Map<string, SkillEntry>();
		const add = (root: SkillRoot, dir: string, enabled: boolean): void => {
			let text: string;
			try {
				text = readFileSync(join(dir, "SKILL.md"), "utf8");
			} catch {
				return;
			}
			const fm = parseFrontmatter(text);
			const name = fm.name || basename(dir);
			const entry: SkillEntry = {
				name,
				description: fm.description ?? "",
				origin: root.origin,
				rootLabel: root.label,
				path: dir,
				writable: root.writable,
				enabled,
				explicitOnly: fm["disable-model-invocation"] === "true",
				hasScripts: existsSync(join(dir, "scripts")),
				hasMcp: existsSync(join(dir, "mcp.json")) || /^mcp:/m.test(text),
				linked: lstatSync(dir).isSymbolicLink(),
				...(imports[dir] ? { imported: imports[dir] } : {}),
				sizeBytes: dirSize(dir),
			};
			const first = enabled ? seen.get(name) : undefined;
			if (first) entry.shadowedBy = `${first.rootLabel} (${first.path})`;
			else if (enabled) seen.set(name, entry);
			entries.push(entry);
		};
		for (const root of this.roots()) {
			if (existsSync(root.path)) for (const dir of findSkillDirs(root.path, root.origin === "project" ? 2 : 1)) add(root, dir, true);
			const disabled = this.disabledDir(root.origin);
			if (root.writable && existsSync(disabled)) for (const dir of findSkillDirs(disabled, 1)) add(root, dir, false);
		}
		return entries;
	}

	private assertWritable(path: string): SkillRoot {
		const full = resolve(path);
		const root = this.roots().find((r) => r.writable && (full.startsWith(`${resolve(r.path)}${sep}`) || full.startsWith(`${resolve(this.disabledDir(r.origin))}${sep}`)));
		if (!root) throw new Error("this skill is read-only here; fork it to Custom to edit");
		return root;
	}

	read(path: string): string {
		const full = resolve(path, "SKILL.md");
		if (!this.list().some((s) => resolve(s.path, "SKILL.md") === full)) throw new Error("unknown skill");
		return readFileSync(full, "utf8");
	}

	save(path: string, content: string): void {
		this.assertWritable(path);
		const fm = parseFrontmatter(content);
		if (!fm.name || !fm.description) throw new Error("SKILL.md needs front matter with name and description");
		writeFileSync(join(path, "SKILL.md"), content);
	}

	create(name: string, description: string, origin: SkillOrigin = "custom"): string {
		if (!NAME_PATTERN.test(name)) throw new Error("name: lowercase letters, digits, - or _");
		const root = this.roots().find((r) => r.origin === origin && r.writable);
		if (!root) throw new Error("not a writable location");
		const dir = join(root.path, name);
		if (existsSync(dir)) throw new Error(`${name} already exists in ${root.label}`);
		mkdirSync(dir, { recursive: true });
		const safeDescription = description.replace(/"/g, "'").replace(/\s+/g, " ").trim() || `Describe when ${name} should be used.`;
		writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: "${safeDescription}"\n---\n\n# ${name}\n\nWrite the instructions here.\n`);
		return dir;
	}

	fork(path: string): string {
		if (!this.list().some((s) => s.path === path)) throw new Error("unknown skill");
		const custom = this.roots().find((r) => r.origin === "custom");
		if (!custom) throw new Error("no custom skill root");
		const target = join(custom.path, basename(path));
		if (existsSync(target)) throw new Error(`${basename(path)} already exists in Custom`);
		mkdirSync(custom.path, { recursive: true });
		cpSync(path, target, { recursive: true, dereference: true });
		return target;
	}

	remove(path: string): { trashId: string } {
		this.assertWritable(path);
		const trash = join(this.dataDir, "trash");
		mkdirSync(trash, { recursive: true });
		const trashId = `${Date.now()}__${basename(path)}`;
		writeJsonAtomic(join(trash, `${trashId}.json`), { from: path });
		renameSync(path, join(trash, trashId));
		return { trashId };
	}

	restore(trashId: string): string {
		const trash = join(this.dataDir, "trash");
		const meta = readJson<{ from?: string }>(join(trash, `${basename(trashId)}.json`), {});
		if (!meta.from) throw new Error("nothing to restore");
		if (existsSync(meta.from)) throw new Error("a skill already exists at the original location");
		mkdirSync(dirname(meta.from), { recursive: true });
		renameSync(join(trash, basename(trashId)), meta.from);
		rmSync(join(trash, `${basename(trashId)}.json`), { force: true });
		return meta.from;
	}

	setEnabled(path: string, enabled: boolean): string {
		const root = this.assertWritable(path);
		const target = enabled ? join(root.path, basename(path)) : join(this.disabledDir(root.origin), basename(path));
		if (resolve(target) === resolve(path)) return path;
		if (existsSync(target)) throw new Error(`${basename(path)} already exists at ${target}`);
		mkdirSync(dirname(target), { recursive: true });
		renameSync(path, target);
		return target;
	}

}