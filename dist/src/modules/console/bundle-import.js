import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { openBundle } from "./bundle-archive.js";
import { importManagedProviders } from "./bundle-managed-provider-import.js";
import { copySkill, skillNames } from "./bundle-skills.js";
import { isRecord, MODELS_KEYS, MCP_KEYS, omoConfigPath, packageSource, readJson, registry, stamp } from "./bundle-format.js";
import { blankRedacted, REDACTED } from "./bundle-redaction.js";
/** Applies a bundle made by exportSetup without overwriting existing skills, providers or credentials. */
export async function importSetup(data, o) {
    const { root, cleanup } = await openBundle(data);
    try {
        const manifest = readJson(join(root, "manifest.json"));
        if (!isRecord(manifest) || manifest.format !== 1)
            throw new Error("Unsupported setup bundle: manifest.json is missing or its format is not 1");
        const actions = [];
        const dryRun = o.dryRun === true;
        const backupRoot = join(o.home, ".omo", "backups", `omo-mods-setup-${stamp(o.now ?? new Date(), true)}`);
        let backedUp = false;
        const backup = (target, rel) => {
            if (dryRun || !existsSync(target))
                return;
            const dest = join(backupRoot, rel);
            mkdirSync(dirname(dest), { recursive: true });
            cpSync(target, dest);
            backedUp = true;
        };
        const write = (target, text, mode) => {
            if (dryRun)
                return;
            mkdirSync(dirname(target), { recursive: true });
            writeFileSync(target, text);
            if (mode !== undefined)
                chmodSync(target, mode);
        };
        const omoBundle = join(root, "omo", "omo.jsonc");
        if (existsSync(omoBundle)) {
            const text = readFileSync(omoBundle, "utf8");
            const local = omoConfigPath(o.home);
            const target = local ?? join(o.home, ".omo", "omo.jsonc");
            const redacted = text.includes(REDACTED);
            if (!local) {
                write(target, text);
                actions.push("omo.jsonc: written");
                if (redacted)
                    actions.push("omo.jsonc: fill in redacted values");
            }
            else if (readFileSync(local, "utf8") === text) {
                actions.push("omo.jsonc: already identical, skipped");
            }
            else if (redacted) {
                actions.push("omo.jsonc: kept yours (it differs from the bundle)");
                actions.push("omo.jsonc: fill in redacted values");
            }
            else {
                backup(local, `omo/${basename(local)}`);
                write(local, text);
                actions.push("omo.jsonc: replaced (previous copy backed up)");
            }
        }
        const settingsBundle = readJson(join(root, "agent", "settings.json"));
        if (isRecord(settingsBundle)) {
            const target = join(o.agentDir, "settings.json");
            const local = existsSync(target) ? readJson(target) : {};
            if (!isRecord(local)) {
                actions.push("settings.json: kept yours (unreadable)");
            }
            else {
                const merged = { ...local, ...settingsBundle };
                if (Array.isArray(settingsBundle.packages) || Array.isArray(local.packages)) {
                    const base = Array.isArray(local.packages) ? local.packages : [];
                    const have = new Set(base.map(packageSource));
                    const added = (Array.isArray(settingsBundle.packages) ? settingsBundle.packages : []).filter((entry) => !have.has(packageSource(entry)));
                    merged.packages = [...base, ...added];
                }
                if (JSON.stringify(merged) === JSON.stringify(local)) {
                    actions.push("settings.json: already up to date");
                }
                else {
                    backup(target, "agent/settings.json");
                    write(target, `${JSON.stringify(merged, null, 2)}\n`);
                    actions.push(`settings.json: merged ${Object.keys(settingsBundle).join(", ")}`);
                }
            }
        }
        const policyBundle = join(root, "agent", "omo-mods", "anthropic", "providers.json");
        const incomingPolicyDocument = existsSync(policyBundle) ? readJson(policyBundle) : undefined;
        const managedIds = isRecord(incomingPolicyDocument) && isRecord(incomingPolicyDocument.providers)
            ? new Set(Object.keys(incomingPolicyDocument.providers))
            : new Set();
        for (const [file, keys] of [["models.json", MODELS_KEYS], ["mcp.json", MCP_KEYS]]) {
            const incoming = registry(readJson(join(root, "agent", file)), [...keys]);
            if (!incoming)
                continue;
            const target = join(o.agentDir, file);
            const local = existsSync(target) ? readJson(target) : {};
            if (!isRecord(local)) {
                actions.push(`${file}: kept yours (unreadable)`);
                continue;
            }
            const mine = registry(local, [...keys]);
            const key = mine?.key ?? incoming.key;
            const entries = { ...(mine?.entries ?? {}) };
            const added = [];
            for (const [id, entry] of Object.entries(incoming.entries)) {
                if (file === "models.json" && managedIds.has(id))
                    continue;
                if (id in entries)
                    continue;
                const needsKey = JSON.stringify(entry).includes(REDACTED);
                entries[id] = blankRedacted(entry);
                added.push(id);
                actions.push(needsKey ? `needs key: ${id}` : `${file}: added ${id}`);
            }
            if (!added.length)
                continue;
            backup(target, `agent/${file}`);
            write(target, `${JSON.stringify({ ...local, [key]: entries }, null, 2)}\n`);
        }
        importManagedProviders({ root, agentDir: o.agentDir, policyBundle, incomingPolicyDocument, actions, backup, write });
        for (const [group, dir] of [["custom", join(o.home, ".agents", "skills")], ["user", join(o.agentDir, "skills")]]) {
            const bundleDir = join(root, "skills", group);
            if (!existsSync(bundleDir))
                continue;
            for (const name of skillNames(bundleDir)) {
                const target = join(dir, name);
                let exists = true;
                try {
                    lstatSync(target);
                }
                catch {
                    exists = false;
                }
                if (exists) {
                    actions.push(`skill ${name}: kept yours`);
                    continue;
                }
                if (!dryRun) {
                    mkdirSync(dir, { recursive: true });
                    copySkill(join(bundleDir, name), target);
                }
                actions.push(`skill ${name}: added (${group})`);
            }
        }
        const authBundle = join(root, "credentials", "auth.json");
        if (existsSync(authBundle)) {
            if (!o.withCredentials) {
                actions.push("auth.json: credentials in the bundle were skipped (use --with-credentials to import them)");
            }
            else {
                const incoming = readJson(authBundle);
                const target = join(o.agentDir, "auth.json");
                const local = existsSync(target) ? readJson(target) : {};
                if (!isRecord(incoming) || !isRecord(local)) {
                    actions.push("auth.json: kept yours (unreadable)");
                }
                else {
                    const added = Object.keys(incoming).filter((id) => !(id in local));
                    if (!added.length) {
                        actions.push("auth.json: nothing new to add");
                    }
                    else {
                        backup(target, "agent/auth.json");
                        write(target, `${JSON.stringify({ ...local, ...Object.fromEntries(added.map((id) => [id, incoming[id]])) }, null, 2)}\n`, 0o600);
                        for (const id of added)
                            actions.push(`auth.json: added ${id}`);
                    }
                }
            }
        }
        if (backedUp)
            actions.push(`backups saved in ${backupRoot}`);
        return { actions, applied: !dryRun };
    }
    finally {
        cleanup();
    }
}
