import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { extensionPackageRoot } from "../../shared/paths.js";
import { findSkillDirs, NAME_PATTERN, parseFrontmatter } from "./skill-discovery.js";
const run = promisify(execFile);
const BUNDLED_SOURCE = "omo-extension (bundled)";
/** SHA-256 of each stub earlier releases shipped to hide a native skill; only exact copies are retired. */
const RETIRED_BUNDLED_STUBS = {
    "coding-agent-sessions": new Set(["48915840ecf8a86dd59e4d1883da999652a89b2cf43ccf7c530318a87a7bde5b"]),
};
async function fetchSource(source, cwd) {
    const trimmed = source.trim();
    const local = trimmed.startsWith("~") ? join(homedir(), trimmed.slice(1)) : trimmed;
    if (local.startsWith("/") || local.startsWith(".")) {
        const full = resolve(cwd, local);
        if (!existsSync(full))
            throw new Error(`no such path: ${full}`);
        return { dir: full, cleanup: () => undefined };
    }
    const tmp = mkdtempSync(join(tmpdir(), "omo-ext-skill-"));
    const cleanup = () => rmSync(tmp, { recursive: true, force: true });
    try {
        if (/^https?:\/\/.+\/SKILL\.md$/i.test(trimmed) || /^https?:\/\/raw\./i.test(trimmed)) {
            const response = await fetch(trimmed, { signal: AbortSignal.timeout(15_000) });
            if (!response.ok)
                throw new Error(`download failed: HTTP ${response.status}`);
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
    }
    catch (error) {
        cleanup();
        throw error;
    }
}
export async function inspectSkillSource(manager, source, cwd) {
    const fetched = await fetchSource(source, cwd);
    try {
        const base = fetched.subpath ? join(fetched.dir, fetched.subpath) : fetched.dir;
        const existing = new Set(manager.list().map((s) => s.name));
        return findSkillDirs(base, 4).map((dir) => {
            const fm = parseFrontmatter(readFileSync(join(dir, "SKILL.md"), "utf8"));
            const name = fm.name || basename(dir);
            return { name, description: fm.description ?? "", relPath: relative(fetched.dir, dir), hasScripts: existsSync(join(dir, "scripts")), exists: existing.has(name) };
        });
    }
    finally {
        fetched.cleanup();
    }
}
export async function importSkills(manager, source, cwd, options = {}) {
    const root = manager.roots().find((r) => r.origin === (options.origin ?? "custom") && r.writable);
    if (!root)
        throw new Error("not a writable location");
    const fetched = await fetchSource(source, cwd);
    try {
        const base = fetched.subpath ? join(fetched.dir, fetched.subpath) : fetched.dir;
        const dirs = findSkillDirs(base, 4);
        if (dirs.length === 0)
            throw new Error("no SKILL.md found at that source");
        const selected = dirs
            .map((dir) => ({ dir, name: parseFrontmatter(readFileSync(join(dir, "SKILL.md"), "utf8")).name || basename(dir) }))
            .filter(({ name }) => !options.names || options.names.includes(name));
        for (const { name } of selected) {
            if (!NAME_PATTERN.test(name))
                throw new Error(`refusing unsafe skill name "${name}"`);
            if (existsSync(join(root.path, name)) && !options.overwrite)
                throw new Error(`${name} already exists in ${root.label}; choose overwrite to replace it`);
        }
        const imported = [];
        const imports = manager.provenance();
        for (const { dir, name } of selected) {
            const target = join(root.path, name);
            if (existsSync(target))
                manager.remove(target);
            mkdirSync(root.path, { recursive: true });
            cpSync(dir, target, { recursive: true, dereference: true, filter: (src) => !src.split(sep).includes(".git") });
            imports[target] = { source, importedAt: Date.now() };
            imported.push(name);
        }
        manager.recordProvenance(imports);
        return imported;
    }
    finally {
        fetched.cleanup();
    }
}
/** A dangling symlink is the user's entry too: existsSync follows it and says "free", then the copy dies with EEXIST. */
function occupied(path) {
    try {
        lstatSync(path);
        return true;
    }
    catch {
        return false;
    }
}
/**
 * Moves only an untouched copy of a stub this extension shipped to the restorable trash. Identity is exact: the
 * directory holds nothing but a SKILL.md whose bytes match a shipped stub, and any provenance record is ours.
 * Some installs lack a provenance record, so its absence is allowed; a user's edit, extra file, symlink, or
 * foreign source keeps the copy. Assumption: an unedited, provenance-less, byte-identical regular copy is the
 * old install, because exact content cannot prove who put it there.
 */
function retireBundledStubs(manager, customPath) {
    const imports = manager.provenance();
    let forgotProvenance = false;
    for (const [name, shippedHashes] of Object.entries(RETIRED_BUNDLED_STUBS)) {
        const target = join(customPath, name);
        const skillFile = join(target, "SKILL.md");
        if (!existsSync(skillFile) || lstatSync(target).isSymbolicLink() || !lstatSync(skillFile).isFile())
            continue;
        if (readdirSync(target).join("\n") !== "SKILL.md")
            continue;
        if (!shippedHashes.has(createHash("sha256").update(readFileSync(skillFile)).digest("hex")))
            continue;
        if (target in imports && imports[target]?.source !== BUNDLED_SOURCE)
            continue;
        manager.remove(target);
        if (target in imports) {
            delete imports[target];
            forgotProvenance = true;
        }
    }
    if (forgotProvenance)
        manager.recordProvenance(imports);
}
/** Bundled skills install once and never shadow a skill of the same name. */
export function installBundledSkills(manager) {
    const bundled = join(extensionPackageRoot(), "skills");
    const custom = manager.roots().find((r) => r.origin === "custom");
    if (!custom || !existsSync(bundled))
        return [];
    retireBundledStubs(manager, custom.path);
    const present = manager.list();
    const imports = manager.provenance();
    const installed = [];
    for (const dir of findSkillDirs(bundled, 1)) {
        const name = parseFrontmatter(readFileSync(join(dir, "SKILL.md"), "utf8")).name || basename(dir);
        const target = join(custom.path, name);
        if (!NAME_PATTERN.test(name) || occupied(target))
            continue;
        if (present.some((skill) => skill.enabled && skill.name === name))
            continue;
        mkdirSync(custom.path, { recursive: true });
        cpSync(dir, target, { recursive: true, dereference: true });
        imports[target] = { source: BUNDLED_SOURCE, importedAt: Date.now() };
        installed.push(name);
    }
    if (installed.length > 0)
        manager.recordProvenance(imports);
    return installed;
}
