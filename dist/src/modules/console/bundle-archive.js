import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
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
    const archive = join(tmp, filename);
    await run("tar", ["czf", archive, "-C", tmp, BUNDLE_ROOT], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
    return readFileSync(archive);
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
        const names = (await run("tar", ["tzf", file], { maxBuffer: MAX_BUFFER })).stdout.split("\n").filter(Boolean);
        for (const name of names) {
            if (name.startsWith("/") || name.split(/[\\/]/).includes(".."))
                throw new Error(`Refusing unsafe archive entry: ${name}`);
        }
        const detailed = (await run("tar", ["tzvf", file], { maxBuffer: MAX_BUFFER })).stdout.split("\n").filter(Boolean);
        if (detailed.some((line) => line.startsWith("l") || line.startsWith("h")))
            throw new Error("Refusing archive with links");
        const dest = join(tmp, "extracted");
        mkdirSync(dest);
        await run("tar", ["xzf", file, "-C", dest]);
        return { root: existsSync(join(dest, "manifest.json")) ? dest : join(dest, BUNDLE_ROOT), cleanup };
    }
    catch (error) {
        cleanup();
        throw error;
    }
}
