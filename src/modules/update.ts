import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { runWindowsInstaller } from "../shared/windows-installer.ts";

export interface UpdateDeps {
	root: string;
	version(root: string): string;
	/** Runs the GitHub installer for omo-mods only. */
	gitUpdate(root: string): Promise<{ code: number; output: string }>;
	reload(): Promise<void>;
	notify(text: string, level: "info" | "warning" | "error"): void;
}

/** install.sh updates only a git checkout and leaves anything else as it is; install.ps1 also updates a plain copy. */
export function isGitCheckout(root: string): boolean {
	return existsSync(join(root, ".git"));
}

export async function updateExtension(deps: UpdateDeps, platform: NodeJS.Platform = process.platform): Promise<void> {
	if (platform !== "win32" && !isGitCheckout(deps.root)) {
		deps.notify(`omo-mods at ${deps.root} is not a git checkout; run install.sh again to update it, then /mods reload. Reloading now`, "info");
	} else {
		const before = deps.version(deps.root);
		const result = await deps.gitUpdate(deps.root);
		if (result.code !== 0) {
			deps.notify(`Updating ${deps.root} failed (exit ${result.code}); nothing was reloaded.\n${result.output.trim().slice(-400)}`, "error");
			return;
		}
		const after = deps.version(deps.root);
		deps.notify(after === before ? `omo-mods ${before} is already current; reloading` : `omo-mods ${before} -> ${after}; reloading`, "info");
	}
	await deps.reload();
}

export function packageVersion(root: string): string {
	return (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }).version;
}

const run = promisify(execFile);

/** Download completely before executing, so a failed curl cannot run a partial installer. */
export async function gitUpdateCheckout(root: string, execute: (command: string, args: string[], options: { timeout: number }) => Promise<{ stdout: string; stderr: string }> = run): Promise<{ code: number; output: string }> {
	let output = "";
	try {
		if (process.platform === "win32") return await runWindowsInstaller(["--dir", root], false);
		const result = await execute("bash", ["-c",
			'headers=(); if command -v gh >/dev/null 2>&1 && token=$(gh auth token 2>/dev/null); then headers=(-H "Authorization: Bearer $token"); fi; installer=$(curl -fsSL --connect-timeout 15 --max-time 120 "${headers[@]}" https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh) && bash -c "$installer" -- --dir "$1"',
			"omo-mods-update", root,
		], { timeout: 300_000 });
		output += result.stdout + result.stderr;
		return { code: 0, output };
	} catch (error) {
		const failure = error as { code?: number | string; stdout?: string; stderr?: string; message: string };
		return { code: typeof failure.code === "number" ? failure.code : 1, output: `${output}${failure.stdout ?? ""}${failure.stderr ?? failure.message}` };
	}
}
