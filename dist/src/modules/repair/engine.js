import { execFile, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, fchmodSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { processTable, windowsArgument } from "../../shared/process-table.js";
import { commandOnPath } from "../../shared/paths.js";
import { npmCommand } from "../../shared/shell.js";
const run = promisify(execFile);
const ENGINE = "@code-yeongyu/senpi";
const AI = "@earendil-works/pi-ai";
/** Installed under pi-ai's name through an npm alias, which keeps the fork's own manifest name. */
const AI_FORK = "@code-yeongyu/senpi-ai";
const AI_DIR = "node_modules/@earendil-works/pi-ai";
const TUI = "@earendil-works/pi-tui";
const TUI_FORK = "@code-yeongyu/senpi-tui";
const TUI_DIR = "node_modules/@earendil-works/pi-tui";
const HASH = /^[a-f0-9]{64}$/;
/** Repair backups live under ~/.local/state/omo-mods. */
function defaultRepairStateRoot() {
    return join(homedir(), ".local", "state", "omo-mods", "repair");
}
export const MAINTENANCE_NOTICE = "Offline maintenance only: stop OmO, shared hosts and background workers; do not launch OmO or run updates until finished. The cooperative lock does not block launches or package managers. Restart all consumers afterward.";
const digest = (data) => createHash("sha256").update(data).digest("hex");
const hashOf = (data) => data === null ? null : digest(data);
const message = (error) => error instanceof Error ? error.message : String(error);
const missing = (error) => error.code === "ENOENT";
function manifest(path, ...names) {
    const stat = lstatSync(path);
    if (!stat.isFile())
        throw new Error(`Unsupported manifest layout: ${path}`);
    const data = JSON.parse(readFileSync(path, "utf8"));
    if (!names.includes(data.name) || typeof data.version !== "string")
        throw new Error(`Unexpected package: ${path}`);
    return data;
}
function namedRoot(entry, name) {
    let dir;
    try {
        dir = dirname(realpathSync(entry));
    }
    catch {
        // A compiled omo's own path lives in Bun's virtual filesystem (/$bunfs/root/omo) and has no real path.
        return undefined;
    }
    for (;;) {
        const path = join(dir, "package.json");
        if (existsSync(path) && JSON.parse(readFileSync(path, "utf8")).name === name)
            return dir;
        if (dirname(dir) === dir)
            return undefined;
        dir = dirname(dir);
    }
}
/** Only ask npm after the launcher, PATH and Bun install have all missed. */
function* omoEntries() {
    if (process.argv[1])
        yield process.argv[1];
    for (const dir of (process.env.PATH ?? "").split(delimiter))
        if (dir)
            yield join(dir, "omo");
    yield join(process.env.BUN_INSTALL ?? join(homedir(), ".bun"), "install", "global", "node_modules", "omo-ai", "bin", "omo.js");
    const command = process.platform === "win32" ? commandOnPath("omo") : undefined;
    if (command)
        yield join(dirname(command), "node_modules", "omo-ai", "bin", "omo.js");
    try {
        const [npm, ...args] = npmCommand(["root", "-g"]);
        const root = execFileSync(npm, args, { encoding: "utf8", timeout: 5_000, stdio: ["ignore", "pipe", "ignore"] }).trim();
        yield join(root, "omo-ai", "bin", "omo.js");
    }
    catch {
        return;
    }
}
/** Resolve from the real omo executable and Node's dependency search, never from .host. */
export function locateRepairEngine(entry) {
    // Set for the automatic repair job: it must repair the engine the arming session runs on, not whichever omo is on PATH.
    const pinned = entry ? undefined : process.env.OMO_MODS_ENGINE_ROOT;
    if (pinned) {
        manifest(join(pinned, "package.json"), ENGINE);
        return realpathSync(pinned);
    }
    for (const candidate of entry ? [entry] : omoEntries()) {
        if (!existsSync(candidate))
            continue;
        const omo = namedRoot(candidate, "omo-ai");
        if (!omo)
            continue;
        const pkg = JSON.parse(readFileSync(join(omo, "package.json"), "utf8"));
        if (!pkg.dependencies?.[ENGINE])
            throw new Error("omo-ai does not declare the engine dependency");
        const require = createRequire(join(omo, "package.json"));
        for (const base of require.resolve.paths(ENGINE) ?? []) {
            const root = join(base, ENGINE);
            if (!existsSync(root))
                continue;
            manifest(join(root, "package.json"), ENGINE);
            return realpathSync(root);
        }
        throw new Error("omo-ai engine dependency is not installed");
    }
    throw new Error("Cannot locate omo's engine dependency; pass --engine-root PATH");
}
/** The omo-ai package that owns an engine: nested (omo-ai/node_modules/@code-yeongyu/senpi) or hoisted beside it. */
export function omoPackageRoot(engineRoot) {
    for (const candidate of [resolve(engineRoot, "..", "..", ".."), resolve(engineRoot, "..", "..", "omo-ai")]) {
        const path = join(candidate, "package.json");
        if (existsSync(path) && JSON.parse(readFileSync(path, "utf8")).name === "omo-ai")
            return candidate;
    }
    return undefined;
}
/**
 * Where recipe paths under `node_modules/@earendil-works/pi-ai/` start, following Node's lookup from the engine:
 * the engine itself when pi-ai is bundled in it (through 5.1.0), else the directory whose node_modules holds both
 * the engine and a hoisted pi-ai (5.1.4's plain aliased dependency).
 */
export function aiPathBase(engineRoot) {
    const hoisted = basename(resolve(engineRoot, "..", "..")) === "node_modules" ? [resolve(engineRoot, "..", "..", "..")] : [];
    return [engineRoot, ...hoisted].find((base) => existsSync(join(base, AI_DIR, "package.json")));
}
/** Follow Node lookup from the engine for a nested or hoisted pi-tui package. */
export function tuiPathBase(engineRoot) {
    const hoisted = basename(resolve(engineRoot, "..", "..")) === "node_modules" ? [resolve(engineRoot, "..", "..", "..")] : [];
    return [engineRoot, ...hoisted].find((base) => existsSync(join(base, TUI_DIR, "package.json")));
}
/** `root` is always the engine root; `plugin/` paths belong to omo-ai, pi-ai and pi-tui paths to their resolved packages. */
function runtimePath(root, path) {
    // Recipes own runtime code only, not settings, credentials, or package manifests.
    if (!/^(?:dist\/|node_modules\/@earendil-works\/(?:pi-ai|pi-tui)\/dist\/|plugin\/extensions\/).+\.(?:js|mjs|cjs)$/.test(path)
        || path.split("/").some((part) => part === ".." || part === "." || !part)
        || path.includes("\\") || path.includes("\0") || isAbsolute(path))
        throw new Error(`Unsafe runtime path: ${path}`);
    const plugin = path.startsWith("plugin/");
    const piAi = path.startsWith(`${AI_DIR}/`);
    const piTui = path.startsWith(`${TUI_DIR}/`);
    const base = plugin ? omoPackageRoot(root) : piAi ? aiPathBase(root) : piTui ? tuiPathBase(root) : root;
    if (base === undefined)
        throw new Error(`${plugin ? "No omo-ai package owns this engine" : piTui ? "pi-tui is neither nested in nor hoisted beside this engine" : "pi-ai is neither nested in nor hoisted beside this engine"}: ${path}`);
    let current = base;
    const parts = path.split("/");
    for (let i = 0; i < parts.length; i++) {
        current = join(current, parts[i]);
        try {
            const stat = lstatSync(current);
            if (stat.isSymbolicLink() || (i < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())) {
                throw new Error(`Unsupported runtime layout: ${path}`);
            }
        }
        catch (error) {
            if (missing(error) && i === parts.length - 1)
                return current;
            throw error;
        }
    }
    return current;
}
function bytes(root, path) {
    const target = runtimePath(root, path);
    try {
        return readFileSync(target);
    }
    catch (error) {
        if (missing(error))
            return null;
        throw error;
    }
}
function installation(options) {
    const root = realpathSync(options.engineRoot);
    const engineVersion = manifest(join(root, "package.json"), ENGINE).version;
    const aiBase = aiPathBase(root);
    const aiRoot = aiBase === undefined ? undefined : join(aiBase, AI_DIR);
    if (aiRoot === undefined || realpathSync(aiRoot) !== aiRoot)
        throw new Error("Unsupported dependency layout: pi-ai must be a real directory nested in the engine or hoisted beside it");
    const aiVersion = manifest(join(aiRoot, "package.json"), AI, AI_FORK).version;
    const omoRoot = omoPackageRoot(root);
    const omoVersion = omoRoot === undefined ? undefined : manifest(join(omoRoot, "package.json"), "omo-ai").version;
    const needsTui = options.recipes.some((recipe) => recipe.engineVersion === engineVersion && recipe.aiVersion === aiVersion
        && recipe.files.some((file) => file.path.startsWith(`${TUI_DIR}/`)));
    if (!needsTui)
        return { root, engineVersion, aiVersion, ...(omoVersion === undefined ? {} : { omoVersion }) };
    const tuiBase = tuiPathBase(root);
    const tuiRoot = tuiBase === undefined ? undefined : join(tuiBase, TUI_DIR);
    if (tuiRoot === undefined || realpathSync(tuiRoot) !== tuiRoot)
        throw new Error("Unsupported dependency layout: pi-tui must be a real directory nested in the engine or hoisted beside it");
    const tuiVersion = manifest(join(tuiRoot, "package.json"), TUI, TUI_FORK).version;
    return { root, engineVersion, aiVersion, ...(omoVersion === undefined ? {} : { omoVersion }), tuiVersion };
}
function plan(options) {
    const installed = installation(options);
    const matches = options.recipes.filter((recipe) => recipe.engineVersion === installed.engineVersion && recipe.aiVersion === installed.aiVersion
        && (recipe.omoVersion === undefined || recipe.omoVersion === installed.omoVersion)
        && (recipe.tuiVersion === undefined || recipe.tuiVersion === installed.tuiVersion));
    if (matches.length !== 1)
        throw new Error(`Unsupported engine/dependency version: ${installed.engineVersion} / ${installed.aiVersion} / omo-ai ${installed.omoVersion ?? "not found"}${installed.tuiVersion === undefined ? "" : ` / pi-tui ${installed.tuiVersion}`}`);
    const recipe = matches[0];
    if (recipe.scope !== "account-routing" && recipe.scope !== "account-management")
        throw new Error("Recipe coverage is not declared");
    if (recipe.omoVersion === undefined && recipe.files.some((file) => file.path.startsWith("plugin/")))
        throw new Error("Plugin files require an exact omoVersion");
    if (recipe.tuiVersion === undefined && recipe.files.some((file) => file.path.startsWith(`${TUI_DIR}/`)))
        throw new Error("pi-tui files require an exact tuiVersion");
    if (recipe.files.length === 0)
        throw new Error("Empty recipe is not a reviewed fixed manifest");
    const seen = new Set();
    let patched = 0;
    let outdated = 0;
    const files = recipe.files.map((file) => {
        if (seen.has(file.path))
            throw new Error(`Duplicate recipe path: ${file.path}`);
        seen.add(file.path);
        if (!HASH.test(file.afterSha256) || (file.beforeSha256 !== null && !HASH.test(file.beforeSha256))
            || file.superseded?.some((entry) => !HASH.test(entry.afterSha256)))
            throw new Error("Invalid recipe hash");
        if (file.beforeSha256 === null ? typeof file.content !== "string" || file.edits.length !== 0 : file.content !== undefined)
            throw new Error(`Invalid content contract: ${file.path}`);
        const original = bytes(installed.root, file.path);
        const hash = hashOf(original);
        const upgrade = file.superseded?.find((entry) => entry.afterSha256 === hash);
        if (hash !== file.beforeSha256 && hash !== file.afterSha256 && !upgrade)
            throw new Error(`Unrecognized file hash: ${file.path}`);
        if (hash === file.afterSha256) {
            patched++;
            return { path: file.path, original, output: original, mode: lstatSync(runtimePath(installed.root, file.path)).mode & 0o777 };
        }
        if (upgrade)
            outdated++;
        let text = original?.toString("utf8") ?? file.content;
        for (const edit of upgrade?.edits ?? file.edits) {
            if (!edit.before || text.split(edit.before).length !== 2)
                throw new Error(`Edit must match exactly once: ${file.path}`);
            text = text.replace(edit.before, () => edit.after);
        }
        const output = Buffer.from(text);
        if (digest(output) !== file.afterSha256)
            throw new Error(`Output hash mismatch: ${file.path}`);
        return { path: file.path, original, output, mode: original === null ? 0o644 : lstatSync(runtimePath(installed.root, file.path)).mode & 0o777 };
    });
    const fixed = recipe.files.every((file) => file.beforeSha256 === file.afterSha256);
    return { ...installed, scope: recipe.scope, files, state: fixed ? "fixed" : patched === files.length ? "patched" : outdated ? "outdated" : patched === 0 ? "pristine" : "mixed" };
}
function stateDirectory(options, root) {
    const base = join(resolve(options.stateRoot ?? defaultRepairStateRoot()), digest(root));
    let parent = base;
    while (!existsSync(parent))
        parent = dirname(parent);
    const canonical = resolve(realpathSync(parent), relative(parent, base));
    if (canonical === root || canonical.startsWith(root + sep))
        throw new Error("Repair state must be external to the installation");
    return canonical;
}
/**
 * The engine builds whose recipes `repairStatus` and `repair` can consult for this installation: the installed build
 * and the build named by its transaction journal. Every recipe lookup filters on one of them, so their recipes answer
 * exactly as the full catalog. A part that cannot be read is left out; the engine reads it again and reports the error.
 */
export function recipeVersions(engineRoot, stateRoot) {
    const versions = [];
    let root;
    try {
        root = realpathSync(engineRoot);
    }
    catch {
        return versions;
    }
    try {
        versions.push(manifest(join(root, "package.json"), ENGINE).version);
    }
    catch {
        // Reported by installation() or readJournal() with any recipe list.
    }
    try {
        const journal = JSON.parse(readFileSync(join(stateDirectory({ engineRoot, recipes: [], ...(stateRoot === undefined ? {} : { stateRoot }) }, root), "journal.json"), "utf8"));
        if (typeof journal.engineVersion === "string" && !versions.includes(journal.engineVersion))
            versions.push(journal.engineVersion);
    }
    catch {
        // No journal needs no recipe; an unreadable one is reported by readJournal() with any recipe list.
    }
    return versions;
}
function readJournal(state, root, recipes) {
    const path = join(state, "journal.json");
    if (!existsSync(path))
        return undefined;
    const journal = JSON.parse(readFileSync(path, "utf8"));
    if (journal.format !== 1 || journal.root !== root || !/^[a-f0-9-]{36}$/.test(journal.id)
        || !["applying", "applied", "reverting", "reverted", "recovered"].includes(journal.phase)
        || typeof journal.engineVersion !== "string" || typeof journal.aiVersion !== "string"
        || !Array.isArray(journal.files) || !journal.files.length)
        throw new Error("Invalid repair journal");
    // A finished transaction for another engine build belongs to an installation that an OmO update has since
    // replaced, possibly with a recipe this release no longer carries; it cannot apply to the files on disk.
    if (["applied", "reverted", "recovered"].includes(journal.phase) && journal.engineVersion !== manifest(join(root, "package.json"), ENGINE).version)
        return undefined;
    const seen = new Set();
    const recipesForJournal = recipes.filter((recipe) => recipe.engineVersion === journal.engineVersion && recipe.aiVersion === journal.aiVersion);
    if (!recipesForJournal.length)
        throw new Error("Journal recipe is not recognized");
    for (const file of journal.files) {
        runtimePath(root, file.path);
        if (seen.has(file.path) || (file.before !== null && !HASH.test(file.before)) || !HASH.test(file.after)
            || !Number.isInteger(file.mode) || file.mode < 0 || file.mode > 0o777)
            throw new Error("Invalid journal entry");
        seen.add(file.path);
    }
    // OmO releases can share an engine build. Match the entire transaction to one
    // reviewed recipe, including older postimages, rather than guessing its owner.
    if (!recipesForJournal.some((recipe) => journal.files.every((file) => {
        const reviewed = recipe.files.find((entry) => entry.path === file.path);
        const known = (hash) => reviewed?.superseded?.some((entry) => entry.afterSha256 === hash) ?? false;
        return reviewed !== undefined && (reviewed.beforeSha256 === file.before || known(file.before))
            && (reviewed.afterSha256 === file.after || known(file.after));
    })))
        throw new Error("Journal hashes are not reviewed");
    return journal;
}
export function repairStatus(options) {
    try {
        const root = realpathSync(options.engineRoot);
        const journal = readJournal(stateDirectory(options, root), root, options.recipes);
        if (journal && ["applying", "reverting"].includes(journal.phase)) {
            return { engineRoot: root, state: "recovery-needed", changed: 0, detail: "Unfinished transaction; keep OmO stopped and run repair recover" };
        }
        const result = plan(options);
        return { engineRoot: root, state: result.state, scope: result.scope, changed: 0, detail: `Exact version, dependency layout and file hashes inspected; coverage: ${result.scope}; no runtime files changed` };
    }
    catch (error) {
        return { engineRoot: options.engineRoot, state: "unsupported", changed: 0, detail: message(error) };
    }
}
/** A patched scoped mod does not establish the legacy routing repairs. */
export function accountRoutingRepairState(status) {
    return status.scope === "account-routing" ? status.state : "unsupported";
}
/** Makes a rename durable. Windows cannot flush a directory; NTFS journals the rename itself. */
function syncDirectory(path) {
    if (process.platform === "win32")
        return;
    const fd = openSync(path, "r");
    try {
        fsyncSync(fd);
    }
    finally {
        closeSync(fd);
    }
}
function durableWrite(path, data, mode = 0o600) {
    const fd = openSync(path, "wx", mode);
    try {
        fchmodSync(fd, mode);
        writeFileSync(fd, data);
        fsyncSync(fd);
    }
    finally {
        closeSync(fd);
    }
}
function saveJournal(state, journal) {
    const temp = join(state, `${randomUUID()}.journal.tmp`);
    durableWrite(temp, JSON.stringify(journal));
    renameSync(temp, join(state, "journal.json"));
    syncDirectory(state);
}
function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code !== "ESRCH";
    }
}
/** Immutable lock generations avoid stale-unlink races between two recover commands. */
function lock(state, recover) {
    const dir = join(state, "locks");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (lstatSync(dir).isSymbolicLink())
        throw new Error("Unsupported lock directory layout");
    const generations = readdirSync(dir).filter((name) => /^\d{12}\.lock$/.test(name)).sort();
    const last = generations.at(-1);
    if (last && !existsSync(join(dir, `${last}.released`))) {
        const owner = JSON.parse(readFileSync(join(dir, last), "utf8"));
        if (!Number.isInteger(owner.pid) || owner.pid <= 0 || alive(owner.pid) || !recover)
            throw new Error("Repair locked; stop the owner or use recover after it exits");
    }
    const next = `${String(last ? Number(last.slice(0, 12)) + 1 : 1).padStart(12, "0")}.lock`;
    const candidate = join(dir, `${randomUUID()}.owner`);
    durableWrite(candidate, JSON.stringify({ pid: process.pid }));
    try {
        try {
            linkSync(candidate, join(dir, next));
        }
        catch (error) {
            if (error.code === "EEXIST")
                throw new Error("Repair locked by another command");
            throw error;
        }
        syncDirectory(dir);
    }
    finally {
        unlinkSync(candidate);
    }
    return () => { durableWrite(join(dir, `${next}.released`), "released\n"); syncDirectory(dir); };
}
export async function detectLiveConsumers(root) {
    return liveConsumers(root, await processTable());
}
const OMO_PROGRAM = /(?:^|\/)(?:omo|senpi)(?:\.exe)?$/i;
const RUNTIME = /(?:^|\/)(?:node|bun|deno|sh|bash)(?:\.\w+)?$/i;
/**
 * The path at the start of `words`. A Windows row keeps every argument whole; ps splits a folder at its space, so there the
 * path runs on until it names a script or OmO, or the next word starts an option or another path.
 */
