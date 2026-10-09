import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { extensionPackageRoot } from "../../shared/paths.js";
import { parseAnthropicSetup } from "../anthropic/config.js";
import { BUNDLE_ROOT, createBundleArchive, walkBundle } from "./bundle-archive.js";
import { copySkill, skillNames } from "./bundle-skills.js";
import { accountNames, isRecord, MODELS_KEYS, MCP_KEYS, omoConfigPath, readJson, remoteOnly, registry, SETTINGS_KEYS, stamp } from "./bundle-format.js";
import { deepRedact, managedProviderForBundle, redactText } from "./bundle-redaction.js";
const README = `# omo-mods setup bundle

A snapshot of one machine's OmO setup, made by \`omo-mods export-setup\`.

## Inside

- \`manifest.json\`: what was exported, when, and from which host
- \`omo/omo.jsonc\`: your OmO config (secret-looking values replaced by "<redacted>")
- \`agent/settings.json\`: default model, enabled models, thinking levels, theme and remote packages (local paths are dropped)
- \`agent/models.json\`, \`agent/mcp.json\`: providers and MCP servers (keys, tokens, headers and env values redacted)
- Managed Anthropic setup: \`agent/omo-mods/anthropic/providers.json\` and its model metadata; only validated \`$KEY_ENV\` references are retained, never key values
- \`skills/custom/\`, \`skills/user/\`: your own skills
- \`credentials/auth.json\`: only present when exported with --with-credentials; treat this bundle like a password

## Apply

On a machine with OmO installed, run \`./apply.sh\` (add \`--dry-run\` first to preview).
Existing files are backed up to ~/.omo/backups/ before they change, existing skills and
provider entries are never overwritten, and redacted values must be filled in afterwards.
Managed Anthropic providers are restored without credentials; configure their referenced
environment variables on this machine before using them.
`;
const APPLY = `#!/bin/sh
# Applies this OmO setup bundle on this machine (extra arguments pass through: --dry-run, --with-credentials).
if command -v omo-mods >/dev/null 2>&1; then
\texec omo-mods import-setup "$(cd "$(dirname "$0")" && pwd)" "$@"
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
        const root = join(tmp, BUNDLE_ROOT);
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
        const policyPath = join(o.agentDir, "omo-mods", "anthropic", "providers.json");
        const policyDocument = readJson(policyPath);
        const managedPolicies = [];
        if (policyDocument !== undefined) {
            if (!isRecord(policyDocument) || policyDocument.version !== 1 || !isRecord(policyDocument.providers)) {
                throw new Error(`${policyPath} must be a version 1 Anthropic provider document`);
            }
            const models = readJson(join(o.agentDir, "models.json"));
            const modelProviders = registry(models, MODELS_KEYS)?.entries ?? {};
            const modelsByProvider = new Map();
            for (const [id, raw] of Object.entries(policyDocument.providers)) {
                const policy = parseAnthropicSetup(raw);
                if (policy.id !== id)
                    throw new Error(`${policyPath} provider key does not match policy id`);
                const provider = modelProviders[id];
                if (!isRecord(provider) || provider.api !== "anthropic-messages" || provider.baseUrl !== policy.baseUrl ||
                    provider.apiKey !== `$${policy.keyEnv}` || !Array.isArray(provider.models)) {
                    throw new Error(`managed Anthropic provider ${id} does not match models.json`);
                }
                for (const modelId of policy.models) {
                    const model = provider.models.find((entry) => isRecord(entry) && entry.id === modelId);
                    if (!isRecord(model) || model.api !== "anthropic-messages" || model.apiKey !== `$${policy.keyEnv}` ||
                        model.cacheRetention !== policy.cacheRetention || !isRecord(model.extraBody) ||
                        model.extraBody.service_tier !== policy.serviceTier) {
                        throw new Error(`managed Anthropic model ${id}/${modelId} does not match its policy`);
                    }
                }
                modelsByProvider.set(id, provider);
                managedPolicies.push(policy);
            }
            if (managedPolicies.length) {
                const safeProviders = Object.fromEntries(managedPolicies.map((policy) => {
                    const provider = modelsByProvider.get(policy.id);
                    if (!provider)
                        throw new Error(`Managed Anthropic provider ${policy.id} is missing`);
                    return [policy.id, managedProviderForBundle(provider, policy.keyEnv)];
                }));
                put("agent/omo-mods/anthropic/providers.json", `${JSON.stringify({ version: 1, providers: Object.fromEntries(managedPolicies.map((policy) => [policy.id, policy])) }, null, 2)}\n`);
                put("agent/models-managed-anthropic.json", `${JSON.stringify({ providers: safeProviders }, null, 2)}\n`);
            }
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
        const files = walkBundle(root);
        let omoMods = "unknown";
        const pkg = readJson(join(extensionPackageRoot(), "package.json"));
        if (isRecord(pkg) && typeof pkg.version === "string")
            omoMods = pkg.version;
        const manifest = { format: 1, createdAt: now.toISOString(), host: hostname(), omoMods, withCredentials: o.withCredentials === true, providers, files };
        put("manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
        const data = await createBundleArchive(tmp, filename);
        return { filename, data, files: [...files, "manifest.json"].sort() };
    }
    finally {
        rmSync(tmp, { recursive: true, force: true });
    }
}
