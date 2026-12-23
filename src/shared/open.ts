import { spawn } from "node:child_process";
import { commandOnPath } from "./paths.ts";

/** The command that opens a URL in the user's browser; WSL without a Linux opener uses the Windows one. */
export function browserCommand(url: string, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): [string, ...string[]] {
	if (platform === "darwin") return ["open", url];
	const windows = platform === "win32" || (env.WSL_DISTRO_NAME !== undefined && !commandOnPath("xdg-open", env, platform));
	return windows ? ["rundll32.exe", "url.dll,FileProtocolHandler", url] : ["xdg-open", url];
}

/** The URL is also shown to the user, so a computer without an opener only skips this step. */
export function openInBrowser(url: string): void {
	if (process.env.OMO_MODS_NO_OPEN === "1") return;
	const [command, ...args] = browserCommand(url);
	spawn(command, args, { stdio: "ignore", detached: true }).once("error", () => undefined).unref();
}
