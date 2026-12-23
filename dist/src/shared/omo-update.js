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
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { engineEntryCandidates } from "./engine.js";
import { standaloneInstall } from "./standalone.js";
function isRelease(value) {
    return typeof value === "object" && value !== null && "version" in value && typeof value.version === "string";
}
function parseStable(version) {
    const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}
/** Numeric ordering for stable releases only; a prerelease pair is never advertised by the registry fallback. */
export function compareReleaseVersions(left, right) {
    const a = parseStable(left);
    const b = parseStable(right);
    if (!a || !b)
        return undefined;
    for (let index = 0; index < 3; index++)
        if (a[index] !== b[index])
            return (a[index] ?? 0) - (b[index] ?? 0);
    return 0;
}
async function hostRelease(currentVersion) {
    const entry = engineEntryCandidates().map((candidate) => join(dirname(candidate), "utils", "version-check.js")).find(existsSync);
    if (!entry)
        return undefined;
    const checker = await import(__rewriteRelativeImportExtension(pathToFileURL(entry).href));
    const release = await checker.checkForNewPiVersion(currentVersion);
    return isRelease(release) ? release : undefined;
}
/** The newest release in what `omo update --dry-run` prints: "omo X is the newest ..." or "omo X is available ...". */
export function newestInDryRun(text) {
    return /^omo (\S+) is (?:the newest|available)\b/m.exec(text)?.[1];
}
/** A standalone OmO updates from its own release channel, which npm's omo-ai can trail; undefined when `omo` is a package. */
export async function checkStandaloneUpdate(currentVersion, dryRun) {
    const install = dryRun ? undefined : standaloneInstall();
    const ask = dryRun ?? (install && (async () => (await promisify(execFile)(install.command, ["update", "--dry-run"], { timeout: 30_000 })).stdout));
    if (!ask)
        return undefined;
    const newest = await ask().then(newestInDryRun, () => undefined);
    if (!newest)
        return { source: "none" };
    return { source: "standalone", ...((compareReleaseVersions(newest, currentVersion) ?? 0) > 0 ? { available: newest } : {}) };
}
async function registryRelease(currentVersion, fetchImpl, timeoutMs) {
    if (currentVersion.includes("-"))
        return undefined;
    const response = await fetchImpl("https://registry.npmjs.org/omo-ai", {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok)
        return undefined;
    const body = await response.json();
    if (typeof body !== "object" || body === null || !("dist-tags" in body))
        return undefined;
    const tags = body["dist-tags"];
    if (typeof tags !== "object" || tags === null)
        return undefined;
    const latest = tags.latest;
    if (typeof latest !== "string")
        return undefined;
    const comparison = compareReleaseVersions(latest, currentVersion);
    return comparison !== undefined && comparison > 0 ? latest : undefined;
}
/**
 * A host release is used only when it names `omo-ai`; a host checker that imported another engine
 * module graph has no brand and checks the wrong package. Stable builds therefore fall back to the
 * npm `latest` tag, while a prerelease build never gets a stable registry answer.
 */
export async function checkOmoUpdate(currentVersion, options = {}) {
    try {
        const host = options.hostCheck ? await options.hostCheck(currentVersion) : await hostRelease(currentVersion);
        if (isRelease(host) && host.packageName === "omo-ai")
            return { available: host.version, source: "host" };
    }
    catch {
        // fall through to the registry
    }
    if (currentVersion.includes("-"))
        return { source: "none" };
    try {
        const available = await registryRelease(currentVersion, options.fetchImpl ?? fetch, options.timeoutMs ?? 10_000);
        return available ? { available, source: "registry" } : { source: "registry" };
    }
    catch {
        return { source: "none" };
    }
}
