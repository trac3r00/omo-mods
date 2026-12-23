import { locateRepairEngine, MAINTENANCE_NOTICE, recipeVersions, repair, repairStatus, type RepairStatus } from "./engine.ts";
import type { RepairRecipe } from "./types.ts";
import { installedStandaloneOmo, runningStandaloneOmo } from "../../shared/paths.ts";
import { STANDALONE_REPAIR } from "../guard/standalone.ts";

/** One loader per reviewed engine build, in catalog.ts order, so startup and the repair CLI import only the builds they need. */
const RECIPE_LOADERS: Readonly<Record<string, () => Promise<RepairRecipe>>> = {
	"2026.10.10-6": async () => (await import("./recipes/2026.10.10-6.ts")).recipe,
	"2026.10.10-10": async () => (await import("./recipes/2026.10.10-10.ts")).recipe,
	"2026.10.23-1": async () => (await import("./recipes/2026.10.23-1.ts")).recipe,
	"2026.10.27-1": async () => (await import("./recipes/2026.10.27-1.ts")).recipe,
	"2026.11.30-3": async () => (await import("./recipes/2026.11.30-3.ts")).recipe,
	"2026.12.6": async () => (await import("./recipes/2026.12.6.ts")).recipe,
	"2026.12.9": async () => (await import("./recipes/2026.12.9.ts")).recipe,
};

/** Engine builds with a reviewed recipe. */
export const REVIEWED_ENGINES: readonly string[] = Object.keys(RECIPE_LOADERS);

/** The reviewed recipes this installation can use; repairStatus and repair answer with them exactly as with the full catalog. */
export function loadRecipes(engineRoot: string, stateRoot?: string): Promise<RepairRecipe[]> {
	return Promise.all(recipeVersions(engineRoot, stateRoot).flatMap((version) => Object.hasOwn(RECIPE_LOADERS, version) ? [RECIPE_LOADERS[version]!()] : []));
}

const startupStatuses = new Map<string, Promise<RepairStatus>>();

async function readStartupStatus(engineRoot?: string): Promise<RepairStatus> {
	const standalone = engineRoot ? undefined : runningStandaloneOmo();
	if (standalone) return { engineRoot: standalone.root, state: "unsupported", changed: 0, detail: STANDALONE_REPAIR };
	try {
		const root = engineRoot ?? locateRepairEngine();
		return repairStatus({ engineRoot: root, recipes: await loadRecipes(root) });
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
		const standalone = root || process.env.OMO_MODS_ENGINE_ROOT ? undefined : installedStandaloneOmo();
		if (standalone) {
			process.stdout.write(`OmO ${standalone.version} is one compiled binary, which runtime repairs cannot change. For an npm or Bun install, pass --engine-root PATH.\n`);
			return action === "status" ? 0 : 1;
		}
		const engineRoot = root ?? locateRepairEngine();
		process.stdout.write(`${MAINTENANCE_NOTICE}\n`);
		const options = { engineRoot, recipes: await loadRecipes(engineRoot) };
		const result = action === "status" ? repairStatus(options) : await repair(action as "apply" | "recover" | "revert", options);
		process.stdout.write(`${result.state}: ${result.engineRoot}\nCoverage: ${result.scope ?? "unverified"}\n${result.detail}\nChanged files: ${result.changed}\n`);
		return result.state === "unsupported" || result.state === "recovery-needed" ? 2 : 0;
	} catch (error) {
		process.stderr.write(`Repair refused: ${error instanceof Error ? error.message : String(error)}\n`);
		return 1;
	}
}
