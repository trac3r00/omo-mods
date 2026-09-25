import { RECIPES } from "./catalog.js";
import { locateRepairEngine, MAINTENANCE_NOTICE, repair, repairStatus } from "./engine.js";
/** Safe for startup: reads reviewed runtime files and transaction metadata only. */
export function startupRepairStatus(engineRoot) {
    try {
        return repairStatus({ engineRoot: engineRoot ?? locateRepairEngine(), recipes: RECIPES });
    }
    catch (error) {
        return { engineRoot: engineRoot ?? "unresolved", state: "unsupported", changed: 0, detail: error instanceof Error ? error.message : String(error) };
    }
}
export async function repairCommand(argv) {
    const usage = "omo-extension repair status|apply|recover|revert [--engine-root PATH]";
    try {
        const [action, flag, root, ...extra] = argv;
        if (!action || !["status", "apply", "recover", "revert"].includes(action)
            || (flag !== undefined && (flag !== "--engine-root" || !root || root.startsWith("--")))
            || extra.length)
            throw new Error(usage);
        const engineRoot = root ?? locateRepairEngine();
        process.stdout.write(`${MAINTENANCE_NOTICE}\n`);
        const options = { engineRoot, recipes: RECIPES };
        const result = action === "status" ? repairStatus(options) : await repair(action, options);
        process.stdout.write(`${result.state}: ${result.engineRoot}\n${result.detail}\nChanged files: ${result.changed}\n`);
        return result.state === "unsupported" || result.state === "recovery-needed" ? 2 : 0;
    }
    catch (error) {
        process.stderr.write(`Repair refused: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}
