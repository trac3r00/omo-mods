import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { extensionPackageRoot, omoCommand, resolveAgentDir } from "../shared/paths.js";
/** Local-path package entries in OmO's settings that point at some copy of omo-extension, resolved like OmO resolves them. */
export function registeredCopies(agentDir) {
    const settingsPath = join(agentDir, "settings.json");
    if (!existsSync(settingsPath))
        return [];
    const packages = JSON.parse(readFileSync(settingsPath, "utf8")).packages ?? [];
    const copies = [];
    for (const entry of packages) {
        const source = typeof entry === "string" ? entry : entry.source;
        if (!source || /^(npm|git|https?|ssh):/.test(source))
            continue;
        const path = isAbsolute(source) ? source : resolve(dirname(settingsPath), source);
        const manifest = join(path, "package.json");
        if (!existsSync(manifest))
            continue;
        try {
            if (JSON.parse(readFileSync(manifest, "utf8")).name === "omo-extension")
                copies.push(realpathSync(path));
        }
        catch {
            // Not a readable package manifest; OmO would refuse it too.
        }
    }
    return copies;
}
const USAGE = "omo-extension setup";
/**
 * Registers this installed copy with OmO (`omo install <root>`) so `npm i -g omo-extension` is the whole install
 * and `npm update -g omo-extension` updates the CLI and the extension together, in place.
 */
export async function setupOmoExtension(argv, deps) {
    if (argv.includes("--help") || argv.includes("-h")) {
        deps.write(`${USAGE}\nRegisters this installed copy with OmO (omo install <its root>) so /ext, /usage and the bundled skills load from it.\n`);
        return 0;
    }
    if (argv.length)
        throw new Error(USAGE);
    const root = realpathSync(deps.root);
    const copies = registeredCopies(deps.agentDir);
    if (copies.includes(root)) {
        deps.write(`omo-extension is already registered with OmO from ${root}.\n`);
    }
    else {
        const code = await deps.omo(["install", root]);
        if (code !== 0) {
            deps.write(`omo install ${root} exited with ${code}; the extension is not registered.\n`);
            return code;
        }
        deps.write(`Registered ${root} with OmO. Start OmO again to load it; update later with: npm update -g omo-extension\n`);
    }
    const others = copies.filter((copy) => copy !== root);
    for (const other of others) {
        deps.write(`Another copy is still registered and would load twice: ${other}\n  Remove it with: omo remove ${other}\n`);
    }
    return others.length ? 3 : 0;
}
export async function setupCommand(argv) {
    try {
        return await setupOmoExtension(argv, {
            root: extensionPackageRoot(),
            agentDir: resolveAgentDir(),
            omo: (args) => new Promise((done, fail) => {
                const { command, args: prefix } = omoCommand();
                const child = spawn(command, [...prefix, ...args], { stdio: "inherit" });
                child.on("error", fail);
                child.on("exit", (code) => done(code ?? 1));
            }),
            write: (text) => process.stdout.write(text),
        });
    }
    catch (error) {
        const missingOmo = error instanceof Error && "code" in error && error.code === "ENOENT";
        process.stderr.write(missingOmo
            ? "Setup refused: the omo command was not found (not on PATH and no omo-ai package beside this install); install OmO first.\n"
            : `Setup refused: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}
