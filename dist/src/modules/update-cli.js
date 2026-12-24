import { spawn } from "node:child_process";
import { extensionPackageRoot } from "../shared/paths.js";
import { runWindowsInstaller } from "../shared/windows-installer.js";
const INSTALL_URL = "https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh";
const INSTALL_API = "repos/trac3r00/omo-mods/contents/install.sh?ref=main";
/**
 * Fetches install.sh through a signed-in gh, whose request limit is higher, else
 * with GITHUB_TOKEN, else anonymously (a public fork), and run it only after the whole file has arrived.
 */
export const INSTALL_SCRIPT = [
    "set -eu",
    "installer=",
    "if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then",
    `  installer=$(gh api -H 'Accept: application/vnd.github.raw' '${INSTALL_API}') || installer=`,
    "fi",
    'if [ -z "$installer" ] && [ -n "${GITHUB_TOKEN:-}" ]; then',
    `  installer=$(curl -fsSL --connect-timeout 15 --max-time 120 -H "Authorization: Bearer $GITHUB_TOKEN" '${INSTALL_URL}') || installer=`,
    "fi",
    'if [ -z "$installer" ]; then',
    `  installer=$(curl -fsSL --connect-timeout 15 --max-time 120 '${INSTALL_URL}') || { echo "omo-mods update: could not download install.sh from GitHub; try again later" >&2; exit 1; }`,
    "fi",
    'printf \'%s\\n\' "$installer" | sh -s -- "$@"',
].join("\n");
export async function updateCommand(argv) {
    if (argv.includes("--help") || argv.includes("-h")) {
        process.stdout.write(`omo-mods update [--ref BRANCH|TAG] [--dir PATH] [--repo OWNER/NAME|URL|PATH]\nDownloads install.sh (install.ps1 on Windows) from GitHub and runs it, updating this copy by default.\nInstaller: ${INSTALL_URL}\nRestart OmO or /reload afterward.\n`);
        return 0;
    }
    for (let index = 0; index < argv.length; index += 2) {
        if (!["--ref", "--dir", "--repo"].includes(argv[index] ?? "") || !argv[index + 1]) {
            process.stderr.write("usage: omo-mods update [--ref BRANCH|TAG] [--dir PATH] [--repo OWNER/NAME|URL|PATH]\n");
            return 2;
        }
    }
    try {
        if (process.platform === "win32") {
            const dir = argv.includes("--dir") ? [] : ["--dir", process.env.OMO_MODS_DIR ?? extensionPackageRoot()];
            return (await runWindowsInstaller([...argv, ...dir], true)).code;
        }
        return await new Promise((done, fail) => {
            const child = spawn("sh", ["-c", INSTALL_SCRIPT, "omo-mods update", ...argv], {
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
