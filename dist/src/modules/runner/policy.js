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
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { extensionPackageRoot } from "../../shared/paths.js";
export function runnerPolicy() {
    const file = join(extensionPackageRoot(), "skills", "orchestrations", "scripts", "runner-policy.mjs");
    return import(__rewriteRelativeImportExtension(pathToFileURL(file).href));
}
export async function describeRunnerPolicy() {
    const { runnerScope, runnerInstructions } = await runnerPolicy();
    return `runner: ${runnerScope.split(",").join(" -> ")}\n${runnerInstructions}`;
}