function leadingPath(words, whole) {
    if (whole)
        return words[0] ?? "";
    const end = words.findIndex((word, index) => /(?:^|\/)(?:omo|senpi)(?:\.js)?$|\.[cm]?[jt]s$/.test(word) || /^(?:-|\/)/.test(words[index + 1] ?? "-"));
    return words.slice(0, end + 1).join(" ");
}
function runtimeScript(words, whole) {
    const at = words.findIndex((word, index) => index > 0 && !word.startsWith("-"));
    return at < 0 ? "" : leadingPath(words.slice(at), whole);
}
/** Whether a command line runs OmO itself: as its program, or as the script of a JavaScript runtime. An argument named omo is not enough. */
export function startsOmo(command, program) {
    const words = command.trim().split(/\s+/);
    const executable = program ?? words[0] ?? "";
    const whole = program !== undefined;
    if (OMO_PROGRAM.test(executable))
        return true;
    if (!RUNTIME.test(executable))
        return !whole && executable.startsWith("/") && OMO_PROGRAM.test(leadingPath(words, whole));
    const script = runtimeScript(words, whole);
    return OMO_PROGRAM.test(script) || /\/(?:omo-ai|senpi)\/(?:.*\/)?(?:omo|senpi)\.js$/.test(script);
}
/** Proof enough to stop a process: its program, or the script its runtime was started with, is a file of OmO's. */
export function isOmoFile(command) {
    const words = command.trim().split(/\s+/);
    const executable = words[0] ?? "";
    const script = RUNTIME.test(executable) ? runtimeScript(words, true) : "";
    return OMO_PROGRAM.test(executable) || /\/bin\/(?:omo|senpi)$/.test(script) || /\/node_modules\/(?:omo-ai|@code-yeongyu\/senpi)\/|\/\.omo\/binary-runtime\/|\/runtime\/[\w.-]+-[0-9a-f]{12}\//.test(script);
}
export function liveConsumers(root, rows) {
    const engine = rows.some(({ program }) => program !== undefined) ? windowsArgument(root) : root;
    // Since senpi 2026.9.29-3 a launch may run from `<agentDir>/runtime/<build>-<install>`, a copy of this engine's bundle
    // whose other files link back here; <install> is the hash of the engine's real path.
    const snapshot = new RegExp(`/runtime/[A-Za-z0-9._-]+-${digest(root).slice(0, 12)}/`);
    const found = [];
    for (const { pid, command, program } of rows) {
        if (pid === process.pid || (program !== undefined && !/^(?:omo|senpi|node|bun|deno)\.exe$/i.test(program)))
            continue;
        const executable = program ?? command.trim().split(/\s+/, 1)[0] ?? "";
        const engineRuntime = /(?:^|\/)(?:node|bun|deno)(?:\.\w+)?$/.test(executable) && (command.includes(engine) || snapshot.test(command));
        if (engineRuntime || startsOmo(command, program)
            || /omo-ai\/.*(?:host|memory|worker|cli)/.test(command))
            found.push(`${pid} ${command}`);
    }
    return found;
}
/**
 * Validates staged JS syntax without resolving relative imports. Under Bun, parse in process so a Bun `node`
 * shim on PATH cannot try to execute the staged chunk and fail on unresolved relative imports; under Node,
 * run `process.execPath --check` directly.
 */
