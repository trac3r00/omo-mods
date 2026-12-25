import { readFileSync } from "node:fs";

/** The installed mods each get their own copy of the shared omo-session modules in their sandbox. */
export function panelSource(file: string): string {
	const source = (path: string) => readFileSync(new URL(`../herdr-app/mods/${path}`, import.meta.url), "utf8");
	const strip = (text: string) => text.replace(/^import [\s\S]*? from .*;\n/gm, "").replace(/^export (default )?/gm, "");
	const main = source(file);
	const shared = ["remote.js", "watch.js", "claude.js", "dashboard.js"].filter(name => main.includes(`from "./${name}"`));
	return shared.map(name => `${strip(source(`omo-session/${name}`))}\n`).join("") + strip(main);
}
