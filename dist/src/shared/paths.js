import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
export function resolveAgentDir() {
    return process.env.OMO_CODING_AGENT_DIR ?? process.env.SENPI_CODING_AGENT_DIR ?? join(homedir(), ".omo", "agent");
}
/** OmO's shared session host runs this extension for every session it serves, and reports those sessions as `tui`; only its arguments tell it apart from a terminal. */
export function isSessionHost(argv = process.argv) {
    const mode = argv.indexOf("--mode");
    return argv.includes("--multi-session") || (mode !== -1 && argv[mode + 1] === "rpc");
}
export function extensionDataDir(agentDir) {
    return join(agentDir, "omo-extension");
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
export function omoAiRoot() {
    if (process.env.OMO_AI_ROOT)
        return process.env.OMO_AI_ROOT;
    const entries = [process.argv[1]];
    try {
        entries.push(execFileSync("sh", ["-c", "command -v omo"], { encoding: "utf8" }).trim());
    }
    catch {
        // omo not on PATH; argv may still identify the host.
    }
    for (const entry of entries) {
        if (!entry || !existsSync(entry))
            continue;
        const root = packageRootNamed(dirname(realpathSync(entry)), "omo-ai");
        if (root)
            return root;
    }
    return undefined;
}
export function extensionPackageRoot() {
    const dir = dirname(fileURLToPath(import.meta.url));
    return packageRootNamed(dir, "omo-extension") ?? join(dir, "..", "..");
}
export function omoCommand() {
    const root = omoAiRoot();
    const bin = root ? join(root, "bin", "omo.js") : undefined;
    return bin && existsSync(bin) ? { command: process.execPath, args: [bin] } : { command: "omo", args: [] };
}
