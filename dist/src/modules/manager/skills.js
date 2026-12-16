import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { extensionDataDir, omoAiRoot } from "../../shared/paths.js";
import { readJson, writeJsonAtomic } from "../../shared/data.js";
import { dirSize, findSkillDirs, NAME_PATTERN, parseFrontmatter } from "./skill-discovery.js";
import { normalizeGroups } from "./skill-groups.js";
import { importSkills, inspectSkillSource, installBundledSkills } from "./skill-import.js";
export { parseFrontmatter };
export class SkillManager {
    dataDir;
    agentDir;
    cwd;
    rootsOverride;
    constructor(agentDir, cwd, rootsOverride) {
        this.agentDir = agentDir;
        this.cwd = cwd;
        this.rootsOverride = rootsOverride;
        this.dataDir = join(extensionDataDir(agentDir), "manager");
    }
    roots() {
        if (this.rootsOverride)
            return this.rootsOverride;
        const omo = omoAiRoot();
        const roots = [];
        if (omo) {
            roots.push({ origin: "default", label: "OmO default", path: join(omo, "plugin", "skills"), writable: false });
            roots.push({ origin: "conditional", label: "OmO conditional", path: join(omo, "plugin", "skills-conditional"), writable: false });
        }
        roots.push({ origin: "custom", label: "Custom (~/.agents/skills)", path: join(homedir(), ".agents", "skills"), writable: true });
        roots.push({ origin: "user", label: "OmO user skills", path: join(this.agentDir, "skills"), writable: true });
        roots.push({ origin: "project", label: "This project (.omo/skills)", path: join(this.cwd, ".omo", "skills"), writable: true });
        return roots;
    }
    importsPath() {
        return join(this.dataDir, "imports.json");
    }
    provenance() {
        return readJson(this.importsPath(), {});
    }
    recordProvenance(entries) {
        writeJsonAtomic(this.importsPath(), entries);
    }
    groupsPath() {
        return join(this.dataDir, "skill-groups.json");
    }
    groupChoice() {
        return normalizeGroups(readJson(this.groupsPath(), {}).groups);
    }
    setGroupChoice(choice) {
        const groups = normalizeGroups(choice);
        if (groups)
            writeJsonAtomic(this.groupsPath(), { groups });
        else
            rmSync(this.groupsPath(), { force: true });
    }
    installBundled() {
        return installBundledSkills(this).installed;
    }
    inspect(source) {
        return inspectSkillSource(this, source, this.cwd);
    }
    import(source, options = {}) {
        return importSkills(this, source, this.cwd, options);
    }
    disabledDir(origin) {
        return join(this.dataDir, "disabled", origin);
    }
    list() {
        const imports = this.provenance();
        const entries = [];
        const seen = new Map();
        const add = (root, dir, enabled) => {
            let text;
            try {
                text = readFileSync(join(dir, "SKILL.md"), "utf8");
            }
            catch {
                return;
            }
            const fm = parseFrontmatter(text);
            const name = fm.name || basename(dir);
            const entry = {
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
            if (first)
                entry.shadowedBy = `${first.rootLabel} (${first.path})`;
            else if (enabled)
                seen.set(name, entry);
            entries.push(entry);
        };
        for (const root of this.roots()) {
            if (existsSync(root.path))
                for (const dir of findSkillDirs(root.path, root.origin === "project" ? 2 : 1))
                    add(root, dir, true);
            const disabled = this.disabledDir(root.origin);
            if (root.writable && existsSync(disabled))
                for (const dir of findSkillDirs(disabled, 1))
                    add(root, dir, false);
        }
        return entries;
    }
    assertWritable(path) {
        const full = resolve(path);
        const root = this.roots().find((r) => r.writable && (full.startsWith(`${resolve(r.path)}${sep}`) || full.startsWith(`${resolve(this.disabledDir(r.origin))}${sep}`)));
        if (!root)
            throw new Error("this skill is read-only here; fork it to Custom to edit");
        return root;
    }
    read(path) {
        const full = resolve(path, "SKILL.md");
        if (!this.list().some((s) => resolve(s.path, "SKILL.md") === full))
            throw new Error("unknown skill");
        return readFileSync(full, "utf8");
    }
    save(path, content) {
        this.assertWritable(path);
        const fm = parseFrontmatter(content);
        if (!fm.name || !fm.description)
            throw new Error("SKILL.md needs front matter with name and description");
        writeFileSync(join(path, "SKILL.md"), content);
    }
    create(name, description, origin = "custom") {
        if (!NAME_PATTERN.test(name))
            throw new Error("name: lowercase letters, digits, - or _");
        const root = this.roots().find((r) => r.origin === origin && r.writable);
        if (!root)
            throw new Error("not a writable location");
        const dir = join(root.path, name);
        if (existsSync(dir))
            throw new Error(`${name} already exists in ${root.label}`);
        mkdirSync(dir, { recursive: true });
        const safeDescription = description.replace(/"/g, "'").replace(/\s+/g, " ").trim() || `Describe when ${name} should be used.`;
        writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: "${safeDescription}"\n---\n\n# ${name}\n\nWrite the instructions here.\n`);
        return dir;
    }
    fork(path) {
        if (!this.list().some((s) => s.path === path))
            throw new Error("unknown skill");
        const custom = this.roots().find((r) => r.origin === "custom");
        if (!custom)
            throw new Error("no custom skill root");
        const target = join(custom.path, basename(path));
        if (existsSync(target))
            throw new Error(`${basename(path)} already exists in Custom`);
        mkdirSync(custom.path, { recursive: true });
        cpSync(path, target, { recursive: true, dereference: true });
        return target;
    }
    remove(path) {
        this.assertWritable(path);
        const trash = join(this.dataDir, "trash");
        mkdirSync(trash, { recursive: true });
        const trashId = `${Date.now()}__${basename(path)}`;
        writeJsonAtomic(join(trash, `${trashId}.json`), { from: path });
        renameSync(path, join(trash, trashId));
        return { trashId };
    }
    restore(trashId) {
        const trash = join(this.dataDir, "trash");
        const meta = readJson(join(trash, `${basename(trashId)}.json`), {});
        if (!meta.from)
            throw new Error("nothing to restore");
        if (existsSync(meta.from))
            throw new Error("a skill already exists at the original location");
        mkdirSync(dirname(meta.from), { recursive: true });
        renameSync(join(trash, basename(trashId)), meta.from);
        rmSync(join(trash, `${basename(trashId)}.json`), { force: true });
        return meta.from;
    }
    setEnabled(path, enabled) {
        const root = this.assertWritable(path);
        const target = enabled ? join(root.path, basename(path)) : join(this.disabledDir(root.origin), basename(path));
        if (resolve(target) === resolve(path))
            return path;
        if (existsSync(target))
            throw new Error(`${basename(path)} already exists at ${target}`);
        mkdirSync(dirname(target), { recursive: true });
        renameSync(path, target);
        return target;
    }
}
