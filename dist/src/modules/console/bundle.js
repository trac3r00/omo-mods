import { execFile } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import { extensionPackageRoot } from "../../shared/paths.js";
const run = promisify(execFile);
const REDACTED = "<redacted>";
const ROOT = "omo-mods-setup";
const SECRET_KEY = /(api[-_]?key|token|secret|password|authorization|bearer|cookie|refresh|access)/i;
const OPAQUE_KEYS = new Set(["headers", "env"]);
const SETTINGS_KEYS = ["defaultProvider", "defaultModel", "defaultThinkingLevel", "enabledModels", "modelThinkingLevels", "modelServiceTiers", "retry", "skills", "theme", "packages"];
const REMOTE_SOURCE = /^(npm:|git:|https?:)/;
const MAX_BUFFER = 64 * 1024 * 1024;
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readJson(path) {
    try {
        return JSON.parse(readFileSync(path, "utf8"));
    }
    catch {
        return undefined;
    }
}
function pad(n, width = 2) {
    return String(n).padStart(width, "0");
}
function stamp(date, seconds) {
    const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
    return `${day}-${pad(date.getHours())}${pad(date.getMinutes())}${seconds ? pad(date.getSeconds()) : ""}`;
}
function redactText(text) {
    return text.replace(/("((?:[^"\\]|\\.)*)"\s*:\s*)"(?:[^"\\]|\\.)*"/g, (whole, head, key) => (SECRET_KEY.test(key) ? `${head}"${REDACTED}"` : whole));
}
function blankLeaves(value) {
    if (Array.isArray(value))
        return value.map(blankLeaves);
    if (isRecord(value))
        return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, blankLeaves(child)]));
    return REDACTED;
}
function deepRedact(value) {
    if (Array.isArray(value))
        return value.map(deepRedact);
    if (!isRecord(value))
        return value;
    const out = {};
    for (const [key, child] of Object.entries(value)) {
        if (OPAQUE_KEYS.has(key.toLowerCase()))
            out[key] = blankLeaves(child);
        else if (SECRET_KEY.test(key) && (typeof child === "string" || (typeof child === "object" && child !== null)))
            out[key] = blankLeaves(child);
        else
            out[key] = deepRedact(child);
    }
    return out;
}
function blankRedacted(value) {
    if (value === REDACTED)
        return "";
    if (Array.isArray(value))
        return value.map(blankRedacted);
    if (isRecord(value))
        return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, blankRedacted(child)]));
    return value;
}
function remoteOnly(packages) {
    if (!Array.isArray(packages))
        return [];
    return packages.filter((entry) => {
        const source = typeof entry === "string" ? entry : isRecord(entry) ? entry.source : undefined;
        return typeof source === "string" && REMOTE_SOURCE.test(source);
    });
}
function packageSource(entry) {
    const source = typeof entry === "string" ? entry : isRecord(entry) ? entry.source : undefined;
    return typeof source === "string" ? source : undefined;
}
function walk(dir, base = dir) {
    return readdirSync(dir, { withFileTypes: true })
        .flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name), base) : [relative(base, join(dir, entry.name)).split("\\").join("/")]))
        .sort();
}
function skillNames(root) {
    if (!existsSync(root))
        return [];
    return readdirSync(root)
        .filter((name) => {
        try {
            return statSync(join(root, name)).isDirectory() && existsSync(join(root, name, "SKILL.md"));
        }
        catch {
            return false;
        }
    })
        .sort();
}
function copySkill(from, to) {
    cpSync(from, to, { recursive: true, dereference: true, filter: (src) => basename(src) !== ".git" && basename(src) !== "node_modules" });
}
function omoConfigPath(home) {
    return [join(home, ".omo", "omo.jsonc"), join(home, ".omo", "omo.json")].find((path) => existsSync(path));
}
function accountNames(entry) {
    if (!isRecord(entry))
        return [];
    const accounts = entry.accounts;
    if (Array.isArray(accounts)) {
        return accounts.flatMap((account) => {
            const name = typeof account === "string" ? account : isRecord(account) ? (account.name ?? account.id) : undefined;
            return typeof name === "string" ? [name] : [];
        });
    }
    return isRecord(accounts) ? Object.keys(accounts) : [];
}
function registry(file, keys) {
    if (!isRecord(file))
        return undefined;
    const key = keys.find((name) => isRecord(file[name]));
    return key ? { key, entries: file[key] } : undefined;
}
const MODELS_KEYS = ["providers"];
const MCP_KEYS = ["mcpServers", "servers"];
const README = `# omo-mods setup bundle

A snapshot of one machine's OmO setup, made by \`omo-mods export-setup\`.

## Inside

- \`manifest.json\`: what was exported, when, and from which host
- \`omo/omo.jsonc\`: your OmO config (secret-looking values replaced by "<redacted>")
- \`agent/settings.json\`: default model, enabled models, thinking levels, theme and remote packages (local paths are dropped)
- \`agent/models.json\`, \`agent/mcp.json\`: providers and MCP servers (keys, tokens, headers and env values redacted)
- \`skills/custom/\`, \`skills/user/\`: your own skills
- \`credentials/auth.json\`: only present when exported with --with-credentials; treat this bundle like a password

## Apply

On a machine with OmO installed, run \`./apply.sh\` (add \`--dry-run\` first to preview).
Existing files are backed up to ~/.omo/backups/ before they change, existing skills and
provider entries are never overwritten, and redacted values must be filled in afterwards.
`;
const APPLY = `#!/bin/sh
# Applies this OmO setup bundle on this machine (extra arguments pass through: --dry-run, --with-credentials).
if command -v omo-mods >/dev/null 2>&1; then
	exec omo-mods import-setup "$(cd "$(dirname "$0")" && pwd)" "$@"
fi
cat >&2 <<'EOF'
omo-mods is not installed yet. Install it first (OmO must already be installed):

  curl -fsSL https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh | bash

The repository is private? Use the GitHub CLI instead:

  gh api repos/trac3r00/omo-mods/contents/install.sh -H 'Accept: application/vnd.github.raw' | bash

Then run this script again.
EOF
exit 1
`;
/** Packs this machine's OmO setup into a .tar.gz; secrets are redacted unless withCredentials is set. */
export async function exportSetup(o) {
    const now = o.now ?? new Date();
    const host = hostname().replace(/[^A-Za-z0-9._-]/g, "-") || "host";
    const filename = `omo-mods-setup-${host}-${stamp(now, false)}.tar.gz`;
    const tmp = mkdtempSync(join(tmpdir(), "omo-mods-export-"));
    try {
        const root = join(tmp, ROOT);
        const put = (rel, content, mode = 0o644) => {
            const target = join(root, rel);
            mkdirSync(dirname(target), { recursive: true });
            writeFileSync(target, content);
            chmodSync(target, mode);
        };
        const providers = [];
        const omoPath = omoConfigPath(o.home);
        if (omoPath)
            put("omo/omo.jsonc", redactText(readFileSync(omoPath, "utf8")));
        const settings = readJson(join(o.agentDir, "settings.json"));
        if (isRecord(settings)) {
            const subset = {};
            for (const key of SETTINGS_KEYS)
                if (key in settings)
                    subset[key] = key === "packages" ? remoteOnly(settings[key]) : settings[key];
            put("agent/settings.json", `${JSON.stringify(subset, null, 2)}\n`);
        }
        for (const [file, keys, type] of [["models.json", MODELS_KEYS, "models"], ["mcp.json", MCP_KEYS, "mcp"]]) {
            const raw = readJson(join(o.agentDir, file));
            if (raw === undefined)
                continue;
            put(`agent/${file}`, `${JSON.stringify(deepRedact(raw), null, 2)}\n`);
            for (const id of Object.keys(registry(raw, [...keys])?.entries ?? {}))
                providers.push({ id, type, accounts: [] });
        }
        const authPath = join(o.agentDir, "auth.json");
        const auth = readJson(authPath);
        if (isRecord(auth)) {
            for (const [id, entry] of Object.entries(auth))
                providers.push({ id, type: isRecord(entry) && typeof entry.type === "string" ? entry.type : "auth", accounts: accountNames(entry) });
            if (o.withCredentials)
                put("credentials/auth.json", readFileSync(authPath), 0o600);
        }
        for (const [dir, group] of [[join(o.home, ".agents", "skills"), "custom"], [join(o.agentDir, "skills"), "user"]]) {
            for (const name of skillNames(dir))
                copySkill(join(dir, name), join(root, "skills", group, name));
        }
        put("README.md", README);
        put("apply.sh", APPLY, 0o755);
        const files = walk(root);
        let omoMods = "unknown";
        const pkg = readJson(join(extensionPackageRoot(), "package.json"));
        if (isRecord(pkg) && typeof pkg.version === "string")
            omoMods = pkg.version;
        const manifest = { format: 1, createdAt: now.toISOString(), host: hostname(), omoMods, withCredentials: o.withCredentials === true, providers, files };
        put("manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
        const archive = join(tmp, filename);
        await run("tar", ["czf", archive, "-C", tmp, ROOT], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
        return { filename, data: readFileSync(archive), files: [...files, "manifest.json"].sort() };
    }
    finally {
        rmSync(tmp, { recursive: true, force: true });
    }
}
async function openBundle(data) {
    if (typeof data === "string" && statSync(data).isDirectory()) {
        return { root: existsSync(join(data, "manifest.json")) ? data : join(data, ROOT), cleanup: () => undefined };
    }
    const tmp = mkdtempSync(join(tmpdir(), "omo-mods-import-"));
    const cleanup = () => rmSync(tmp, { recursive: true, force: true });
    try {
        let file;
        if (typeof data === "string")
            file = data;
        else {
            file = join(tmp, "bundle.tar.gz");
            writeFileSync(file, data);
        }
        const names = (await run("tar", ["tzf", file], { maxBuffer: MAX_BUFFER })).stdout.split("\n").filter(Boolean);
        for (const name of names) {
            if (name.startsWith("/") || name.split(/[\\/]/).includes(".."))
                throw new Error(`Refusing unsafe archive entry: ${name}`);
        }
        const detailed = (await run("tar", ["tzvf", file], { maxBuffer: MAX_BUFFER })).stdout.split("\n").filter(Boolean);
        if (detailed.some((line) => line.startsWith("l") || line.startsWith("h")))
            throw new Error("Refusing archive with links");
        const dest = join(tmp, "extracted");
        mkdirSync(dest);
        await run("tar", ["xzf", file, "-C", dest]);
        return { root: existsSync(join(dest, "manifest.json")) ? dest : join(dest, ROOT), cleanup };
    }
    catch (error) {
        cleanup();
        throw error;
    }
}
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
