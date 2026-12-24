import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { releasedFile } from "./github.js";
/** Runs the current install.ps1 with install.sh's flags; `show` prints to this terminal instead of returning the output. */
export async function runWindowsInstaller(flags, show) {
    const script = await releasedFile("install.ps1");
    const folder = mkdtempSync(join(tmpdir(), "omo-mods-install-"));
    try {
        const file = join(folder, "install.ps1");
        writeFileSync(file, script);
        // slop-ok: Windows PowerShell cannot load the module folders PowerShell 7 leaves in PSModulePath.
        const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "psmodulepath"));
        return await new Promise((done, fail) => {
            const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file, ...flags.map((flag) => flag.replace(/^--(?=(?:ref|dir|repo)$)/, "-"))], {
                env, stdio: show ? "inherit" : ["ignore", "pipe", "pipe"], windowsHide: !show, timeout: 600_000,
            });
            let output = "";
            for (const stream of [child.stdout, child.stderr])
                stream?.on("data", (chunk) => { output += String(chunk); });
            child.once("error", fail);
            child.once("close", (code) => done({ code: code ?? 1, output }));
        });
    }
    finally {
        rmSync(folder, { recursive: true, force: true });
    }
}
