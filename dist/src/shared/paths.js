import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
export function resolveOmoHome(env = process.env) {
    return env.OMO_HOME?.trim() ? resolve(env.OMO_HOME) : join(homedir(), ".omo");
}
export function resolveAgentDir(env = process.env) {
    return env.OMO_CODING_AGENT_DIR ?? env.SENPI_CODING_AGENT_DIR ?? join(resolveOmoHome(env), "agent");
}
/** OmO's shared session host runs this extension for every session it serves, and reports those sessions as `tui`; only its arguments tell it apart from a terminal. */
export function isSessionHost(argv = process.argv) {
    const mode = argv.indexOf("--mode");
    return argv.includes("--multi-session") || (mode !== -1 && argv[mode + 1] === "rpc");
}
/** A path as rules, globs and messages write it, with forward slashes on every platform. */
export const slashPath = (path) => path.split(sep).join("/");
/** This package's name. */
export const PACKAGE_NAME = "omo-mods";
export function extensionDataDir(agentDir) {
    return join(agentDir, PACKAGE_NAME);
}
/** `~/.local/state/omo-mods` (browser profiles, repair backups). */
export function extensionStateDir() {
    return join(homedir(), ".local", "state", PACKAGE_NAME);
}
function packageRootNamed(start, name) {
    let dir = start;
    for (let i = 0; i < 8; i++) {
        const manifest = join(dir, "package.json");
        if (existsSync(manifest)) {
            try {
                if (JSON.parse(readFileSync(manifest, "utf8")).name === name)
                    return dir;
            }
            catch {
                // A malformed manifest on the way up is not ours; keep walking.
            }
        }
        const parent = dirname(dir);
        if (parent === dir)
            break;
        dir = parent;
    }
    return undefined;
}
function isOmoAi(dir) {
    try {
        return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name === "omo-ai";
    }
    catch {
        return false;
    }
}
/**
 * The omo-ai package that owns `entry`. `npm i -g` nests the engine inside omo-ai, so walking up from
 * the engine's CLI reaches omo-ai; `bun add -g` hoists the engine beside it, so omo-ai is a sibling in
 * the same node_modules instead.
 */
export function omoAiRootFrom(entry) {
    let dir;
    try {
        dir = dirname(realpathSync(entry));
    }
    catch {
        // A compiled omo reports its own path inside Bun's virtual filesystem (/$bunfs/root/omo): it exists, but has no real path.
        return undefined;
    }
    for (let i = 0; i < 12; i++) {
        if (isOmoAi(dir))
            return dir;
        if (basename(dir) === "node_modules" && isOmoAi(join(dir, "omo-ai")))
            return join(dir, "omo-ai");
        const parent = dirname(dir);
        if (parent === dir)
            break;
        dir = parent;
    }
    return undefined;
}
/**
 * Where global installs keep omo-ai; bun puts only a shell shim on PATH, so walking up from `omo` finds nothing.
 * On Windows npm's shim is a batch file beside its global node_modules.
 */
export function globalOmoAiCandidates() {
    const candidates = [join(process.env.BUN_INSTALL ?? join(homedir(), ".bun"), "install", "global", "node_modules", "omo-ai")];
    if (process.platform === "win32") {
        const command = commandOnPath("omo");
        return command ? [...candidates, join(dirname(command), "node_modules", "omo-ai")] : candidates;
    }
    try {
        candidates.push(join(execFileSync("npm", ["root", "-g"], { encoding: "utf8", timeout: 5_000 }).trim(), "omo-ai"));
    }
    catch {
        // npm absent: the bun location is the remaining candidate.
    }
    return candidates;
}
function displayVersionOf(brand) {
    if (!brand)
        return undefined;
    try {
        const display = JSON.parse(brand).displayVersion;
        return typeof display === "string" && display.trim() ? display.trim() : undefined;
    }
    catch {
        // A malformed brand is not a version source.
        return undefined;
    }
}
/** The JSON value of `SENPI_BRAND=` in a `ps -E` command line, where entries are joined by spaces. */
export function brandFromCommandLine(text) {
    const at = text.indexOf(" SENPI_BRAND={");
    if (at < 0)
        return undefined;
    const start = at + " SENPI_BRAND=".length;
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i++) {
        const char = text[i];
        if (inString) {
            if (char === "\\")
                i++;
            else if (char === '"')
                inString = false;
        }
        else if (char === '"')
            inString = true;
        else if (char === "{")
            depth++;
        else if (char === "}" && --depth === 0)
            return text.slice(start, i + 1);
    }
    return undefined;
}
/**
 * The brand OmO's launcher gave this process. The engine reads SENPI_BRAND and then deletes it from
 * process.env, so it is read back from the environment the process started with.
 */
