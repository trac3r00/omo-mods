import { expect, test } from "bun:test";
import { compareVersions, newestVersion } from "../scripts/omo-versions.mjs";
import { addedBullets, bumpVersion, changelogWithRelease, classifyCommit, lastReleaseTag, planRelease, withoutUnreleasedBullets } from "../scripts/release.mjs";
import { reviewedVersions, upstreamStatus } from "../scripts/upstream-check.mjs";
import { RECIPES } from "../src/modules/repair/catalog.ts";

test("scoped account management does not advance the full-routing reviewed frontier", () => {
	expect(RECIPES.find((entry) => entry.omoVersion === "5.1.45")?.scope).toBe("account-management");
	expect(reviewedVersions(RECIPES).at(-1)).toBe("5.1.28");
	expect(reviewedVersions(RECIPES)).not.toContain("5.1.45");
});

test("upstream releases newer than the newest reviewed recipe need one", () => {
	const registry = { distTags: { beta: "5.1.0", latest: "5.1.6" }, versions: ["5.1.0", "5.1.4", "5.1.5", "5.1.6", "5.2.0-0.beta.1"], engines: { "5.1.6": "2026.9.30" } };
	const behind = upstreamStatus(registry, ["5.1.0", "5.1.4", "5.1.5"]);
	expect([behind.newest, behind.upToDate, behind.unreviewed]).toEqual(["5.1.6", false, [{ version: "5.1.6", engine: "2026.9.30", published: undefined }]]);
	expect(upstreamStatus(registry, ["5.1.5", "5.1.6"])).toMatchObject({ upToDate: true, unreviewed: [] });
});

const recipe = { subject: "feat(repair): reviewed recipe for OmO 5.1.6 (senpi 2026.9.30)", files: ["src/modules/repair/recipes/2026.9.30.ts", "src/modules/repair/catalog.ts", "test/repair-recipes/REPORT.md", "compat/reports/5.1.6.json", "dist/src/modules/repair/catalog.js", "package.json", "CHANGELOG.md"] };
const feature = { subject: "feat(dashboard): clock pane", files: ["src/modules/dashboard/clock.ts"] };
const fix = { subject: "fix(quota): read the right workspace", files: ["src/modules/usage/providers/codex.ts"] };
const docs = { subject: "docs: explain releases", files: ["docs/releasing.md"] };
const at = (commits: object[]) => commits.map((commit, index) => ({ sha: `${index}`.padStart(7, "0"), ...commit })) as { sha: string; subject: string; files: string[] }[];
const base = { version: "0.8.0", lastTag: "v0.8.0", lastTagDate: "2026-09-30T17:00:00Z", now: new Date("2026-10-01T00:00:00Z") };

test("the newest OmO is the highest dist-tag, not the stale beta tag", () => {
	expect(newestVersion({ beta: "5.1.0", latest: "5.1.6" })).toBe("5.1.6");
	expect(newestVersion({ latest: "5.0.0", beta: "5.0.1-0.beta.2" })).toBe("5.0.1-0.beta.2");
	expect(compareVersions("5.0.0-0.beta.90", "5.0.0-0.beta.89")).toBeGreaterThan(0);
	expect(compareVersions("5.0.0", "5.0.0-0.beta.90")).toBeGreaterThan(0);
	expect(compareVersions("5.1.10", "5.1.9")).toBeGreaterThan(0);
	expect(lastReleaseTag(["v0.9.0", "v0.10.0", "v0.8.1", "latest"])).toBe("v0.10.0");
});

test("commits are classified by what they ship", () => {
	expect(classifyCommit(recipe).kind).toBe("compat");
	expect(classifyCommit(feature).kind).toBe("feature");
	expect(classifyCommit(fix).kind).toBe("fix");
	expect(classifyCommit(docs).kind).toBe("internal");
	expect(classifyCommit({ subject: "chore(release): 0.8.0", files: ["package.json"] }).kind).toBe("release");
	// A refreshed compat report ships nothing, and a repair feature without a recipe is a feature.
	expect(classifyCommit({ subject: "chore(compat): refresh the report", files: ["compat/reports/5.1.5.json"] }).kind).toBe("internal");
	expect(classifyCommit({ subject: "feat(repair): upgrade --force", files: ["src/modules/repair/upgrade.ts"] }).kind).toBe("feature");
	expect(classifyCommit({ subject: "feat(release): cut releases", files: ["scripts/release.mjs", "test/release-plan.test.ts", ".github/workflows/upstream.yml"] }).kind).toBe("internal");
	const mixed = classifyCommit({ subject: "fix(dashboard): mouse capture", files: ["src/modules/dashboard/window.ts", "src/modules/repair/recipes/2026.9.29-5.ts"] });
	expect(mixed).toEqual({ kind: "fix", mixed: true, breaking: false });
	expect(classifyCommit({ subject: "feat(repair)!: drop beta recipes", files: ["src/modules/repair/catalog.ts"] }).kind).toBe("feature");
});

