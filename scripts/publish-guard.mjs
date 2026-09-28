#!/usr/bin/env node
// Runs first in prepublishOnly. Refuses a publish that would ship something other than a reviewed,
// committed release, or that would go to public npm by accident (releases go to the private registry;
// see docs/releasing.md).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC_REGISTRY = /^https?:\/\/registry\.npmjs\.org\/?$/;

/** Returns the reasons to refuse; an empty list means the publish may go ahead. */
export function publishProblems({ registry, allowPublic, version, changelog, dirty }) {
	const problems = [];
	if (!registry) problems.push("no target registry: run npm publish with --registry <url>");
	else if (PUBLIC_REGISTRY.test(registry) && !allowPublic) problems.push(`refusing public npm (${registry}): releases go to the private registry; set OMO_EXTENSION_PUBLIC=1 only for a deliberate public release`);
	if (!changelog.includes(`## [${version}]`)) problems.push(`CHANGELOG.md has no "## [${version}]" section`);
	if (dirty.length) problems.push(`uncommitted changes would be packed:\n${dirty.map((line) => `    ${line}`).join("\n")}`);
	return problems;
}

function gitDirty(root) {
	try {
		return execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
	} catch {
		return [];
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const root = join(dirname(fileURLToPath(import.meta.url)), "..");
	const problems = publishProblems({
		registry: process.env.npm_config_registry,
		allowPublic: process.env.OMO_EXTENSION_PUBLIC === "1",
		version: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version,
		changelog: readFileSync(join(root, "CHANGELOG.md"), "utf8"),
		dirty: gitDirty(root),
	});
	if (problems.length) {
		process.stderr.write(`publish refused:\n${problems.map((p) => `  - ${p}`).join("\n")}\n`);
		process.exit(1);
	}
	process.stdout.write(`publish guard passed (registry ${process.env.npm_config_registry})\n`);
}
