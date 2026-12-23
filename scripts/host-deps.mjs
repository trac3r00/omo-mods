// The engine's type-only dependencies, linked beside .host/senpi so tsconfig `paths` find them
// whether the install nests them (senpi/node_modules, OmO <= 5.1.0) or hoists them beside the
// engine (bun global and npm installs of OmO 5.1.4).
import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";

export const HOST_DEPS = ["@earendil-works/pi-tui", "@earendil-works/pi-ai", "typebox"];

/** Node's lookup from inside the engine: its own node_modules, then each parent's. */
function resolveFrom(engineDir, name) {
	for (let dir = engineDir; ; dir = dirname(dir)) {
		const candidate = join(dir, "node_modules", name);
		if (existsSync(join(candidate, "package.json"))) return candidate;
		if (dirname(dir) === dir) return undefined;
	}
}

/**
 * Points .host/deps/<name> at the engine's copy of each dependency; returns the names it could not find. TypeScript
 * looks up the engine's own imports from .host/senpi, so .host/node_modules leads to where an install hoisted them.
 */
export function linkHostDeps(engineDir, hostDir) {
	const missing = [];
	const modules = join(hostDir, "node_modules");
	rmSync(modules, { force: true });
	const agentCore = resolveFrom(engineDir, "@earendil-works/pi-agent-core");
	if (agentCore) {
		mkdirSync(hostDir, { recursive: true });
		symlinkSync(dirname(dirname(agentCore)), modules, "junction");
	}
	for (const name of HOST_DEPS) {
		const link = join(hostDir, "deps", name);
		rmSync(link, { force: true });
		const target = resolveFrom(engineDir, name);
		if (!target) {
			missing.push(name);
			continue;
		}
		mkdirSync(dirname(link), { recursive: true });
		symlinkSync(target, link, "junction");
	}
	return missing;
}
