import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

export interface UpdateDeps {
	root: string;
	version(root: string): string;
	/** Fast-forwards the git checkout at `root` and refreshes its runtime dependencies. */
	gitUpdate(root: string): Promise<{ code: number; output: string }>;
	reload(): Promise<void>;
	notify(text: string, level: "info" | "warning" | "error"): void;
}

/** install.sh installs a git checkout; only those are updated in place. Anything else is reloaded as it is. */
export function isGitCheckout(root: string): boolean {
	return existsSync(join(root, ".git"));
}

export async function updateExtension(deps: UpdateDeps): Promise<void> {
	if (!isGitCheckout(deps.root)) {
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

/** `git pull --ff-only`, then `bun install --production` (npm when bun is missing) for the one runtime dependency. */
export async function gitUpdateCheckout(root: string): Promise<{ code: number; output: string }> {
	let output = "";
	try {
		const pull = await run("git", ["-C", root, "pull", "--ff-only", "--quiet"], { timeout: 120_000 });
		output += pull.stdout + pull.stderr;
		try {
			const deps = await run("bun", ["install", "--production", "--frozen-lockfile"], { cwd: root, timeout: 180_000 });
			output += deps.stdout + deps.stderr;
		} catch (error) {
			if ((error as { code?: unknown }).code !== "ENOENT") throw error;
			const deps = await run("npm", ["install", "--omit=dev", "--no-audit", "--no-fund"], { cwd: root, timeout: 180_000 });
			output += deps.stdout + deps.stderr;
		}
		return { code: 0, output };
	} catch (error) {
		const failure = error as { code?: number | string; stdout?: string; stderr?: string; message: string };
		return { code: typeof failure.code === "number" ? failure.code : 1, output: `${output}${failure.stdout ?? ""}${failure.stderr ?? failure.message}` };
	}
}
