import { readFileSync } from "node:fs";

/** The installed mods each get their own copy of the transport in their sandbox. */
export function panelSource(file: string): string {
	const source = (path: string) => readFileSync(new URL(`../herdr-app/mods/${path}`, import.meta.url), "utf8");
	const strip = (text: string) => text.replace(/^import [\s\S]*? from .*;\n/gm, "").replace(/^export (default )?/gm, "");
	const main = source(file);
	return (main.includes('from "./remote.js"') ? `${strip(source("omo-session/remote.js"))}\n` : "")
		+ (main.includes('from "./dashboard.js"') ? `${strip(source("omo-session/dashboard.js"))}\n` : "") + strip(main);
}
