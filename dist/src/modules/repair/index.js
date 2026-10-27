import { RECIPES } from "./catalog.js";
import { locateRepairEngine, MAINTENANCE_NOTICE, repair, repairStatus } from "./engine.js";
const startupStatuses = new Map();
/** Safe for startup: reads reviewed runtime files and transaction metadata only. Repairs are applied offline, so one read per process is current. */
export function startupRepairStatus(engineRoot) {
    const key = engineRoot ?? "";
    const cached = startupStatuses.get(key);
    if (cached)
        return cached;
    let status;
    try {
        status = repairStatus({ engineRoot: engineRoot ?? locateRepairEngine(), recipes: RECIPES });
    }
    catch (error) {
        status = { engineRoot: engineRoot ?? "unresolved", state: "unsupported", changed: 0, detail: error instanceof Error ? error.message : String(error) };
    }
    startupStatuses.set(key, status);
    return status;
}
export async function repairCommand(argv) {
    const usage = "omo-mods repair status|apply|recover|revert [--engine-root PATH]";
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
        process.stdout.write(`${result.state}: ${result.engineRoot}\nCoverage: ${result.scope ?? "unverified"}\n${result.detail}\nChanged files: ${result.changed}\n`);
        return result.state === "unsupported" || result.state === "recovery-needed" ? 2 : 0;
    }
    catch (error) {
        process.stderr.write(`Repair refused: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
}
