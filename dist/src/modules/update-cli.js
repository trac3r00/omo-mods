import { spawn } from "node:child_process";
import { extensionPackageRoot } from "../shared/paths.js";
const INSTALL_URL = "https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh";
export async function updateCommand(argv) {
    if (argv.includes("--help") || argv.includes("-h")) {
        process.stdout.write(`omo-mods update [--ref BRANCH|TAG] [--dir PATH] [--repo OWNER/NAME|URL|PATH]\nRuns the public install.sh via curl and bash, updating this checkout by default.\nInstaller: ${INSTALL_URL}\nRestart OmO or /reload afterward.\n`);
        return 0;
    }
    for (let index = 0; index < argv.length; index += 2) {
        if (!["--ref", "--dir", "--repo"].includes(argv[index] ?? "") || !argv[index + 1]) {
            process.stderr.write("usage: omo-mods update [--ref BRANCH|TAG] [--dir PATH] [--repo OWNER/NAME|URL|PATH]\n");
            return 2;
        }
    }
    try {
        return await new Promise((done, fail) => {
            const child = spawn("bash", [
                "-o", "pipefail", "-c",
                `curl -fsSL ${INSTALL_URL} | bash -s -- "$@"`,
                "omo-mods update", ...argv,
            ], {
                stdio: "inherit",
                env: { ...process.env, OMO_MODS_DIR: process.env.OMO_MODS_DIR ?? extensionPackageRoot() },
            });
            child.once("error", fail);
            child.once("exit", (code) => done(code ?? 1));
        });
    }
    catch (error) {
        process.stderr.write(`Update failed: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}
