#!/usr/bin/env node
// Which OmO releases have a reviewed runtime-repair recipe, and is upstream ahead of us?
//
//   node scripts/upstream-check.mjs              report (exit 0)
//   node scripts/upstream-check.mjs --check      exit 3 when the newest OmO has no reviewed recipe
//   node scripts/upstream-check.mjs --json       machine-readable report
//   node scripts/upstream-check.mjs --newest-reviewed   print the newest reviewed omo-ai version (CI pins to it)
//
// A new OmO without a recipe is exactly the case the release policy ships at once as a patch
// (docs/releasing.md): port the recipe, then `node scripts/release.mjs cut --push`.
import { fileURLToPath } from "node:url";
import { RECIPES } from "../src/modules/repair/catalog.ts";
import { compareVersions, newestVersion, omoDistTags } from "./omo-versions.mjs";

export function reviewedVersions(recipes) {
	return [...new Set(recipes.flatMap((recipe) => (recipe.scope === "account-routing" && recipe.omoVersion ? [recipe.omoVersion] : [])))].sort(compareVersions);
}

/** Upstream releases newer than the newest reviewed one; prereleases only when upstream's newest tag is one. */
export function upstreamStatus({ distTags, versions, engines = {}, time = {} }, reviewed) {
	const newest = newestVersion(distTags);
	const newestReviewed = reviewed.at(-1);
	const stableOnly = newest !== undefined && !newest.includes("-");
	const unreviewed = versions
		.filter((version) => (!stableOnly || !version.includes("-")) && !reviewed.includes(version))
		.filter((version) => newestReviewed === undefined || compareVersions(version, newestReviewed) > 0)
		.filter((version) => newest === undefined || compareVersions(version, newest) <= 0)
		.sort(compareVersions)
		.map((version) => ({ version, engine: engines[version], published: time[version] }));
	return { newest, newestReviewed, reviewed, upToDate: newest !== undefined && reviewed.includes(newest), unreviewed };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	const reviewed = reviewedVersions(RECIPES);
	if (args.includes("--newest-reviewed")) {
		process.stdout.write(`${reviewed.at(-1)}\n`);
	} else {
		const status = upstreamStatus(await omoDistTags(), reviewed);
		if (args.includes("--json")) process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
		else {
			process.stdout.write(`newest OmO: ${status.newest} · newest reviewed: ${status.newestReviewed}\n`);
			if (status.upToDate) process.stdout.write("up to date: the newest OmO has a reviewed repair recipe\n");
			for (const entry of status.unreviewed) process.stdout.write(`needs a recipe: omo-ai ${entry.version} (engine ${entry.engine ?? "?"}, published ${entry.published ?? "?"})\n`);
		}
		if (args.includes("--check") && !status.upToDate) process.exitCode = 3;
	}
}
