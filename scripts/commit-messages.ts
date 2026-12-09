#!/usr/bin/env bun
// Fails when a commit not yet on the upstream branch (or origin/main when there is none) breaks the
// `type(scope): summary` subject format. Merge commits are exempt. Run by scripts/ci.ts.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

export function badSubjects(subjects: string[]): string[] {
	return subjects.filter((subject) => !/^Merge /.test(subject) && !/^(?:feat|fix|docs|chore|refactor|perf|test|build|ci|style|revert)(?:\([a-z0-9._/-]+\))?!?: \S/.test(subject));
}

if (import.meta.main) {
	const root = join(import.meta.dir, "..");
	const git = (...args: string[]) => spawnSync("git", ["--git-dir=.git", "--work-tree=.", ...args], { cwd: root, encoding: "utf8", timeout: 10_000 });
	const base = ["@{upstream}", "origin/main"].find((ref) => git("rev-parse", "--verify", "--quiet", ref).status === 0);
	if (!base) {
		console.log("commit messages: no upstream or origin/main to compare with, nothing checked");
		process.exit(0);
	}
	const log = git("log", "--format=%s", `${base}..HEAD`);
	if (log.status !== 0) throw new Error(log.stderr);
	const subjects = log.stdout.split("\n").filter(Boolean);
	const bad = badSubjects(subjects);
	if (bad.length) {
		console.error(`commit subjects must read type(scope): summary, e.g. "fix(dashboard): …"; reword these:\n${bad.map((s) => `  ${s}`).join("\n")}`);
		process.exit(1);
	}
	console.log(`commit messages: ${subjects.length} checked against ${base}`);
}
