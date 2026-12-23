import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const MAC_ONLY = /osascript|pbcopy|pbpaste|launchctl|pmset|memory_pressure|\/usr\/bin\/(?:open|security|say|mdfind)|["']open["'],? *\[|Library["'/, ]+(?:Application Support|LaunchAgents|Keychains)|\.app\/Contents|["']Contents["'], *["']MacOS|sw_vers|\bsips\b|qlmanage|screencapture|x-apple/;
const WINDOWS = /win32|windows|powershell/i;
const LINUX = /linux|xdg-|\/proc\/|systemctl|notify-send|WAYLAND/i;

/** Code that has nothing to do on another system, and why. Everything else must name what Windows and Linux do instead. */
const MAC_BY_NATURE: Readonly<Record<string, string>> = {
	"herdr-app/mods/omo-machines/main.js": "opens the macOS privacy settings of a Mac",
	"skills/mac-apps/scripts/": "scripts apps that exist only on macOS",
	"skills/moffice/scripts/_macos.py": "the macOS half; _windows.py is the other",
	"src/modules/aside/": "Aside runs on macOS and Windows and has no Linux version; its engine's folder is known only on macOS",
	"src/modules/bots/adapters.ts": "the bundle check is for Macs; appProbe names the others",
	"src/modules/herdr/freeze.ts": "the frozen window is a bug of terminal Herdr 0.9.1 on macOS",
	"src/modules/herdr/runtime.ts": "reads the sockets of that same frozen window",
	"src/modules/messaging/keychain.ts": "the Keychain half; secret-store.mjs is the other",
	"src/modules/usage/claude-cli-token.ts": "Claude Code uses the Keychain only on macOS and a file elsewhere",
};

function sources(folder: string): string[] {
	return readdirSync(join(root, folder), { withFileTypes: true, recursive: true })
		.filter((entry) => entry.isFile() && /\.(?:ts|js|mjs|py|sh)$/.test(entry.name))
		.map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1).replaceAll("\\", "/"))
		.filter((path) => !/(?:^|\/)(?:test|tests|recipes|node_modules)\//.test(path));
}

const macOnly = ["src", "scripts", "herdr-app", "skills"].flatMap(sources)
	.map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }))
	.filter(({ text }) => MAC_ONLY.test(text));
const covers = (entry: string, path: string): boolean => entry.endsWith("/") ? path.startsWith(entry) : path === entry;

test("code that starts a macOS program also says what Windows and Linux do", () => {
	const missing = macOnly
		.filter(({ path, text }) => !(WINDOWS.test(text) && LINUX.test(text)) && !Object.keys(MAC_BY_NATURE).some((entry) => covers(entry, path)))
		.map(({ path }) => path);
	expect(missing, "add the Windows and Linux branches (src/shared/{open,desktop-notify,shell,process-table}.ts and secret-store.mjs own the common ones), or name the external reason in MAC_BY_NATURE").toEqual([]);
});

test("every macOS exception still applies", () => {
	expect(Object.keys(MAC_BY_NATURE).filter((entry) => !existsSync(join(root, entry)) || !macOnly.some(({ path }) => covers(entry, path)))).toEqual([]);
});
