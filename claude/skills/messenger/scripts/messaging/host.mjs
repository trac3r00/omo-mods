import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runProcess } from "./process.mjs";
import { MessagingError } from "./types.mjs";

/** A single literal argument for a POSIX shell. */
export function shellQuote(text) {
	return `'${text.replace(/'/g, `'\\''`)}'`;
}

/** How to run this program again, for every line the user or agent copies. */
export const CLI = `node ${shellQuote(fileURLToPath(new URL("../messenger.mjs", import.meta.url)))}`;

export function stateDir(env = process.env) {
	return join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "mods");
}

export function onPath(program, env = process.env) {
	return (env.PATH ?? "").split(delimiter).filter(Boolean).map((dir) => join(dir, program)).find((path) => existsSync(path));
}

export async function openURL(url) {
	if (process.platform === "darwin") {
		const result = await runProcess({ command: "/usr/bin/open", args: [url] });
		if (result.code !== 0) throw new MessagingError("open", "Slack desktop could not open that deep link.");
		return;
	}
	// WSL without a Linux opener uses the Windows one.
	const windows = process.platform === "win32" || (process.env.WSL_DISTRO_NAME !== undefined && !onPath("xdg-open"));
	const [command, args] = windows ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
	// The URL is also printed, so a computer without an opener only skips this step.
	spawn(command, args, { stdio: "ignore", detached: true }).once("error", () => undefined).unref();
}
