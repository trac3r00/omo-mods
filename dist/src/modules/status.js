import { execFile } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { extensionPackageRoot, resolveAgentDir } from "../shared/paths.js";
import { engineVersions } from "./guard/seams.js";
import { RECIPES } from "./repair/catalog.js";
import { locateRepairEngine, repairStatus } from "./repair/engine.js";
import { registeredCopies } from "./setup.js";
const run = promisify(execFile);
function manifest(root) {
    return JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
}
export function packageVersion(root = extensionPackageRoot()) {
    return manifest(root).version ?? "unknown";
}
/** Numeric comparison of dotted versions; a pre-release suffix sorts before its release. */
export function compareVersions(a, b) {
    const parse = (v) => ({ nums: v.split("-")[0].split(".").map((n) => Number(n) || 0), pre: v.includes("-") });
    const x = parse(a);
    const y = parse(b);
    for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
        const diff = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
        if (diff !== 0)
            return diff;
    }
    return x.pre === y.pre ? 0 : x.pre ? -1 : 1;
}
function errorText(error) {
    return (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
}
export async function collectStatus(deps) {
    const version = packageVersion(deps.root);
    // OmO's settings list resolved paths (as setup registers them), so a symlinked install must compare by its real path.
    const root = realpathSync(deps.root);
    const copies = registeredCopies(deps.agentDir);
    const extension = { version, root, registered: copies.includes(root), otherCopies: copies.filter((copy) => copy !== root) };
    let latest;
    if (deps.latest) {
        try {
            const found = await deps.latest();
            latest = { ...found, newer: compareVersions(found.version, version) > 0 };
        }
        catch (error) {
            latest = { error: errorText(error) };
        }
    }
    let omo;
    try {
        const engineRoot = deps.engineRoot();
        const versions = engineVersions(engineRoot);
        const tested = (manifest(deps.root).omoExtension?.testedWith ?? []).includes(versions.senpi);
        const reviewed = RECIPES.some((recipe) => recipe.engineVersion === versions.senpi && (recipe.omoVersion === undefined || recipe.omoVersion === versions.omo));
        const repair = deps.repair(engineRoot);
        omo = { ...(versions.omo ? { version: versions.omo } : {}), engine: versions.senpi, tested, reviewed, repair: repair.state, repairDetail: repair.detail };
    }
    catch (error) {
        omo = { error: errorText(error) };
    }
    const repairOk = omo && !("error" in omo) && (omo.repair === "patched" || omo.repair === "fixed");
    const problems = [!extension.registered, extension.otherCopies.length > 0, !omo || "error" in omo, omo && !("error" in omo) && !omo.tested, !repairOk].filter(Boolean).length;
    return { extension, ...(latest ? { latest } : {}), ...(omo ? { omo } : {}), problems };
}
export function renderStatus(report) {
    const ok = (text) => `  ✓ ${text}`;
    const warn = (text) => `  ! ${text}`;
    const { extension, latest, omo } = report;
    const lines = [`omo-extension ${extension.version}  (${extension.root})`];
    lines.push(extension.registered ? ok("registered with OmO") : warn("not registered with OmO; run: omo-extension setup"));
    for (const other of extension.otherCopies)
        lines.push(warn(`another copy is registered and would load twice: ${other} (omo remove ${other})`));
    if (latest && "error" in latest)
        lines.push(warn(`could not check for updates: ${latest.error}`));
    else if (latest?.newer)
        lines.push(warn(`update available: ${extension.version} -> ${latest.version} on ${latest.registry}; run: npm i -g omo-extension@${latest.version} && omo-extension setup`));
    else if (latest)
        lines.push(ok(`up to date (latest on ${latest.registry} is ${latest.version})`));
    if (!omo || "error" in omo) {
        lines.push(`OmO: not found`, warn(omo && "error" in omo ? omo.error : "no OmO installation found"));
        return lines;
    }
    lines.push(`OmO ${omo.version ?? "(version unknown)"}  (engine senpi ${omo.engine})`);
    lines.push(omo.tested ? ok("tested with this extension") : warn("not in this extension's tested list; the startup guard switches off only what changed"));
    if (omo.repair === "patched" || omo.repair === "fixed")
        lines.push(ok(`runtime repairs ${omo.repair}`));
    else if (!omo.reviewed)
        lines.push(warn(`no reviewed runtime repairs for this OmO (${omo.repair}); see: omo-extension upgrade`));
    else if (omo.repair === "pristine" || omo.repair === "outdated")
        lines.push(warn(`runtime repairs ${omo.repair}; re-applied automatically once every OmO window is closed, or close OmO and run: omo-extension repair apply`));
    else
        lines.push(warn(`runtime repairs ${omo.repair}: ${omo.repairDetail}`));
    return lines;
}
async function npmLatest() {
    const options = { timeout: 15_000 };
    const [{ stdout: version }, { stdout: registry }] = await Promise.all([
        run("npm", ["view", "omo-extension", "version"], options),
        run("npm", ["config", "get", "registry"], options),
    ]);
    if (!version.trim())
        throw new Error("the registry has no omo-extension");
    return { version: version.trim(), registry: registry.trim() };
}
const USAGE = "omo-extension status [--json] [--offline]";
/** Exit 0 when everything is in order (an available update included), 1 when something needs attention, 2 on bad arguments. */
export async function statusCommand(argv, overrides = {}) {
    const unknown = argv.filter((arg) => arg !== "--json" && arg !== "--offline");
    if (argv.includes("--help") || argv.includes("-h") || unknown.length) {
        process.stdout.write(`${USAGE}\nShows this extension's version, whether it is registered with OmO, whether a newer version is published (skip with --offline), and the installed OmO with its tested and runtime-repair state.\n`);
        return unknown.length && !argv.includes("--help") && !argv.includes("-h") ? 2 : 0;
    }
    const report = await collectStatus({
        root: extensionPackageRoot(),
        agentDir: resolveAgentDir(),
        ...(argv.includes("--offline") ? {} : { latest: npmLatest }),
        engineRoot: () => locateRepairEngine(),
        repair: (engineRoot) => repairStatus({ engineRoot, recipes: RECIPES }),
        ...overrides,
    });
    process.stdout.write(argv.includes("--json") ? `${JSON.stringify(report, null, 2)}\n` : `${renderStatus(report).join("\n")}\n`);
    return report.problems > 0 ? 1 : 0;
}
