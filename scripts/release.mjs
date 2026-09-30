#!/usr/bin/env node
// Plans and cuts omo-extension releases (policy: docs/releasing.md, "Versioning").
//
//   node scripts/release.mjs plan [--json] [--urgent] [--batch-days N]
//   node scripts/release.mjs cut  [--dry-run] [--urgent] [--batch-days N] [--publish] [--push] [--registry URL]
//
// - OmO compatibility work (repair recipes, the recipe catalog, compat reports) ships at once, as a
//   PATCH release: an OmO update without a reviewed recipe leaves the account fixes off.
// - Everything else is batched: features are MINOR, fixes PATCH, released once the batch window
//   (7 days since the last release by default) has passed, or earlier with --urgent.
// - When main already carries unreleased features, a compat release is cut on the maintenance branch
//   release/<major>.<minor> (branched at the last tag) with only the compat commits cherry-picked, so
//   the features stay batched; the branch is then merged back into main.
// `cut` commits and tags locally; publishing (--publish) and pushing (--push) are separate opt-ins.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compareVersions } from "./omo-versions.mjs";

export const BATCH_DAYS = 7;
const DAY = 86_400_000;

/** Shipped files that carry OmO compatibility: the reviewed recipes and their catalog. */
const COMPAT_PATH = /^(src\/modules\/repair\/recipes\/|src\/modules\/repair\/catalog\.ts$)/;
/** Files a compat change may also touch without becoming a feature: the repair engine, its qualification, the compat record and maintainer tools. */
const COMPAT_SUPPORT = /^(src\/modules\/repair\/|compat\/|test\/repair|scripts\/(recipe-amend|repair-qa-verify|compat)\.ts$)/;
/** What the package installs from source (dist/ is its build output). Tooling, tests and CI ship nothing. */
const SHIPPED = /^(src|bin|skills)\//;
/** Build output and release bookkeeping never decide a commit's kind. */
const NEUTRAL = /^(dist\/|package\.json$|CHANGELOG\.md$|README\.md$|docs\/)/;

export function parseSubject(subject) {
	const match = /^(\w+)(?:\(([^)]*)\))?(!)?:\s*(.*)$/.exec(subject);
	if (!match) return { type: undefined, scope: undefined, breaking: false, text: subject };
	return { type: match[1], scope: match[2], breaking: match[3] === "!", text: match[4] };
}

/**
 * "release" (a previous release commit), "compat", "feature", "fix" or "internal" (docs, tests, CI,
 * tooling: nothing a user installs). `mixed` flags a non-compat commit that also edits compat files,
 * which the maintenance lane cannot take alone.
 */
export function classifyCommit({ subject, body = "", files = [] }) {
	const { type, scope, breaking } = parseSubject(subject);
	if (type === "chore" && scope === "release") return { kind: "release", mixed: false, breaking: false };
	const counted = files.filter((file) => !NEUTRAL.test(file));
	const touchesCompat = counted.some((file) => COMPAT_PATH.test(file));
	const onlyCompat = counted.every((file) => COMPAT_PATH.test(file) || COMPAT_SUPPORT.test(file));
	const isBreaking = breaking || /^BREAKING[ -]CHANGE:/m.test(body);
	if (!isBreaking && touchesCompat && onlyCompat) return { kind: "compat", mixed: false, breaking: false };
	if (!isBreaking && !counted.some((file) => SHIPPED.test(file))) return { kind: "internal", mixed: false, breaking: false };
	const kind = isBreaking || type === "feat" ? "feature" : type === "fix" || type === "perf" || type === "revert" ? "fix" : "internal";
	return { kind, mixed: touchesCompat, breaking: isBreaking };
}

export function bumpVersion(version, level) {
	const [major, minor, patch] = version.split("-")[0].split(".").map(Number);
	if (level === "major") return `${major + 1}.0.0`;
	if (level === "minor") return `${major}.${minor + 1}.0`;
	return `${major}.${minor}.${patch + 1}`;
}

