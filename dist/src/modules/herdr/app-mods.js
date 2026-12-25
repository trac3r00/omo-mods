import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, posix, relative, sep, win32 } from "node:path";
import { commandOnPath, extensionPackageRoot } from "../../shared/paths.js";
/** Panels that read omo-mods' data folder; each gets the folder in a paths.json beside its main.js. */
const READS_DATA = ["omo-session", "omo-quota", "omo-agents", "omo-sidebar-agents", "omo-plugins", "omo-bots", "omo-agent-view", "omo-runners", "omo-render", "omo-tabs", "omo-machines"];
/** Modules in omo-session that the installer copies beside every mod file importing them (mods cannot import across folders). */
const SHARED_FIRST = ["remote.js", "watch.js"];
const SHARED = ["claude.js", ...SHARED_FIRST];
/** Files earlier versions installed and this one no longer ships; removed so Herdr stops loading them. */
const RETIRED = [join("mods", "omo-browser"), join("mods", "omo-tabs", "globe.svg"), join("mods", "omo-files", "mentions.js"), "tools", join("mods", "omo-phone"), join("mods", "omo-chrome", "phone.svg"), join("mods", "omo-agents", "bots.js"), join("mods", "omo-dock"), join("mods", "omo-web"), join("mods", "omo-tabs", "web.svg"), join("mods", "omo-tabs", "layout.svg")];
function userHome(env, platform) {
    return (platform === "win32" ? env.USERPROFILE : env.HOME) || homedir();
}
/** Mirrors Herdr's mods::app_dir on every OS, including Windows. */
export function herdrAppHome(env = process.env, platform = process.platform) {
    const path = platform === "win32" ? win32 : posix;
    return env.HERDR_APP_HOME || path.join(env.XDG_CONFIG_HOME || path.join(userHome(env, platform), ".config"), "herdr-app");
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
    const { env = process.env, platform = process.platform } = options;
    const source = options.source ?? join(extensionPackageRoot(), "herdr-app");
    const target = options.target ?? herdrAppHome(env, platform);
    if (!existsSync(target) || !existsSync(source))
        return [];
    // Only what Herdr.app loads is installed; tools/ (handler sources, reports) stays in the package.
    const wanted = new Map();
    for (const entry of readdirSync(source, { withFileTypes: true })) {
        if (!entry.isDirectory() || !["mods", "layouts", "themes"].includes(entry.name))
            continue;
        for (const file of listFiles(join(source, entry.name))) {
            // `herdr-app check` generates these locally. Copying them over the host's
            // own versions reloads every panel, even when no mod has changed.
            if (entry.name === "mods" && ["gpui-kit.d.ts", "jsconfig.json"].includes(basename(file)))
                continue;
            wanted.set(relative(source, file), readFileSync(file));
        }
    }
    // Panels match slash-separated data roots for remote reads. Local exec takes native paths as separate arguments.
    const windows = platform === "win32";
    const path = windows ? win32 : posix;
    const data = { dataDir: windows ? dataDir.replaceAll("\\", "/") : dataDir };
    const devCli = join(dirname(source), "bin", "omo-mods.ts");
    const ownBun = path.join(env.BUN_INSTALL || path.join(userHome(env, platform), ".bun"), "bin", windows ? "bun.exe" : "bun");
    const cli = {
        ...data,
        cliPath: existsSync(devCli) ? path.normalize(devCli) : path.join(dirname(source), "dist", "bin", "omo-mods.js"),
        bunPath: existsSync(ownBun) ? ownBun : commandOnPath("bun", env, platform) ?? ownBun,
    };
    for (const mod of READS_DATA) {
        const paths = mod === "omo-quota" || mod === "omo-runners" || mod === "omo-machines" ? cli : data;
        wanted.set(join("mods", mod, "paths.json"), Buffer.from(`${JSON.stringify(paths)}\n`));
    }
    for (const name of SHARED) {
        const shared = wanted.get(join("mods", "omo-session", name));
        if (!shared)
            continue;
        for (const [file, content] of wanted) {
            if (file.startsWith(`mods${sep}`) && file.endsWith(".js") && content.includes(`from "./${name}"`)) {
                wanted.set(join(dirname(file), name), shared);
            }
        }
    }
    const written = [];
    for (const path of RETIRED) {
        if (!existsSync(join(target, path)))
            continue;
        rmSync(join(target, path), { recursive: true, force: true });
        written.push(path);
    }
    // The host hot-reloads immediately. Publish shared modules first, other helpers next, entry points last.
    const priority = (file) => SHARED_FIRST.includes(basename(file)) ? 0 : /\.(?:m?js)$/.test(file) && basename(file) !== "main.js" ? 1 : 2;
    const ordered = [...wanted].sort(([a], [b]) => priority(a) - priority(b));
    for (const [path, content] of ordered) {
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
