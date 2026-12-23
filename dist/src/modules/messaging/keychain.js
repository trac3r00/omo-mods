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
import { runProcess } from "./process.js";
import { MessagingError, unreachable } from "./types.js";
export function parseToken(service, input) {
    const token = input.trim();
    switch (service) {
        case "slack":
            if (/^xox[pb]-[A-Za-z0-9-]+$/.test(token))
                return token;
            throw new MessagingError("token", "Slack login requires an xoxp user token or xoxb bot token on stdin.");
        case "discord":
            if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))
                return token;
            throw new MessagingError("token", "Discord login requires a bot token from the Developer Portal on stdin. User tokens are not supported.");
        default: return unreachable(service);
    }
}
/** The vault skill owns the store because an installed skill folder must work without this package. */
class FileTokens {
    dir;
    constructor(dir) {
        this.dir = dir;
    }
    async store(use) {
        try {
            const { secretStore } = await import(__rewriteRelativeImportExtension(pathToFileURL(join(extensionPackageRoot(), "skills/vaultwarden/scripts/secret-store.mjs")).href));
            return await use(secretStore({ service: "omo-mods.messaging", dir: this.dir }));
        }
        catch (error) {
            throw new MessagingError("token_store", error instanceof Error ? error.message : String(error));
        }
    }
    async get(service) {
        const token = await this.store((store) => store.get(service));
        return token === undefined ? undefined : parseToken(service, token);
    }
    async set(service, input) {
        const token = parseToken(service, input);
        return this.store((store) => store.set(service, token));
    }
    async remove(service) {
        await this.store((store) => store.remove(service));
    }
}
export function tokenStore(dataDir, platform = process.platform) {
    return platform === "darwin" ? new Keychain() : new FileTokens(join(dataDir, "messaging", "tokens"));
}
export class Keychain {
    run;
    constructor(run = runProcess) {
        this.run = run;
    }
    async get(service) {
        const result = await this.run({ command: "/usr/bin/security", args: ["find-generic-password", "-s", `omo-mods.messaging.${service}`, "-a", "omo-mods", "-w"] });
        if (result.code === 44)
            return undefined;
        if (result.code !== 0)
            throw new MessagingError("keychain", "Cannot read Keychain. Unlock it and allow security access; this is not a missing token.");
        return parseToken(service, result.stdout);
    }
    async set(service, input) {
        const token = parseToken(service, input);
        // security's interactive command mode accepts stdin, keeping the secret out of argv.
        // parseToken excludes quotes, whitespace and command separators.
        const result = await this.run({
            command: "/usr/bin/security", args: ["-i"],
            input: `add-generic-password -U -s omo-mods.messaging.${service} -a omo-mods -w "${token}"\n`,
        });
        // One command per invocation: security exits with that command's status.
        if (result.code !== 0) {
            throw new MessagingError("keychain", "Keychain login failed. Unlock your login keychain and try again.");
        }
        return "macOS Keychain";
    }
    async remove(service) {
        const result = await this.run({ command: "/usr/bin/security", args: ["delete-generic-password", "-s", `omo-mods.messaging.${service}`, "-a", "omo-mods"] });
        if (result.code !== 0 && result.code !== 44)
            throw new MessagingError("keychain", "Cannot remove the token from Keychain. Unlock it and try again.");
    }
}