export async function syntaxCheck(path) {
    const bun = globalThis.Bun;
    if (bun) {
        new bun.Transpiler({ loader: "js" }).transformSync(readFileSync(path, "utf8"));
        return;
    }
    await run(process.execPath, ["--check", path]);
}
async function requireOffline(options, root) {
    const consumers = await (options.consumers ?? detectLiveConsumers)(root);
    if (consumers.length)
        throw new Error(`Detected live consumers (${consumers.length}); close them before repair. ${MAINTENANCE_NOTICE}`);
}
function replace(root, entry, content, expected, id) {
    const target = runtimePath(root, entry.path);
    if (hashOf(bytes(root, entry.path)) !== expected)
        throw new Error(`Foreign mutation preserved: ${entry.path}`);
    if (content === null) {
        unlinkSync(target);
    }
    else {
        const temp = join(dirname(target), `.${basename(target)}.omo-repair-${id}.tmp`);
        durableWrite(temp, content, entry.mode);
        try {
            if (hashOf(bytes(root, entry.path)) !== expected)
                throw new Error(`Foreign mutation preserved: ${entry.path}`);
            renameSync(temp, target);
        }
        finally {
            if (existsSync(temp) && digest(readFileSync(temp)) === digest(content))
                unlinkSync(temp);
        }
    }
    syncDirectory(dirname(target));
}
function backups(state, journal) {
    if (!lstatSync(join(state, journal.id)).isDirectory() || lstatSync(join(state, journal.id)).isSymbolicLink())
        throw new Error("Unsupported backup directory layout");
    return journal.files.map((entry, index) => {
        if (entry.before === null)
            return null;
        const path = join(state, journal.id, `${index}.before`);
        if (!lstatSync(path).isFile() || lstatSync(path).nlink !== 1)
            throw new Error("Unsupported backup file layout");
        const data = readFileSync(path);
        if (digest(data) !== entry.before)
            throw new Error(`Backup hash mismatch: ${entry.path}`);
        return data;
    });
}
/** Restore only bytes this transaction installed; never overwrite a foreign update. */
function restore(state, journal, strict) {
    const originals = backups(state, journal);
    const current = journal.files.map((entry) => hashOf(bytes(journal.root, entry.path)));
    const foreign = journal.files.filter((entry, index) => current[index] !== entry.before && current[index] !== entry.after);
    if (strict && foreign.length)
        throw new Error(`Foreign mutation preserved: ${foreign.map((entry) => entry.path).join(", ")}`);
    let changed = 0;
    for (let i = journal.files.length - 1; i >= 0; i--) {
        const entry = journal.files[i];
        // A crash before rename may leave a transaction-owned temporary file.
        const target = runtimePath(journal.root, entry.path);
        const temp = join(dirname(target), `.${basename(target)}.omo-repair-${journal.id}.tmp`);
        if (existsSync(temp)) {
            if (!lstatSync(temp).isFile() || lstatSync(temp).nlink !== 1)
                throw new Error(`Foreign temporary file preserved: ${entry.path}`);
            const hash = digest(readFileSync(temp));
            if (hash === entry.after || hash === entry.before) {
                unlinkSync(temp);
                syncDirectory(dirname(temp));
            }
            else
                throw new Error(`Foreign temporary file preserved: ${entry.path}`);
        }
        if (current[i] === entry.after) {
            replace(journal.root, entry, originals[i], entry.after, journal.id);
            changed++;
        }
    }
    if (foreign.length)
        throw new Error(`Foreign mutation preserved: ${foreign.map((entry) => entry.path).join(", ")}`);
    return changed;
}
export async function repair(action, options) {
    if (!["apply", "recover", "revert"].includes(action))
        throw new Error("Unknown repair action");
    const installed = installation(options);
    const state = stateDirectory(options, installed.root);
    const oldJournal = readJournal(state, installed.root, options.recipes);
    // Validate every recipe input before creating external state, let alone runtime files.
    const initial = action === "apply" ? plan(options) : undefined;
    if (initial && !oldJournal?.phase.match(/^(applying|reverting)$/) && ["patched", "fixed"].includes(initial.state)) {
        return { ...repairStatus(options), changed: 0 };
    }
    await requireOffline(options, installed.root);
    if (action !== "apply" && !oldJournal)
        throw new Error("No repair transaction to recover or revert");
    mkdirSync(state, { recursive: true, mode: 0o700 });
    const release = lock(state, action === "recover");
    try {
        const journal = readJournal(state, installed.root, options.recipes);
        if (action !== "apply") {
            if (!journal)
                throw new Error("No repair transaction");
            if (journal.engineVersion !== installed.engineVersion || journal.aiVersion !== installed.aiVersion)
                throw new Error("Installation version changed; refusing recovery/revert");
            if ((action === "recover" && journal.phase === "applied") || ["reverted", "recovered"].includes(journal.phase))
                return repairStatus(options);
            backups(state, journal);
            // Before switching phase, validate the complete revert, including foreign mutations.
            if (action === "revert") {
                for (const entry of journal.files) {
                    const hash = hashOf(bytes(installed.root, entry.path));
                    if (hash !== entry.before && hash !== entry.after)
                        throw new Error(`Foreign mutation preserved: ${entry.path}`);
                }
            }
            await requireOffline(options, installed.root);
            const pending = { ...journal, phase: "reverting" };
            saveJournal(state, pending);
            const changed = restore(state, pending, action === "revert");
            saveJournal(state, { ...pending, phase: action === "recover" ? "recovered" : "reverted" });
            return { ...repairStatus(options), changed };
        }
        if (journal && ["applying", "reverting"].includes(journal.phase))
            throw new Error("Unfinished transaction; run repair recover first");
        const validated = plan(options);
        const changes = validated.files.filter((file) => hashOf(file.original) !== digest(file.output));
        if (!changes.length)
            return repairStatus(options);
        const id = randomUUID();
        const staging = join(state, id);
        mkdirSync(staging, { mode: 0o700 });
        for (const [i, file] of changes.entries()) {
            if (file.original !== null)
                durableWrite(join(staging, `${i}.before`), file.original);
            const staged = join(staging, `${i}.${file.path.endsWith(".cjs") ? "cjs" : "mjs"}`);
            durableWrite(staged, file.output);
            try {
                await syntaxCheck(staged);
            }
            catch (error) {
                throw new Error(`Staged syntax check failed: ${file.path}: ${message(error)}`);
            }
        }
        syncDirectory(staging);
        const pending = {
            format: 1, root: installed.root, engineVersion: installed.engineVersion, aiVersion: installed.aiVersion,
            id, phase: "applying", files: changes.map((file) => ({ path: file.path, before: hashOf(file.original), after: digest(file.output), mode: file.mode })),
        };
        // Recheck all inputs after asynchronous staging, before the first installation write.
        const rechecked = plan(options);
        if (rechecked.engineVersion !== installed.engineVersion || rechecked.aiVersion !== installed.aiVersion || rechecked.omoVersion !== installed.omoVersion || rechecked.tuiVersion !== installed.tuiVersion)
            throw new Error("Installation changed during staging");
        for (const file of changes)
            if (hashOf(bytes(installed.root, file.path)) !== hashOf(file.original))
                throw new Error(`File changed during staging: ${file.path}`);
        await requireOffline(options, installed.root);
        saveJournal(state, pending);
        try {
            await options.checkpoint?.("prepared");
            for (const [i, file] of changes.entries()) {
                replace(installed.root, pending.files[i], file.output, hashOf(file.original), id);
                await options.checkpoint?.("file", file.path);
            }
            saveJournal(state, { ...pending, phase: "applied" });
        }
        catch (error) {
            try {
                restore(state, pending, false);
                saveJournal(state, { ...pending, phase: "recovered" });
            }
            catch (rollbackError) {
                throw new Error(`${message(error)}; recovery required: ${message(rollbackError)}`);
            }
            throw error;
        }
        return { ...repairStatus(options), changed: changes.length };
    }
    finally {
        release();
    }
}
