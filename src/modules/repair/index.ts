import { locateRepairEngine, MAINTENANCE_NOTICE, recipesCanApply, repair, repairStatus, type RepairStatus } from "./engine.ts";

/** Engine builds with a reviewed recipe in catalog.ts. A session on any other build never loads the recipes (about 715 KB of source). */
export const REVIEWED_ENGINES: readonly string[] = ["2026.10.10-6", "2026.10.10-10", "2026.10.23-1", "2026.10.27-1", "2026.11.30-3", "2026.12.6"];

const startupStatuses = new Map<string, Promise<RepairStatus>>();

async function readStartupStatus(engineRoot?: string): Promise<RepairStatus> {
	try {
		const root = engineRoot ?? locateRepairEngine();
		const recipes = recipesCanApply(root, REVIEWED_ENGINES) ? (await import("./catalog.ts")).RECIPES : [];
		return repairStatus({ engineRoot: root, recipes });
	} catch (error) {
		return { engineRoot: engineRoot ?? "unresolved", state: "unsupported", changed: 0, detail: error instanceof Error ? error.message : String(error) };
	}
}

/** Safe for startup: reads reviewed runtime files and transaction metadata only. Repairs are applied offline, so one read per process is current. */
export function startupRepairStatus(engineRoot?: string): Promise<RepairStatus> {
	const key = engineRoot ?? "";
	let status = startupStatuses.get(key);
	if (!status) startupStatuses.set(key, status = readStartupStatus(engineRoot));
	return status;
}

export async function repairCommand(argv: readonly string[]): Promise<number> {
	const usage = "omo-mods repair status|apply|recover|revert [--engine-root PATH]";
	try {
		const [action, flag, root, ...extra] = argv;
		if (!action || !["status", "apply", "recover", "revert"].includes(action)
			|| (flag !== undefined && (flag !== "--engine-root" || !root || root.startsWith("--")))
			|| extra.length) throw new Error(usage);
		const engineRoot = root ?? locateRepairEngine();
		process.stdout.write(`${MAINTENANCE_NOTICE}\n`);
		const options = { engineRoot, recipes: (await import("./catalog.ts")).RECIPES };
		const result = action === "status" ? repairStatus(options) : await repair(action as "apply" | "recover" | "revert", options);
		process.stdout.write(`${result.state}: ${result.engineRoot}\nCoverage: ${result.scope ?? "unverified"}\n${result.detail}\nChanged files: ${result.changed}\n`);
		return result.state === "unsupported" || result.state === "recovery-needed" ? 2 : 0;
	} catch (error) {
		process.stderr.write(`Repair refused: ${error instanceof Error ? error.message : String(error)}\n`);
		return 1;
	}
}
