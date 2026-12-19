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
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { engineEntryCandidates } from "../../shared/engine.js";
import { isRecord } from "../../shared/data.js";
/** Refresh under the native auth lock: refresh grants are single-use across sessions. */
export async function refreshClaudeToken(store, slotName) {
    const updated = await store.modify("anthropic-subscription", async (current) => {
        if (!isRecord(current) || !Array.isArray(current.accounts))
            return undefined;
        const account = current.accounts.find((candidate) => isRecord(candidate) && candidate.name === slotName);
        if (!isRecord(account))
            return undefined;
        // A sibling may have refreshed the account while we were acquiring the lock.
        if (typeof account.expires === "number" && account.expires >= Date.now() + 60_000)
            return undefined;
        if (typeof account.refresh !== "string" || !account.refresh)
            throw new Error("no refresh token for this Claude account");
        const entry = engineEntryCandidates().find((candidate) => existsSync(candidate));
        if (!entry)
            throw new Error("could not find the OmO engine");
        const require = createRequire(entry);
        const root = (require.resolve.paths("@earendil-works/pi-ai") ?? [])
            .map((base) => join(base, "@earendil-works", "pi-ai"))
            .find((candidate) => existsSync(join(candidate, "dist", "oauth.js")));
        if (!root)
            throw new Error("could not find native Claude OAuth");
        const module = await import(__rewriteRelativeImportExtension(pathToFileURL(join(root, "dist", "oauth.js")).href));
        const oauth = await module.loadAnthropicOAuth();
        const refreshed = await oauth.refresh({ type: "oauth", access: "", refresh: account.refresh, expires: 0 }, AbortSignal.timeout(8_000));
        return {
            ...current,
            accounts: current.accounts.map((candidate) => isRecord(candidate) && candidate.name === slotName
                ? { ...candidate, access: refreshed.access, refresh: refreshed.refresh, expires: refreshed.expires }
                : candidate),
        };
    });
    if (!isRecord(updated) || !Array.isArray(updated.accounts))
        return undefined;
    const account = updated.accounts.find((candidate) => isRecord(candidate) && candidate.name === slotName);
    return isRecord(account) && typeof account.access === "string" ? account.access : undefined;
}
