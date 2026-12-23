import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { engineRootsFor, extensionPackageRoot, omoPackageInstall, runningStandaloneOmo } from "./paths.ts";

export type Engine = typeof import("@code-yeongyu/senpi");

let loading: Promise<Engine> | undefined;

/** The engine package's own entry: its export map, then `main`. Engines before 2026.11.30 shipped only dist/index.js. */
export function engineEntry(engineRoot: string): string {
	const legacy = join(engineRoot, "dist", "index.js");
	let manifest: unknown;
	try {
		manifest = JSON.parse(readFileSync(join(engineRoot, "package.json"), "utf8"));
	} catch {
		return legacy;
	}
	if (typeof manifest !== "object" || manifest === null) return legacy;
	const { exports, main } = manifest as { exports?: unknown; main?: unknown };
	const root = typeof exports === "object" && exports !== null && "." in exports ? (exports as Record<string, unknown>)["."] : exports;
	const conditional = typeof root === "object" && root !== null ? root as Record<string, unknown> : undefined;
	const entry = [typeof root === "string" ? root : undefined, conditional?.import, conditional?.default, main].find((value): value is string => typeof value === "string");
	return entry ? join(engineRoot, entry) : legacy;
}

export function engineEntryCandidates(root: string | undefined = omoPackageInstall()): string[] {
	return [
		...(root ? engineRootsFor(root).map(engineEntry) : []),
		engineEntry(join(extensionPackageRoot(), ".host", "senpi")),
	];
}

/** The running engine's public entry: a standalone OmO serves it to extensions by name, other installs from their files. */
export function loadEngine(): Promise<Engine> {
	loading ??= (async () => {
		if (runningStandaloneOmo()) return import("@code-yeongyu/senpi");
		const entry = engineEntryCandidates().find((path) => existsSync(path));
		if (!entry) throw new Error("could not find the OmO engine (@code-yeongyu/senpi) next to the omo command");
		return (await import(pathToFileURL(entry).href)) as Engine;
	})();
	loading.catch(() => (loading = undefined));
	return loading;
}
