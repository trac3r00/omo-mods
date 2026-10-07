import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { promisify } from "node:util";
const run = promisify(execFile);
const MAX_BUFFER = 64 * 1024 * 1024;
function stamp(now) {
    const p = (n) => String(n).padStart(2, "0");
    return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`;
}
export async function exportSkills(skills, names) {
    const list = skills.list();
    const picked = [...new Set(names)].map((name) => {
        const entry = list.find((s) => s.name === name && s.writable && s.enabled) ?? list.find((s) => s.name === name);
        if (!entry)
            throw new Error(`unknown skill "${name}"`);
        return entry;
    });
    if (picked.length === 0)
        throw new Error("no skills to export");
    const tmp = mkdtempSync(join(tmpdir(), "omo-mods-export-"));
    try {
        for (const entry of picked) {
            cpSync(entry.path, join(tmp, "skills", entry.name), {
                recursive: true,
                dereference: true,
                filter: (src) => !src.split(sep).some((part) => part === ".git" || part === "node_modules"),
            });
        }
        const out = join(tmp, "out.tar.gz");
        await run("tar", ["-czf", out, "-C", tmp, "skills"], { maxBuffer: MAX_BUFFER });
        return { filename: `omo-mods-skills-${stamp(new Date())}.tar.gz`, data: readFileSync(out), names: picked.map((s) => s.name) };
    }
    finally {
        rmSync(tmp, { recursive: true, force: true });
    }
}
export async function extractSkillArchive(data) {
    const tmp = mkdtempSync(join(tmpdir(), "omo-mods-import-"));
    const cleanup = () => rmSync(tmp, { recursive: true, force: true });
    try {
        const archive = join(tmp, "archive.tar.gz");
        writeFileSync(archive, data);
        const listing = await run("tar", ["tzf", archive], { maxBuffer: MAX_BUFFER });
        for (const entry of listing.stdout.split("\n").filter(Boolean)) {
            if (entry.startsWith("/") || /^[A-Za-z]:/.test(entry) || entry.split(/[\\/]/).includes(".."))
                throw new Error(`refusing unsafe archive entry "${entry}"`);
        }
        const verbose = await run("tar", ["tvzf", archive], { maxBuffer: MAX_BUFFER });
        if (verbose.stdout.split("\n").some((line) => line.startsWith("l") || line.startsWith("h")))
            throw new Error("refusing archive containing links");
        const dir = join(tmp, "extracted");
        mkdirSync(dir);
        await run("tar", ["xzf", archive, "-C", dir], { maxBuffer: MAX_BUFFER });
        return { dir, cleanup };
    }
    catch (error) {
        cleanup();
        throw error;
    }
}
