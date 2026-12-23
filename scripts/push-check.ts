#!/usr/bin/env bun
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
for (const key of Object.keys(process.env)) if (/^GIT_(?!CONFIG|SSH)/.test(key)) delete process.env[key];
const git = (...args: string[]) => spawnSync("git", ["--git-dir=.git", "--work-tree=.", ...args], { cwd: root, encoding: "utf8" });

/** The commits a push sends: Git's pre-push lines are "local ref, local id, remote ref, remote id", with a zero id for a deletion. */
export function outgoingCommits(lines: string): string[] {
	return [...new Set(lines.split("\n").map((line) => line.trim().split(/\s+/)[1] ?? "").filter((id) => /^[0-9a-f]{40,64}$/.test(id) && !/^0+$/.test(id)))];
}

function ci(folder: string): boolean {
	return spawnSync(process.execPath, ["scripts/ci.ts"], { cwd: folder, stdio: ["ignore", "inherit", "inherit"] }).status === 0;
}

/** A commit is checked as it will arrive: in this folder only when the folder holds exactly that commit, else in a checkout of its own. */
function checkCommit(id: string): boolean {
	const commit = git("rev-parse", "--verify", `${id}^{commit}`).stdout.trim();
	if (!commit) throw new Error(`${id} is not a commit`);
	if (commit === git("rev-parse", "HEAD").stdout.trim() && git("status", "--porcelain", "--untracked-files=all").stdout.trim() === "") return ci(root);
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "omo-push-")));
	const checkout = join(folder, "omo-mods");
	try {
		process.stdout.write(`Checking ${commit.slice(0, 9)} in its own folder, because this one holds something else.\n`);
		const added = git("worktree", "add", "--detach", checkout, commit);
		if (added.status !== 0) throw new Error(added.stderr.trim());
		for (const name of ["node_modules", ".host"]) if (existsSync(join(root, name)) && !readdirSync(checkout).includes(name)) symlinkSync(join(root, name), join(checkout, name), "junction");
		if (!existsSync(join(checkout, "scripts", "platforms.ts"))) throw new Error(`${commit.slice(0, 9)} is older than the check on macOS, Windows and Linux; rebase it first`);
		return ci(checkout);
	} finally {
		for (const name of ["node_modules", ".host"]) rmSync(join(checkout, name), { force: true });
		git("worktree", "remove", "--force", checkout);
		rmSync(folder, { recursive: true, force: true });
	}
}

if (import.meta.main) {
	try {
		process.exit(outgoingCommits(await Bun.stdin.text()).every(checkCommit) ? 0 : 1);
	} catch (error) {
		process.stderr.write(`push check: ${error instanceof Error ? error.message : String(error)}\n`);
		process.exit(1);
	}
}
