var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { engineRootsFor, extensionPackageRoot, omoAiRoot } from "./paths.js";
let loading;
export function engineEntryCandidates(root = omoAiRoot()) {
    return [
        ...(root ? engineRootsFor(root).map((engine) => join(engine, "dist", "index.js")) : []),
        join(extensionPackageRoot(), ".host", "senpi", "dist", "index.js"),
    ];
}
/** The installed OmO engine's public entry, imported at runtime; the extension itself only carries its types. */
export function loadEngine() {
    loading ??= (async () => {
        const entry = engineEntryCandidates().find((path) => existsSync(path));
        if (!entry)
            throw new Error("could not find the OmO engine (@code-yeongyu/senpi) next to the omo command");
        return (await import(__rewriteRelativeImportExtension(pathToFileURL(entry).href)));
    })();
    loading.catch(() => (loading = undefined));
    return loading;
}
