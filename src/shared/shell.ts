import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { commandOnPath } from "./paths.ts";

/** A single literal argument for a POSIX shell. */
export function shellQuote(text: string): string {
	return `'${text.replace(/'/g, `'\\''`)}'`;
}

/** The same for a path on another host, where a leading `~` still means that host's home. */
export function quoteRemotePath(path: string): string {
	return path === "~" ? '"$HOME"' : path.startsWith("~/") ? `"$HOME"/${shellQuote(path.slice(2))}` : shellQuote(path);
}

/** A single literal argument for PowerShell, which also closes a string at a typographic single quote. */
export function powershellQuote(text: string): string {
	return `'${text.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
}

/**
 * The program that runs omo-mods' own shell scripts. Windows gets the Git Bash OmO uses; `bash` on its PATH is
 * usually WSL, a separate Linux system that has neither this OmO nor these paths.
 */
export function posixShell(name: "sh" | "bash", env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
	if (platform !== "win32") return name;
	const git = commandOnPath("git", env, platform);
	const homes = [
		...(git ? [join(dirname(git), ".."), join(dirname(git), "..", "..")] : []),
		...[env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA && join(env.LOCALAPPDATA, "Programs")].flatMap((dir) => (dir ? [join(dir, "Git")] : [])),
	];
	const found = [env.SENPI_GIT_BASH_PATH, ...homes.map((home) => join(home, "bin", "bash.exe"))].find((path) => path && existsSync(path));
	if (!found) throw new Error("Git for Windows is required for this (it brings Git Bash). Install it with: winget install --id Git.Git -e");
	return found;
}

/** A line that runs a POSIX command in the shell a new terminal starts: sh-compatible, or PowerShell on Windows. */
export function posixCommandLine(command: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
	if (platform !== "win32") return command;
	const encoded = Buffer.from(command).toString("base64");
	return `& ${powershellQuote(posixShell("bash", env, platform))} -c '. <(echo ${encoded} | base64 -d)'`;
}

/** npm's argv. Windows starts npm's own script with node: npm.cmd needs cmd.exe, which splits an argument such as `C:\R&D` at the `&`. */
export function npmCommand(args: readonly string[], platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): [string, ...string[]] {
	if (platform !== "win32") return ["npm", ...args];
	const shim = commandOnPath("npm", env, platform);
	const node = commandOnPath("node", env, platform);
	const script = shim && join(dirname(shim), "node_modules", "npm", "bin", "npm-cli.js");
	return node && script && existsSync(script) ? [node, script, ...args] : ["npm", ...args];
}

/** A path typed into a shell, as this computer's file functions read it: Git Bash writes `C:\x` as `/c/x`. */
export function typedPath(path: string, platform: NodeJS.Platform = process.platform): string {
	const plain = path.replace(/^(["'])(.*)\1$/, "$2");
	return platform === "win32" ? plain.replace(/^\/([a-z])(?=\/|$)/i, "$1:") : plain;
}
