var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx, extraExtensions, ignoreCase) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        if (extraExtensions) {
            for (var extension in extraExtensions) {
                var suffix = path.slice(-extension.length);
                if (suffix === extension || ignoreCase && suffix.toLowerCase() === extension.toLowerCase()) {
                    var output = extraExtensions[extension];
                    return output === extension ? path : path.slice(0, -extension.length) + output;
                }
            }
        }
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { commandOnPath, extensionPackageRoot } from "./paths.js";
import { isRecord } from "./data.js";
export function patchTargets(input, cwd) {
    if (!isRecord(input))
        return [];
    const patch = [input.input, input.patch].find((value) => typeof value === "string") ?? "";
    return patch.split(/^\*\*\* (?:Add|Update) File: /m).slice(1).flatMap(part => {
        const [path = "", ...body] = part.split("\n");
        const move = /^\*\*\* Move to: (.+)/.exec(body[0] ?? "")?.[1];
        return (move ? [path, move] : [path]).map(name => ({ path: resolve(cwd, name.trim()), body }));
    });
}
export const harnessScript = () => join(extensionPackageRoot(), "skills/max-build/scripts/harness.mjs");
/**
 * A shell command that checks the current folder with `node`, or with OmO's own runtime on a computer without it. It
 * starts beside the script: `node` can be a link to Bun, which would load the project's bunfig.toml.
 */
export function harnessCommand(command) {
    const script = harnessScript();
    const runtime = commandOnPath("node") ? "node" : `BUN_BE_BUN=1 "${process.execPath}"`;
    return `(cd "${dirname(script)}" && ${runtime} "${script}" ${command} --project "$OLDPWD")`;
}
export async function loadHarnessCore() {
    const load = (file) => import(__rewriteRelativeImportExtension(pathToFileURL(join(extensionPackageRoot(), "skills/max-build/scripts", file)).href));
    return { ...(await load("harness-core.mjs")), ...(await load("harness-repo.mjs")) };
}
