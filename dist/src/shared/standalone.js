import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import { isRecord } from "./data.js";
import { resolveOmoHome } from "./paths.js";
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
/** The compiled OmO that `omo` on PATH starts; undefined when that is an npm or Bun package, or nothing. */
export function standaloneInstall(env = process.env, platform = process.platform) {
    const command = commandOnPath("omo", env, platform);
    const receipt = join(resolveOmoHome(env), "install.json");
    if (!command || !existsSync(receipt))
        return undefined;
    try {
        const value = JSON.parse(readFileSync(receipt, "utf8"));
        if (!isRecord(value) || value.method !== "standalone" || typeof value.version !== "string" || typeof value.binPath !== "string")
            return undefined;
        return realpathSync(value.binPath) === realpathSync(command) ? { command, version: value.version } : undefined;
    }
    catch {
        return undefined;
    }
}
