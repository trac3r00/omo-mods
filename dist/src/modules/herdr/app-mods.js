import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { extensionPackageRoot } from "../../shared/paths.js";
/** Panels that read omo-mods' data folder; each gets the folder in a paths.json beside its main.js. */
const READS_DATA = ["omo-session", "omo-quota", "omo-agents", "omo-plugins", "omo-bots", "omo-agent-view", "omo-web", "omo-runners"];
/** Files earlier versions installed and this one no longer ships; removed so Herdr stops loading them. */
const RETIRED = [join("mods", "omo-browser"), join("mods", "omo-tabs", "globe.svg"), join("mods", "omo-files", "mentions.js"), "tools", join("mods", "omo-phone"), join("mods", "omo-chrome", "phone.svg"), join("mods", "omo-agents", "bots.js"), join("mods", "omo-dock"), join("mods", "omo-web", "host"), join("mods", "omo-web", ".bin")];
export function herdrAppHome(env = process.env) {
    return env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");
}
function listFiles(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)]));
}
/**
 * Copies omo-mods' herdr-app layout and panel mods (the package's `herdr-app/` folder) into Herdr.app's home,
 * writing only files whose content differs, and returns their paths relative to that home. Herdr.app hot-reloads
 * a mod on every save, so each file lands through a hidden temp file (which Herdr ignores) and a rename. Does
 * nothing when Herdr.app has no home folder yet.
 */
export function installAppMods(dataDir, options = {}) {
    const source = options.source ?? join(extensionPackageRoot(), "herdr-app");
    const target = options.target ?? herdrAppHome();
    if (!existsSync(target) || !existsSync(source))
        return [];
    // Only what Herdr.app loads is installed; tools/ (handler sources, reports) stays in the package.
    const wanted = new Map(listFiles(source).map((path) => [relative(source, path), path]).filter(([rel]) => /^(mods|layouts|themes)\//.test(rel)).map(([rel, path]) => [rel, readFileSync(path)]));
    for (const mod of READS_DATA)
        wanted.set(join("mods", mod, "paths.json"), Buffer.from(`${JSON.stringify({
            dataDir,
            ...(mod === "omo-quota" || mod === "omo-runners" ? {
                cliPath: existsSync(join(dirname(source), "bin", "omo-mods.ts"))
                    ? join(dirname(source), "bin", "omo-mods.ts") : join(dirname(source), "dist", "bin", "omo-mods.js"),
                bunPath: join(process.env.BUN_INSTALL ?? join(homedir(), ".bun"), "bin", "bun"),
            } : mod === "omo-web" ? { bunPath: join(process.env.BUN_INSTALL ?? join(homedir(), ".bun"), "bin", "bun") } : {}),
        })}\n`));
    const written = [];
    for (const path of RETIRED) {
        if (!existsSync(join(target, path)))
            continue;
        rmSync(join(target, path), { recursive: true, force: true });
        written.push(path);
    }
    for (const [path, content] of wanted) {
        const dest = join(target, path);
        if (existsSync(dest) && readFileSync(dest).equals(content))
            continue;
        mkdirSync(dirname(dest), { recursive: true });
        const temp = join(dirname(dest), `.${basename(dest)}.${process.pid}.tmp`);
        writeFileSync(temp, content);
        renameSync(temp, dest);
        written.push(path);
    }
    return written;
}
