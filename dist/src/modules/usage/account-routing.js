var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { locateRepairEngine } from "../repair/engine.js";
import { resolveAgentDir } from "../../shared/paths.js";
import { ROUTED_PROVIDERS } from "./pool.js";
import { UsageStore } from "./store.js";
import { isRecord } from "./util.js";
function authDocument(content) {
    try {
        const value = JSON.parse(content);
        if (isRecord(value))
            return value;
    }
    catch {
        // JSON parse errors can quote credential material; never forward them to the CLI.
    }
    throw new Error("Cannot read auth.json");
}
function accountNames(credential) {
    const names = Array.isArray(credential.accounts)
        ? credential.accounts.flatMap((account) => isRecord(account) && typeof account.name === "string" ? [account.name] : []) : [];
    // The native pool exposes a flat, pre-pool OAuth credential as its default slot, without migrating it.
    return names.length ? names : credential.type === "oauth" && typeof credential.access === "string" && typeof credential.refresh === "string" ? ["default"] : [];
}
/** Standalone counterpart of the in-session pin/auto actions, using the engine's auth.json lock. */
export async function accountRoutingCommand(args) {
    try {
        const [action, provider, name, ...extra] = args;
        if (action === "pins" ? args.length !== 2 || provider !== "--json"
            : !provider || !ROUTED_PROVIDERS.some((known) => known === provider)
                || (action === "pin" ? !name || extra.length > 0 : action !== "auto" || name !== undefined)) {
            throw new Error("usage: omo-mods usage pin <subscription-provider> <name> | auto <subscription-provider> | pins --json");
        }
        const agentDir = resolveAgentDir();
        const authPath = join(agentDir, "auth.json");
        const store = new UsageStore(agentDir);
        if (action === "pins") {
            // Polling must never construct AuthStorage: its load-time migrations can write credentials.
            const document = authDocument(existsSync(authPath) ? readFileSync(authPath, "utf8") : "{}");
            const routing = store.routing();
            const pins = {};
            for (const id of ROUTED_PROVIDERS) {
                const value = document[id];
                const credential = isRecord(value) ? value : {};
                const pinned = typeof credential.pinned === "string" ? credential.pinned : undefined;
                const manual = routing.manualOverride[id]?.name;
                pins[id] = {
                    ...(pinned === undefined ? {} : { pinned }),
                    ...(manual === undefined ? {} : { manual }),
                    accounts: accountNames(credential),
                };
            }
            process.stdout.write(`${JSON.stringify(pins)}\n`);
            return 0;
        }
        if (!provider)
            throw new Error("provider required");
        const { FileAuthStorageBackend } = await import(__rewriteRelativeImportExtension(pathToFileURL(join(locateRepairEngine(), "dist/core/auth-storage.js")).href));
        const auth = new FileAuthStorageBackend(authPath);
        await auth.withLockAsync(async (content) => {
            const document = authDocument(content || "{}");
            const current = document[provider];
            if (!isRecord(current)) {
                if (action === "pin")
                    throw new Error(`no stored credential for ${provider}`);
                return { result: undefined };
            }
            // Validate inside the same modify lock as the write, not against a stale listing.
            if (action === "pin" && (!name || !accountNames(current).includes(name)))
                throw new Error(`unknown stored account ${name}`);
            const { pinned: _pin, autoPin: _automatic, ...rest } = current;
            document[provider] = action === "pin" ? { ...rest, pinned: name } : rest;
            return { result: undefined, next: JSON.stringify(document, null, 2) };
        });
        const routing = store.routing();
        if (action === "pin" && name)
            routing.manualOverride[provider] = { name, since: Date.now() };
        else
            delete routing.manualOverride[provider];
        delete routing.pins[provider];
        store.saveRouting(routing);
        process.stdout.write(`${action === "pin" ? `Pinned ${provider} to ${name}` : `Automatic routing for ${provider}`}\n`);
        return 0;
    }
    catch (error) {
        process.stderr.write(`usage: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}
