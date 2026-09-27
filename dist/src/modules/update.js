import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
/** Only npm's Unix global layout, <prefix>/lib/node_modules/omo-extension, is updated with npm; pnpm/bun globals, Windows and checkouts are not. */
export function globalNpmPrefix(root) {
    const parents = [basename(root), basename(dirname(root)), basename(dirname(dirname(root)))];
    if (parents.join("/") !== "omo-extension/node_modules/lib" || existsSync(join(root, ".git")))
        return undefined;
    return resolve(root, "..", "..", "..");
}
export async function updateExtension(deps) {
    const prefix = globalNpmPrefix(deps.root);
    if (prefix === undefined) {
        deps.notify(`omo-extension at ${deps.root} is not an npm global install; update it with the tool that installed it, then /ext reload. Reloading now`, "info");
    }
    else {
        const before = deps.version(deps.root);
        const result = await deps.npmUpdate(prefix);
        if (result.code !== 0) {
            deps.notify(`npm update -g omo-extension exited with ${result.code}; nothing was reloaded.\n${result.output.trim().slice(-400)}`, "error");
            return;
        }
        const after = deps.version(deps.root);
        deps.notify(after === before ? `omo-extension ${before} is already current; reloading` : `omo-extension ${before} -> ${after}; reloading`, "info");
    }
    await deps.reload();
}
export function packageVersion(root) {
    return JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
}
const run = promisify(execFile);
/** OmO may run from a shell without the user's npm on PATH; the npm beside the running node is the safe first choice. */
export function npmCommand(execPath = process.execPath) {
    const beside = join(dirname(execPath), "npm");
    return existsSync(beside) ? beside : "npm";
}
export async function npmUpdateGlobal(prefix) {
    try {
        const { stdout, stderr } = await run(npmCommand(), ["update", "--global", "--prefix", prefix, "--no-audit", "--no-fund", "omo-extension"], { timeout: 180_000 });
        return { code: 0, output: stdout + stderr };
    }
    catch (error) {
        const failure = error;
        if (failure.code === "ENOENT")
            return { code: 1, output: `npm was not found (looked beside ${process.execPath} and on PATH); open a terminal and run: npm update -g omo-extension` };
        return { code: typeof failure.code === "number" ? failure.code : 1, output: `${failure.stdout ?? ""}${failure.stderr ?? failure.message}` };
    }
}
