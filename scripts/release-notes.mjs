#!/usr/bin/env node
// Release notes come from CHANGELOG.md, so the GitHub Release, the npm package and the changelog
// never disagree. `--publish` creates (or updates) the GitHub Release for v<version>, and only on a
// private repository unless OMO_EXTENSION_PUBLIC=1: a public release needs the omo-ai licensing
// question in docs/releasing.md settled first.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The body of `## [version]` without its heading, or undefined when the section is missing or empty. */
export function releaseNotes(changelog, version) {
	const heading = new RegExp(`^## \\[${escape(version)}\\][^\\n]*\\n`, "m").exec(changelog);
	if (!heading) return undefined;
	const rest = changelog.slice(heading.index + heading[0].length);
	// The section ends at the next version heading or at the link references closing the file.
	const end = /^(## \[|\[[^\]]+\]: )/m.exec(rest);
	const body = (end ? rest.slice(0, end.index) : rest).trim();
	return body ? `${body}\n` : undefined;
}

/** Reasons to refuse publishing; an empty list means the release may go ahead. */
export function releaseProblems({ version, notes, visibility, allowPublic }) {
	const problems = [];
	if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version ?? "")) problems.push(`"${version}" is not a release version`);
	if (!notes) problems.push(`CHANGELOG.md has no notes under "## [${version}]"`);
	if (visibility !== "PRIVATE" && !allowPublic) problems.push(`repository visibility is ${visibility ?? "unknown"}: releases stay private; set OMO_EXTENSION_PUBLIC=1 only for a deliberate public release`);
	return problems;
}

function gh(args, input) {
	return execFileSync("gh", args, { encoding: "utf8", ...(input === undefined ? {} : { input }), stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const root = join(dirname(fileURLToPath(import.meta.url)), "..");
	const args = process.argv.slice(2);
	const publish = args.includes("--publish");
	const version = (args.find((arg) => !arg.startsWith("--")) ?? JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version).replace(/^v/, "");
	const notes = releaseNotes(readFileSync(join(root, "CHANGELOG.md"), "utf8"), version);
	if (!publish) {
		if (!notes) {
			process.stderr.write(`CHANGELOG.md has no notes under "## [${version}]"\n`);
			process.exit(1);
		}
		process.stdout.write(notes);
		process.exit(0);
	}
	const visibility = JSON.parse(gh(["repo", "view", "--json", "visibility"])).visibility;
	const problems = releaseProblems({ version, notes, visibility, allowPublic: process.env.OMO_EXTENSION_PUBLIC === "1" });
	if (problems.length) {
		process.stderr.write(`release refused:\n${problems.map((p) => `  - ${p}`).join("\n")}\n`);
		process.exit(1);
	}
	const tag = `v${version}`;
	let exists = true;
	try {
		gh(["release", "view", tag, "--json", "tagName"]);
	} catch {
		exists = false;
	}
	const title = `omo-extension ${version}`;
	if (exists) gh(["release", "edit", tag, "--title", title, "--notes-file", "-"], notes);
	else gh(["release", "create", tag, "--verify-tag", "--title", title, "--notes-file", "-"], notes);
	process.stdout.write(`${exists ? "updated" : "created"} GitHub release ${tag} (${visibility.toLowerCase()} repository)\n`);
}
