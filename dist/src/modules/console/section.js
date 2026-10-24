import { changeModules, readModulesConfig, writeModulesConfig } from "../../shared/modules-config.js";
import { readSetupState } from "./state.js";
function message(error) {
    return error instanceof Error ? error.message : String(error);
}
export function consoleSection(deps) {
    const state = async () => {
        const control = deps.remote?.();
        let remoteText = "";
        if (control) {
            try {
                remoteText = await control.status();
            }
            catch (error) {
                remoteText = message(error);
            }
        }
        return readSetupState({ agentDir: deps.agentDir, home: deps.home, dataDir: deps.dataDir, moduleInfo: deps.moduleInfo(), remoteText, remoteAvailable: control !== undefined });
    };
    return {
        id: "setup",
        title: "Setup",
        maxBody: 64 * 1024 * 1024,
        state,
        async action(name, body, context) {
            const local = context?.remote === false;
            switch (name) {
                case "modules": {
                    const words = Array.isArray(body.words) ? body.words.filter((w) => typeof w === "string") : [];
                    const ids = deps.moduleInfo().map((m) => m.id);
                    writeModulesConfig(deps.dataDir, changeModules(readModulesConfig(deps.dataDir), words, ids));
                    return { state: await state(), note: "Reload OmO (/mods reload) to apply" };
                }
                case "remote": {
                    const control = deps.remote?.();
                    if (!control)
                        throw new Error("remote access is not available");
                    const op = body.op;
                    if (op === "status")
                        return { text: await control.status() };
                    if (op !== "on" && op !== "off")
                        throw new Error("op must be on, off or status");
                    if (!local)
                        throw new Error("Turn the tailnet console on or off from this Mac");
                    return { text: await (op === "on" ? control.on() : control.off()) };
                }
                case "export-setup": {
                    const withCredentials = body.withCredentials === true;
                    if (withCredentials && !local)
                        throw new Error("Credentials are only exported on this Mac (localhost)");
                    if (!deps.exportSetup)
                        throw new Error("setup export is not available");
                    const result = await deps.exportSetup({ withCredentials });
                    return { filename: result.filename, base64: result.data.toString("base64"), bytes: result.data.length, files: result.files };
                }
                case "import-setup": {
                    if (!local)
                        throw new Error("Setup import is only allowed on this Mac (localhost)");
                    if (!deps.importSetup)
                        throw new Error("setup import is not available");
                    if (typeof body.base64 !== "string" || body.base64 === "")
                        throw new Error("base64 is required");
                    return deps.importSetup(Buffer.from(body.base64, "base64"), { dryRun: body.dryRun === true, withCredentials: body.withCredentials === true });
                }
                default:
                    throw new Error(`unknown action ${name}`);
            }
        },
    };
}