function launchBrand() {
    try {
        if (process.platform === "linux") {
            const entry = readFileSync("/proc/self/environ", "utf8").split("\0").find((line) => line.startsWith("SENPI_BRAND="));
            return entry?.slice("SENPI_BRAND=".length);
        }
        if (process.platform === "darwin") {
            return brandFromCommandLine(execFileSync("ps", ["-E", "-ww", "-o", "command=", "-p", String(process.pid)], { encoding: "utf8", timeout: 2_000 }));
        }
    }
    catch {
        // Unreadable: the installed package is the remaining source.
    }
    return undefined;
}
function installedOmoVersion() {
    const root = omoPackageInstall();
    if (!root)
        return "";
    try {
        const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
        return typeof version === "string" ? version.trim() : "";
    }
    catch {
        // An unreadable manifest means unknown, not a guess.
        return "";
    }
}
// Held on globalThis: a /reload re-imports this module, and an OmO update installed since the process
// started must not change the answer, because the running engine is still the version it launched with.
const RUNNING_VERSION = Symbol.for("omo-mods.runningOmoVersion");
function standaloneAt(binary) {
    try {
        const command = realpathSync(binary);
        const root = dirname(command);
        const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
        return manifest.name === "omo" && typeof manifest.version === "string" && manifest.version.trim() ? { root, command, version: manifest.version.trim() } : undefined;
    }
    catch {
        return undefined;
    }
}
/** The standalone OmO this process runs on; undefined under Bun or Node. */
export function runningStandaloneOmo() {
    return standaloneAt(process.execPath);
}
/** The file a shell would start for `name`: the first one on PATH that is a file and may be executed. */
export function commandOnPath(name, env = process.env, platform = process.platform) {
    const names = platform === "win32" ? [`${name}.exe`, `${name}.cmd`] : [name];
    const runnable = (path) => {
        try {
            accessSync(path, constants.X_OK);
            return statSync(path).isFile();
        }
        catch {
            return false;
        }
    };
    return (env.PATH ?? "").split(delimiter).filter(Boolean).flatMap((dir) => names.map((file) => join(dir, file))).find(runnable);
}
/**
 * The compiled OmO that `omo` on PATH starts; undefined when that is an npm or Bun package, or nothing. The installer
 * copies the binary onto PATH and records the copy in install.json.
 */
export function standaloneInstall(env = process.env, platform = process.platform) {
    const command = commandOnPath("omo", env, platform);
    const receipt = join(resolveOmoHome(env), "install.json");
    if (!command || !existsSync(receipt))
        return undefined;
    try {
        const value = JSON.parse(readFileSync(receipt, "utf8"));
        if (value.method !== "standalone" || typeof value.version !== "string" || typeof value.binPath !== "string")
            return undefined;
        return realpathSync(value.binPath) === realpathSync(command) ? { command, version: value.version } : undefined;
    }
    catch {
        return undefined;
    }
}
/** The standalone OmO this process runs on, else the one `omo` starts, with its files under binary-runtime/<version>. */
export function installedStandaloneOmo(env = process.env, platform = process.platform) {
    const running = runningStandaloneOmo();
    if (running)
        return running;
    const command = commandOnPath("omo", env, platform);
    const beside = command ? standaloneAt(command) : undefined;
    if (beside)
        return beside;
    const install = standaloneInstall(env, platform);
    const files = install && standaloneAt(join(resolveOmoHome(env), "binary-runtime", install.version, platform === "win32" ? "omo.exe" : "omo"));
    return files && { ...files, command: install.command };
}
/**
 * A command line that runs a script on the runtime OmO runs on. A standalone binary is OmO itself and reads a
 * script path as a prompt, unless BUN_BE_BUN=1 makes it act as plain Bun.
 */
export function onOmoRuntime(argv) {
    return [...(runningStandaloneOmo() ? ["env", "BUN_BE_BUN=1"] : []), ...argv];
}
export function scriptCommand(script, ...args) {
    return onOmoRuntime([process.execPath, script, ...args]);
}
/**
 * The OmO version this process is running: a standalone binary's own version, else the display version its
 * launcher passed in, else the installed omo-ai package as it was when first asked (at extension load, so the
 * version that started). Fixed for the life of the process, so the dashboard never reports an update as
 * running before a restart. A standalone build goes first: an older npm or Bun install may still be present.
 */
export function omoVersion() {
    const standalone = runningStandaloneOmo();
    if (standalone)
        return standalone.version;
    const fromEnv = displayVersionOf(process.env.SENPI_BRAND);
    if (fromEnv)
        return fromEnv;
    const holder = globalThis;
    holder[RUNNING_VERSION] ??= displayVersionOf(launchBrand()) ?? installedOmoVersion();
    return holder[RUNNING_VERSION] || undefined;
}
/** Where OmO's bundled files (`plugin/skills` and the rest) are: a standalone build's own folder, else the omo-ai package. */
export function omoAiRoot() {
    const running = runningStandaloneOmo()?.root ?? (process.argv[1] ? omoAiRootFrom(process.argv[1]) : undefined);
    return process.env.OMO_AI_ROOT ?? running ?? installedStandaloneOmo()?.root ?? omoPackageInstall();
}
/** The npm or Bun omo-ai package, which a standalone OmO does not have. */
export function omoPackageInstall() {
    if (process.env.OMO_AI_ROOT)
        return process.env.OMO_AI_ROOT;
    for (const entry of [process.argv[1], commandOnPath("omo")]) {
        if (!entry || !existsSync(entry))
            continue;
        const root = omoAiRootFrom(entry);
        if (root)
            return root;
    }
    return globalOmoAiCandidates().find(isOmoAi);
}
/** The engine package owned by an omo-ai root, nested (npm) or hoisted beside it (bun). */
export function engineRootsFor(omoRoot) {
    const engine = join("@code-yeongyu", "senpi");
    const nested = join(omoRoot, "node_modules", engine);
    if (existsSync(nested))
        return [nested];
    return basename(dirname(omoRoot)) === "node_modules" ? [join(dirname(omoRoot), engine)] : [nested];
}
export function extensionPackageRoot() {
    const dir = dirname(fileURLToPath(import.meta.url));
    return packageRootNamed(dir, PACKAGE_NAME) ?? join(dir, "..", "..");
}
export function omoCommand() {
    const standalone = runningStandaloneOmo();
    if (standalone)
        return { command: standalone.command, args: [] };
    const root = omoPackageInstall();
    const bin = root ? join(root, "bin", "omo.js") : undefined;
    return bin && existsSync(bin) ? { command: process.execPath, args: [bin] } : { command: "omo", args: [] };
}
