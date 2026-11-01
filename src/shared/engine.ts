import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { engineRootsFor, extensionPackageRoot, omoAiRoot } from "./paths.ts";

export type Engine = typeof import("@code-yeongyu/senpi");

let loading: Promise<Engine> | undefined;

export function engineEntryCandidates(root: string | undefined = omoAiRoot()): string[] {
	return [
		...(root ? engineRootsFor(root).map((engine) => join(engine, "dist", "index.js")) : []),
		join(extensionPackageRoot(), ".host", "senpi", "dist", "index.js"),
	];
}

/** The installed OmO engine's public entry, imported at runtime; the extension itself only carries its types. */
export function loadEngine(): Promise<Engine> {
	loading ??= (async () => {
		const entry = engineEntryCandidates().find((path) => existsSync(path));
		if (!entry) throw new Error("could not find the OmO engine (@code-yeongyu/senpi) next to the omo command");
		return (await import(pathToFileURL(entry).href)) as Engine;
	})();
	loading.catch(() => (loading = undefined));
	return loading;
}
