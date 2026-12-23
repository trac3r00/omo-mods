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
import { extensionPackageRoot } from "./paths.js";
export const harnessScript = () => join(extensionPackageRoot(), "skills/max-build/scripts/harness.mjs");
export async function loadHarnessCore() {
    const load = (file) => import(__rewriteRelativeImportExtension(pathToFileURL(join(extensionPackageRoot(), "skills/max-build/scripts", file)).href));
    return { ...(await load("harness-core.mjs")), ...(await load("harness-repo.mjs")) };
}