/**
 * Decides whether to release now, which version, and on which lane. `commits` are
 * { sha, subject, body, files } since `lastTag`, oldest first.
 */
export function planRelease({ version, lastTag, lastTagDate, now = new Date(), commits, urgent = false, batchDays = BATCH_DAYS }) {
	const classified = commits.map((commit) => ({ ...commit, ...classifyCommit(commit) }));
	const of = (kind) => classified.filter((commit) => commit.kind === kind);
	const compat = of("compat");
	const features = of("feature");
	const fixes = of("fix");
	const mixed = classified.filter((commit) => commit.mixed);
	const major = Number(version.split(".")[0]);
	const featureLevel = features.some((commit) => commit.breaking) && major >= 1 ? "major" : "minor";
	const base = { version, lastTag, compat, features, fixes, internal: of("internal"), mixed };
	const holdUntil = new Date(new Date(lastTagDate).getTime() + batchDays * DAY);
	if (compat.length) {
		if (features.length) {
			return { ...base, decision: "release", lane: "maintenance", level: "patch", next: bumpVersion(version, "patch"), branch: `release/${version.split(".").slice(0, 2).join(".")}`, reason: `OmO compatibility ships at once; ${features.length} unreleased feature commit(s) stay batched on main, so only the compat commits go out from the maintenance branch` };
		}
		return { ...base, decision: "release", lane: "main", level: "patch", next: bumpVersion(version, "patch"), reason: "OmO compatibility ships at once; main has no unreleased features, so it releases from main" };
	}
	if (!features.length && !fixes.length) return { ...base, decision: "none", lane: "none", level: undefined, next: undefined, reason: "nothing a user installs changed since the last release" };
	const level = features.length ? featureLevel : "patch";
	const next = bumpVersion(version, level);
	if (urgent) return { ...base, decision: "release", lane: "main", level, next, reason: "--urgent: a breakage, security or daily-use fix goes out before the batch window" };
	if (now.getTime() >= holdUntil.getTime()) return { ...base, decision: "release", lane: "main", level, next, reason: `the ${batchDays}-day batch window since ${lastTag} has passed` };
	return { ...base, decision: "hold", lane: "main", level, next, holdUntil: holdUntil.toISOString().slice(0, 10), reason: `batched: the next ${level} release is due ${holdUntil.toISOString().slice(0, 10)} (${batchDays} days after ${lastTag}); use --urgent for a breakage, security or daily-use fix` };
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Changelog bullets for a release that has no hand-written Unreleased notes, grouped like Keep a Changelog. */
export function notesFromCommits(commits) {
	const added = [];
	const fixed = [];
	for (const commit of commits) {
		const { type, text } = parseSubject(commit.subject);
		const line = `- ${text.charAt(0).toUpperCase()}${text.slice(1)}.`.replace(/\.\.$/, ".");
		(type === "feat" ? added : fixed).push(line);
	}
	return [added.length ? `### Added\n\n${added.join("\n")}\n` : "", fixed.length ? `### Fixed\n\n${fixed.join("\n")}\n` : ""].filter(Boolean).join("\n");
}

/**
 * The changelog bullets a commit added (from its `git show <sha> -- CHANGELOG.md` diff), grouped by the
 * `### ` heading they sit under in `changelog` (the file after the commit). A bullet is a `- ` line plus its
 * indented continuation lines.
 */
export function addedBullets(diff, changelog) {
	const blocks = [];
	let current;
	for (const line of diff.split("\n")) {
		if (line.startsWith("+- ")) {
			current = [line.slice(1)];
			blocks.push(current);
		} else if (current && /^\+\s{2,}\S/.test(line)) current.push(line.slice(1));
		else current = undefined;
	}
	return blocks.map((lines) => {
		const text = lines.join("\n");
		const at = changelog.indexOf(text);
		const before = at < 0 ? "" : changelog.slice(0, at);
		const heading = [...before.matchAll(/^### (.+)$/gm)].at(-1)?.[1] ?? "Fixed";
		return { heading, text };
	});
}

/** Keep a Changelog notes from grouped bullets, headings in the order they first appear. */
export function notesFromBullets(bullets) {
	const groups = new Map();
	for (const { heading, text } of bullets) groups.set(heading, [...(groups.get(heading) ?? []), text]);
	return [...groups].map(([heading, texts]) => `### ${heading}\n\n${texts.join("\n")}\n`).join("\n");
}

/** Removes the given bullets from `## [Unreleased]` (they shipped in a maintenance release) and drops headings left empty. */
export function withoutUnreleasedBullets(changelog, bullets) {
	const heading = /^## \[Unreleased\][^\n]*\n/m.exec(changelog);
	if (!heading) return changelog;
	const start = heading.index + heading[0].length;
	const rest = changelog.slice(start);
	const end = /^(## \[|\[[^\]]+\]: )/m.exec(rest);
	let section = end ? rest.slice(0, end.index) : rest;
	for (const { text } of bullets) section = section.replace(`${text}\n`, "");
	const lines = section.split("\n");
	const kept = lines.filter((line, index) => {
		if (!line.startsWith("### ")) return true;
		const next = lines.slice(index + 1).find((candidate) => candidate.trim());
		return next !== undefined && !next.startsWith("### ");
	});
	section = kept.join("\n").replace(/\n{3,}/g, "\n\n");
	if (!section.trim()) section = "\n";
	return `${changelog.slice(0, start)}${section}${end ? rest.slice(end.index) : ""}`;
}

/** The body of `## [Unreleased]`, trimmed (empty string when there is none). */
export function unreleasedNotes(changelog) {
	const heading = /^## \[Unreleased\][^\n]*\n/m.exec(changelog);
	if (!heading) return "";
	const rest = changelog.slice(heading.index + heading[0].length);
	const end = /^(## \[|\[[^\]]+\]: )/m.exec(rest);
	return (end ? rest.slice(0, end.index) : rest).trim();
}

/**
 * Adds `## [version] - date` with `notes`. With `fromUnreleased` the Unreleased section's notes move into it
 * (main lane); otherwise Unreleased is left as it is (maintenance lane, where main's Unreleased stays
 * for the next batched release). Also moves the compare links.
 */
export function changelogWithRelease(changelog, { version, date, notes, previous, fromUnreleased }) {
	const heading = /^## \[Unreleased\][^\n]*\n/m.exec(changelog);
	if (!heading) throw new Error("CHANGELOG.md has no ## [Unreleased] section");
	if (new RegExp(`^## \\[${escape(version)}\\]`, "m").test(changelog)) throw new Error(`CHANGELOG.md already has ## [${version}]`);
	const start = heading.index + heading[0].length;
	const rest = changelog.slice(start);
	const end = /^(## \[|\[[^\]]+\]: )/m.exec(rest);
	const unreleasedEnd = start + (end ? end.index : rest.length);
	const section = `## [${version}] - ${date}\n\n${notes.trim()}\n\n`;
	let text = fromUnreleased
		? `${changelog.slice(0, start)}\n${section}${changelog.slice(unreleasedEnd)}`
		: `${changelog.slice(0, unreleasedEnd)}${section}${changelog.slice(unreleasedEnd)}`;
	const link = /^\[Unreleased\]: (.*)\/compare\/v[^.\s]+\.[^.\s]+\.[^.\s]+\.\.\.HEAD$/m.exec(text);
	if (link) {
		const repo = link[1];
		text = text.replace(link[0], `[Unreleased]: ${repo}/compare/v${version}...HEAD\n[${version}]: ${repo}/compare/v${previous}...v${version}`);
	}
	return text;
}

// ---------------------------------------------------------------------------------------------------
// CLI

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function git(args, cwd = root) {
	return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function run(command, args, cwd, dryRun) {
	process.stdout.write(`$ ${[command, ...args].join(" ")}${cwd === root ? "" : `   (in ${cwd})`}\n`);
	if (dryRun) return "";
	return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "inherit", "inherit"] });
}

export function lastReleaseTag(tags) {
	return tags.filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag)).sort((a, b) => compareVersions(a.slice(1), b.slice(1))).at(-1);
}

function commitsSince(tag, cwd = root) {
	const raw = git(["log", "--reverse", "--no-merges", "--name-only", "--format=%x1e%H%x1f%s%x1f%b%x1f", `${tag}..HEAD`], cwd);
	return raw.split("\x1e").filter((chunk) => chunk.trim()).map((chunk) => {
		const [sha, subject, body, files] = chunk.split("\x1f");
		return { sha: sha.trim(), subject: subject.trim(), body: body.trim(), files: (files ?? "").split("\n").map((f) => f.trim()).filter(Boolean) };
	});
}

function repoState(cwd = root) {
	const tag = lastReleaseTag(git(["tag", "--merged", "HEAD"], cwd).split("\n"));
	if (!tag) throw new Error("no vX.Y.Z tag is reachable from HEAD");
	return {
		version: JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")).version,
		lastTag: tag,
		lastTagDate: git(["log", "-1", "--format=%cI", tag], cwd),
		commits: commitsSince(tag, cwd),
	};
}

function describe(plan) {
	const list = (title, commits) => (commits.length ? [`${title}:`, ...commits.map((c) => `  ${c.sha.slice(0, 7)} ${c.subject}`)] : []);
	return [
		`omo-extension ${plan.version} (last release ${plan.lastTag})`,
		`decision: ${plan.decision}${plan.next ? ` -> ${plan.next} (${plan.level}, ${plan.lane} lane${plan.branch ? ` on ${plan.branch}` : ""})` : ""}`,
		`why: ${plan.reason}`,
		...list("OmO compatibility", plan.compat),
		...list("features (batched)", plan.features),
		...list("fixes", plan.fixes),
		...list("internal (not shipped to users)", plan.internal),
		...(plan.mixed.length ? ["warning: these commits mix compat files with other changes; the maintenance lane leaves them out:", ...plan.mixed.map((c) => `  ${c.sha.slice(0, 7)} ${c.subject}`)] : []),
	].join("\n");
}

function option(args, name) {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
}

function prepareRelease(cwd, plan, notes, fromUnreleased, dryRun) {
	const date = new Date().toISOString().slice(0, 10);
	process.stdout.write(`update package.json version ${plan.version} -> ${plan.next} and CHANGELOG.md ## [${plan.next}] - ${date}\n`);
	if (dryRun) return;
	const pkgPath = join(cwd, "package.json");
	const pkg = readFileSync(pkgPath, "utf8");
	writeFileSync(pkgPath, pkg.replace(/("version":\s*")[^"]+(")/, `$1${plan.next}$2`));
	const changelogPath = join(cwd, "CHANGELOG.md");
	writeFileSync(changelogPath, changelogWithRelease(readFileSync(changelogPath, "utf8"), { version: plan.next, date, notes, previous: plan.lastTag.slice(1), fromUnreleased }));
}

function finishRelease(cwd, plan, { dryRun, publish, registry }) {
	run("npm", ["run", "check"], cwd, dryRun);
	run("git", ["add", "-A", "package.json", "CHANGELOG.md", "dist"], cwd, dryRun);
	run("git", ["commit", "-m", `chore(release): ${plan.next}`], cwd, dryRun);
	run("git", ["tag", "-a", `v${plan.next}`, "-m", `omo-extension ${plan.next}`], cwd, dryRun);
	if (!publish) return;
	run("npm", ["publish", "--registry", registry], cwd, dryRun);
	// prepublishOnly's compat run rewrites the report for the newest OmO; it is recorded, not shipped.
	const changed = dryRun ? "" : git(["status", "--porcelain", "--", "compat", "package.json"], cwd);
	if (changed) {
		run("git", ["add", "compat", "package.json"], cwd, dryRun);
		run("git", ["commit", "-m", `chore(compat): refresh the ${plan.next} publish-gate report`], cwd, dryRun);
	}
}

function cutMaintenance(plan, flags) {
	const { dryRun } = flags;
	const branch = plan.branch;
	const exists = (() => {
		try {
			git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
			return true;
		} catch {
			return false;
		}
	})();
	const worktree = dryRun ? join(tmpdir(), "omo-extension-release-XXXXXX") : mkdtempSync(join(tmpdir(), "omo-extension-release-"));
	if (exists) run("git", ["worktree", "add", worktree, branch], root, dryRun);
	else run("git", ["worktree", "add", "-b", branch, worktree, plan.lastTag], root, dryRun);
	// Real directories rather than links into the checkout: an older tag's .gitignore only ignores directories.
	run("bun", ["install", "--frozen-lockfile"], worktree, dryRun);
	run("node", ["scripts/link-host.mjs"], worktree, dryRun);
	const onBranch = dryRun || !exists ? new Set() : new Set(git(["cherry", branch, "HEAD"]).split("\n").filter((line) => line.startsWith("-")).map((line) => line.slice(2)));
	for (const commit of plan.compat) {
		if (onBranch.has(commit.sha)) {
			process.stdout.write(`skip ${commit.sha.slice(0, 7)} (already on ${branch})\n`);
			continue;
		}
		try {
			run("git", ["cherry-pick", "--no-commit", commit.sha], worktree, dryRun);
		} catch {
			// Conflicts are sorted out below.
		}
		if (dryRun) continue;
		// The release writes its own changelog section, and the gate rebuilds dist/: neither may block a pick.
		const conflicted = git(["diff", "--name-only", "--diff-filter=U"], worktree).split("\n").filter(Boolean);
		const blocking = conflicted.filter((file) => file !== "CHANGELOG.md" && !file.startsWith("dist/"));
		if (blocking.length) {
			run("git", ["cherry-pick", "--abort"], worktree, false);
			throw new Error(`cherry-pick of ${commit.sha.slice(0, 7)} "${commit.subject}" conflicts in ${blocking.join(", ")}; the compat change depends on unreleased work. Worktree kept at ${worktree}`);
		}
		const distConflicts = conflicted.filter((file) => file.startsWith("dist/"));
		if (distConflicts.length) run("git", ["checkout", "--theirs", "--", ...distConflicts], worktree, false);
		if (commit.files.includes("CHANGELOG.md")) run("git", ["checkout", "HEAD", "--", "CHANGELOG.md"], worktree, false);
		run("git", ["add", "-A"], worktree, false);
		run("git", ["commit", "--allow-empty", "-m", `${commit.subject}${commit.body ? `\n\n${commit.body}` : ""}\n\n(cherry picked from commit ${commit.sha})`], worktree, false);
	}
	// The gate (npm run check, publish guard, compat) runs from scripts/, which the package does not ship:
	// the branch takes main's tooling so a fix to the gate itself (e.g. which OmO `compat latest` means) applies.
	if (!dryRun) {
		run("git", ["checkout", "main", "--", "scripts"], worktree, false);
		if (git(["status", "--porcelain", "--", "scripts"], worktree)) run("git", ["commit", "-m", "build(release): release tooling from main", "--", "scripts"], worktree, false);
	} else run("git", ["checkout", "main", "--", "scripts"], worktree, true);
	// Notes: the bullets the compat commits wrote into Unreleased on main, else their subjects.
	const bullets = plan.compat.flatMap((commit) => addedBullets(git(["show", "--format=", commit.sha, "--", "CHANGELOG.md"]), git(["show", `${commit.sha}:CHANGELOG.md`])));
	const bare = plan.compat.filter((commit) => !commit.files.includes("CHANGELOG.md"));
	const notes = [notesFromBullets(bullets), notesFromCommits(bare)].filter(Boolean).join("\n");
	prepareRelease(worktree, plan, notes, false, dryRun);
	finishRelease(worktree, plan, flags);
	// Back on main. Every compat change is already there (they were picked from main), so the merge only
	// records the release: `-s ours` keeps main's tree, then main takes the version and the changelog
	// section, and the shipped bullets leave its Unreleased section.
	run("git", ["merge", "-s", "ours", "--no-ff", "--no-commit", branch], root, dryRun);
	if (!dryRun) {
		const pkgPath = join(root, "package.json");
		writeFileSync(pkgPath, readFileSync(pkgPath, "utf8").replace(/("version":\s*")[^"]+(")/, `$1${plan.next}$2`));
		const changelogPath = join(root, "CHANGELOG.md");
		const released = readFileSync(join(worktree, "CHANGELOG.md"), "utf8");
		const section = new RegExp(`^## \\[${escape(plan.next)}\\] - (\\S+)\\n`, "m").exec(released);
		const body = released.slice(section.index + section[0].length).split(/^## \[/m)[0].trim();
		const trimmed = withoutUnreleasedBullets(readFileSync(changelogPath, "utf8"), bullets);
		writeFileSync(changelogPath, changelogWithRelease(trimmed, { version: plan.next, date: section[1], notes: body, previous: plan.lastTag.slice(1), fromUnreleased: false }));
	}
	run("npm", ["run", "build"], root, dryRun);
	run("git", ["add", "package.json", "CHANGELOG.md", "dist"], root, dryRun);
	run("git", ["commit", "--no-edit", "-m", `Merge ${branch} (${plan.next}) into main`], root, dryRun);
	run("git", ["worktree", "remove", "--force", worktree], root, dryRun);
	return [branch];
}

function cutMain(plan, flags) {
	const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
	const hand = unreleasedNotes(changelog);
	const shipped = [...plan.compat, ...plan.features, ...plan.fixes];
	prepareRelease(root, plan, hand || notesFromCommits(shipped), true, flags.dryRun);
	finishRelease(root, plan, flags);
	return [];
}

async function main(args) {
	const command = args[0];
	if (!["plan", "cut"].includes(command ?? "")) {
		process.stderr.write("usage: node scripts/release.mjs plan|cut [--json] [--urgent] [--batch-days N] [--dry-run] [--publish] [--push] [--registry URL]\n");
		return 2;
	}
	const urgent = args.includes("--urgent");
	const batchDays = Number(option(args, "--batch-days") ?? BATCH_DAYS);
	const plan = planRelease({ ...repoState(), urgent, batchDays });
	if (command === "plan") {
		process.stdout.write(args.includes("--json") ? `${JSON.stringify(plan, null, 2)}\n` : `${describe(plan)}\n`);
		return 0;
	}
	process.stdout.write(`${describe(plan)}\n\n`);
	if (plan.decision !== "release") {
		process.stderr.write(`not cutting a release: ${plan.reason}\n`);
		return 1;
	}
	const dryRun = args.includes("--dry-run");
	const publish = args.includes("--publish");
	const push = args.includes("--push");
	const registry = option(args, "--registry") ?? execFileSync("npm", ["config", "get", "registry"], { encoding: "utf8" }).trim();
	if (git(["rev-parse", "--abbrev-ref", "HEAD"]) !== "main") throw new Error("cut runs from main");
	const dirty = git(["status", "--porcelain", "--untracked-files=no"]);
	if (dirty && !dryRun) throw new Error(`commit or stash these first:\n${dirty}`);
	// Checked before anything changes: a gate that fails halfway leaves a release commit without its merge.
	for (const [path, fix] of [["node_modules/.bin/tsc", "bun install"], [".host/senpi", "npm run link-host"]]) {
		if (!existsSync(join(root, path))) throw new Error(`${path} is missing; run \`${fix}\` first`);
	}
	const branches = plan.lane === "maintenance" ? cutMaintenance(plan, { dryRun, publish, registry }) : cutMain(plan, { dryRun, publish, registry });
	if (push) run("git", ["push", "origin", "main", ...branches, `v${plan.next}`], root, dryRun);
	process.stdout.write(`\n${dryRun ? "dry run: nothing changed" : `released ${plan.next}${publish ? ` to ${registry}` : " (not published: add --publish)"}${push ? ", pushed" : " (not pushed: add --push)"}`}\n`);
	return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		process.exitCode = await main(process.argv.slice(2));
	} catch (error) {
		process.stderr.write(`release: ${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 1;
	}
}