test("OmO compatibility releases at once as a patch, from main when no features wait", () => {
	const plan = planRelease({ ...base, commits: at([fix, recipe, docs]) });
	expect([plan.decision, plan.lane, plan.next]).toEqual(["release", "main", "0.8.1"]);
});

test("with unreleased features, compat goes out alone from the maintenance branch", () => {
	const plan = planRelease({ ...base, commits: at([feature, recipe, fix]) });
	expect([plan.decision, plan.lane, plan.next, plan.branch]).toEqual(["release", "maintenance", "0.8.1", "release/0.8"]);
	expect(plan.compat.map((commit) => commit.subject)).toEqual([recipe.subject]);
});

test("features and fixes are batched until the window passes, unless urgent", () => {
	const held = planRelease({ ...base, commits: at([feature, fix]) });
	expect([held.decision, held.next, held.holdUntil]).toEqual(["hold", "0.9.0", "2026-10-07"]);
	expect(planRelease({ ...base, commits: at([fix]), urgent: true })).toMatchObject({ decision: "release", next: "0.8.1" });
	expect(planRelease({ ...base, now: new Date("2026-10-08T00:00:00Z"), commits: at([feature]) })).toMatchObject({ decision: "release", next: "0.9.0" });
	expect(planRelease({ ...base, commits: at([docs]) }).decision).toBe("none");
	expect(bumpVersion("1.2.3", "major")).toBe("2.0.0");
});

const changelog = `# Changelog

## [Unreleased]

### Added

- Clock pane.
- OmO 5.1.6 support: runtime repairs
  for omo-ai 5.1.6.

### Fixed

- Quota workspace.

## [0.8.0] - 2026-09-30

- Old.

[Unreleased]: https://example.test/compare/v0.8.0...HEAD
[0.8.0]: https://example.test/compare/v0.7.0...v0.8.0
`;

test("a maintenance release takes its compat commit's own bullets out of Unreleased", () => {
	const diff = "@@ -5,0 +5,2 @@\n+- OmO 5.1.6 support: runtime repairs\n+  for omo-ai 5.1.6.\n";
	const bullets = addedBullets(diff, changelog);
	expect(bullets).toEqual([{ heading: "Added", text: "- OmO 5.1.6 support: runtime repairs\n  for omo-ai 5.1.6." }]);
	const main = changelogWithRelease(withoutUnreleasedBullets(changelog, bullets), { version: "0.8.1", date: "2026-10-01", notes: "### Added\n\n- OmO 5.1.6 support: runtime repairs\n  for omo-ai 5.1.6.", previous: "0.8.0", fromUnreleased: false });
	expect(main).toContain("## [Unreleased]\n\n### Added\n\n- Clock pane.\n\n### Fixed\n\n- Quota workspace.\n\n## [0.8.1] - 2026-10-01\n\n### Added\n\n- OmO 5.1.6 support");
	expect(main.match(/OmO 5\.1\.6 support/g)?.length).toBe(1);
	expect(main).toContain("[Unreleased]: https://example.test/compare/v0.8.1...HEAD\n[0.8.1]: https://example.test/compare/v0.8.0...v0.8.1\n[0.8.0]");
});

test("a main-lane release moves the Unreleased notes into the new section", () => {
	const text = changelogWithRelease(changelog, { version: "0.9.0", date: "2026-10-08", notes: "### Added\n\n- Clock pane.", previous: "0.8.0", fromUnreleased: true });
	expect(text).toContain("## [Unreleased]\n\n## [0.9.0] - 2026-10-08\n\n### Added\n\n- Clock pane.\n\n## [0.8.0]");
	expect(() => changelogWithRelease(text, { version: "0.9.0", date: "x", notes: "- y", previous: "0.8.0", fromUnreleased: true })).toThrow("already has");
});
