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
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { engineRootsFor, extensionPackageRoot, omoPackageInstall, runningStandaloneOmo } from "./paths.js";
let loading;
/** The engine package's own entry: its export map, then `main`. Engines before 2026.11.30 shipped only dist/index.js. */
export function engineEntry(engineRoot) {
    const legacy = join(engineRoot, "dist", "index.js");
    let manifest;
    try {
        manifest = JSON.parse(readFileSync(join(engineRoot, "package.json"), "utf8"));
    }
    catch {
        return legacy;
    }
    if (typeof manifest !== "object" || manifest === null)
        return legacy;
    const { exports, main } = manifest;
    const root = typeof exports === "object" && exports !== null && "." in exports ? exports["."] : exports;
    const conditional = typeof root === "object" && root !== null ? root : undefined;
    const entry = [typeof root === "string" ? root : undefined, conditional?.import, conditional?.default, main].find((value) => typeof value === "string");
    return entry ? join(engineRoot, entry) : legacy;
}
export function engineEntryCandidates(root = omoPackageInstall()) {
    return [
        ...(root ? engineRootsFor(root).map(engineEntry) : []),
        engineEntry(join(extensionPackageRoot(), ".host", "senpi")),
    ];
}
/** The running engine's public entry: a standalone OmO serves it to extensions by name, other installs from their files. */
export function loadEngine() {
    loading ??= (async () => {
        if (runningStandaloneOmo())
            return import("@code-yeongyu/senpi");
        const entry = engineEntryCandidates().find((path) => existsSync(path));
        if (!entry)
            throw new Error("could not find the OmO engine (@code-yeongyu/senpi) next to the omo command");
        return (await import(__rewriteRelativeImportExtension(pathToFileURL(entry).href)));
    })();
    loading.catch(() => (loading = undefined));
    return loading;
}
