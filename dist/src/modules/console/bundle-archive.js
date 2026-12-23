import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
const run = promisify(execFile);
const MAX_BUFFER = 64 * 1024 * 1024;
export const BUNDLE_ROOT = "omo-mods-setup";
export function walkBundle(dir, base = dir) {
    return readdirSync(dir, { withFileTypes: true })
        .flatMap((entry) => (entry.isDirectory() ? walkBundle(join(dir, entry.name), base) : [relative(base, join(dir, entry.name)).split("\\").join("/")]))
        .sort();
}
export async function createBundleArchive(tmp, filename) {
    await run("tar", ["czf", `./${filename}`, BUNDLE_ROOT], { cwd: tmp, env: { ...process.env, COPYFILE_DISABLE: "1" } });
    return readFileSync(join(tmp, filename));
}
export async function openBundle(data) {
    if (typeof data === "string" && statSync(data).isDirectory()) {
        return { root: existsSync(join(data, "manifest.json")) ? data : join(data, BUNDLE_ROOT), cleanup: () => undefined };
    }
    const tmp = mkdtempSync(join(tmpdir(), "omo-mods-import-"));
    const cleanup = () => rmSync(tmp, { recursive: true, force: true });
    try {
        let file;
        if (typeof data === "string")
            file = data;
        else {
            file = join(tmp, "bundle.tar.gz");
            writeFileSync(file, data);
        }
        // GNU tar, first on Git Bash's PATH, reads the colon in C:\bundle.tar.gz as a remote host. slop-ok: external tar behavior
        const archive = `./${basename(file)}`;
        const options = { cwd: dirname(resolve(file)), maxBuffer: MAX_BUFFER };
        const names = (await run("tar", ["tzf", archive], options)).stdout.split(/\r?\n/).filter(Boolean);
        for (const name of names) {
            if (name.startsWith("/") || name.split(/[\\/]/).includes(".."))
                throw new Error(`Refusing unsafe archive entry: ${name}`);
        }
        const detailed = (await run("tar", ["tzvf", archive], options)).stdout.split("\n").filter(Boolean);
        if (detailed.some((line) => line.startsWith("l") || line.startsWith("h")))
            throw new Error("Refusing archive with links");
        const dest = join(tmp, "extracted");
        mkdirSync(dest);
        await run("tar", ["xzf", archive, "-C", dest], options);
        return { root: existsSync(join(dest, "manifest.json")) ? dest : join(dest, BUNDLE_ROOT), cleanup };
    }
    catch (error) {
        cleanup();
        throw error;
    }
}
