var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { engineEntryCandidates } from "../../shared/engine.js";
/** Reuse the host's branded release channel, offline settings and version comparison. */
export async function availableOmoUpdate(currentVersion) {
    const entry = engineEntryCandidates().map((entry) => join(dirname(entry), "utils", "version-check.js")).find(existsSync);
    if (!entry)
        return undefined;
    const checker = await import(__rewriteRelativeImportExtension(pathToFileURL(entry).href));
    const release = await checker.checkForNewPiVersion(currentVersion);
    return typeof release === "object" && release !== null && "packageName" in release && release.packageName === "omo-ai"
        && "version" in release && typeof release.version === "string" ? release.version : undefined;
}
