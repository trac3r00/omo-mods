import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const tools = join(homedir(), ".omo", "tools");
export const engines = {
	"tla-ts": { npm: "tla", legacy: "tla-0.0.22", module: "tla", entry: "dist/cli.js" },
	"react-tla": { npm: "@0no-co/react-tla", legacy: "react-tla-0.0.1", module: "node_modules/@0no-co/react-tla", entry: "src/api.mjs" },
} as const;
export type Engine = keyof typeof engines;

export function engineName(input: string): Engine {
	const id = input.toLowerCase();
	if (!Object.hasOwn(engines, id)) throw new Error(`Expected one of: ${Object.keys(engines).join(", ")}`);
	return id as Engine;
}

export function engineHome(id: Engine, base = tools) {
	return join(base, "unified-tla", id);
}

export function installation(id: Engine, base = tools, candidate?: string) {
	const spec = engines[id];
	const link = join(engineHome(id, base), "current");
	const active = candidate ?? (lstatSync(link, { throwIfNoEntry: false }) ? realpathSync(link) : undefined);
	const dir = active ? join(active, "node_modules", spec.npm) : join(base, spec.legacy, spec.module);
	const node = join(active ?? join(base, engines["tla-ts"].legacy), "node");
	return { dir, node, entry: join(dir, spec.entry), active };
}
