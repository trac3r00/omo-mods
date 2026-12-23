import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { repairRecipeCheck, testTotals } from "../scripts/compat.ts";
import { candidateArguments, ciCandidateStatus, recipeReviewed, runPreflight, treeVersions } from "../scripts/preflight.ts";
import { newestVersion } from "../scripts/omo-versions.mjs";
import { releaseNotes, releaseProblems } from "../scripts/release-notes.mjs";
import { bumpVersion, classifyCommit, lastReleaseTag, planRelease } from "../scripts/release.mjs";
import { reviewedVersions, upstreamStatus } from "../scripts/upstream-check.mjs";
import type { RepairRecipe } from "../src/modules/repair/types.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
const versions = { senpi: "2026.10.10-6", omo: "5.1.24", ai: "2026.10.10-6" };
const recipe: RepairRecipe = { scope: "account-routing", engineVersion: versions.senpi, omoVersion: versions.omo, aiVersion: versions.ai, files: [] };

test("preflight resolves aliased versions and reports missing contracts from a fixture", () => {
	const root = mkdtempSync(join(tmpdir(), "omo-core-preflight-"));
	roots.push(root);
	const engine = join(root, "node_modules/@code-yeongyu/senpi"), omo = join(root, "node_modules/omo-ai");
	mkdirSync(engine, { recursive: true });
	mkdirSync(omo, { recursive: true });
	writeFileSync(join(engine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: versions.senpi, dependencies: { "@earendil-works/pi-ai": `npm:@code-yeongyu/senpi-ai@${versions.ai}` } }));
	writeFileSync(join(omo, "package.json"), JSON.stringify({ name: "omo-ai", version: versions.omo }));
	expect(treeVersions(engine)).toEqual(versions);
	const report = runPreflight(engine, { recipes: [recipe] });
	expect(report.fail).toBeGreaterThan(0);
	expect(report.warn).toBe(0);
	expect(report.rows.find((row) => row.id === "recipe:repair")?.status).toBe("PASS");
	expect(runPreflight(engine, { recipes: [] }).warn).toBe(1);
	const scoped = { ...recipe, scope: "account-management" as const };
	const coverage = (candidate: RepairRecipe) => runPreflight(engine, { recipes: [candidate] }).rows.find((row) => row.id === "recipe:repair");
	expect(coverage(scoped)).toMatchObject({ status: "WARN", detail: expect.stringContaining("account-management") });
	expect(coverage({ ...scoped, tuiVersion: "different" })?.detail).not.toContain("account-management");
});

test.each(["account-routing", "account-management"] as const)("qualification distinguishes %s from full routing", (scope) => {
	const candidate = { ...recipe, scope };
	expect(recipeReviewed(versions, [candidate])).toBe(scope === "account-routing");
	expect(reviewedVersions([candidate])).toEqual(scope === "account-routing" ? [versions.omo] : []);
	expect(repairRecipeCheck(versions.omo, versions.senpi, [candidate], "patched")).toMatchObject({ ok: true, scope });
	expect(repairRecipeCheck("different", versions.senpi, [candidate], "patched").ok).toBe(false);
	expect(repairRecipeCheck(versions.omo, versions.senpi, [candidate], "unsupported").ok).toBe(false);
});

const base = "a".repeat(40);
test("candidate arguments parse explicit paths and reject ambiguous options", () => {
	expect(candidateArguments(["--candidate", "/fixture", "--base", base, "--json", "--plan"])).toEqual({
		candidate: resolve("/fixture"), base, engineRoot: resolve("/fixture/.host/senpi"), json: true, plan: true,
	});
	for (const args of [
		["--candidate", ".", "--base", "not-sha"],
		["--candidate", ".", "--base", base, "--json", "--json"],
		["--candidate", ".", "--base", base, "--waiver"],
		["--candidate", ".", "--base"],
	]) expect(() => candidateArguments(args)).toThrow();
	expect(candidateArguments(["installed", "--json"])).toBeUndefined();
});

test.each(["SUCCESS", "FAILURE", "SKIPPED", "CANCELLED", "NEUTRAL"] as const)("CI evidence retains %s status", (conclusion) => {
	const check = { name: "check", workflowName: "CI", status: "COMPLETED", conclusion, detailsUrl: "https://github.com/trac3r00/omo-mods/actions/runs/123/job/456" };
	const evidence = { headRefOid: base, baseRefOid: base, state: "OPEN", statusCheckRollup: [check] };
	expect(ciCandidateStatus(evidence, base, base, false)).toBe(conclusion === "SUCCESS" ? "PASS" : conclusion === "FAILURE" ? "FAIL" : "BLOCKED");
	expect(ciCandidateStatus(evidence, base, base, true)).toBe("BLOCKED");
	expect(ciCandidateStatus(evidence, "other", base, false)).toBe("BLOCKED");
	expect(ciCandidateStatus({ ...evidence, statusCheckRollup: [{ ...check, workflowName: "untrusted" }] }, base, base, false)).toBe("BLOCKED");
});

const compat = { sha: "a", subject: "feat(repair): reviewed OmO recipe", files: ["src/modules/repair/recipes/fixture.ts"] };
const feature = { sha: "b", subject: "feat(dashboard): clock", files: ["src/modules/dashboard/clock.ts"] };
const fix = { sha: "c", subject: "fix(usage): quota", files: ["src/modules/usage/index.ts"] };
const release = { version: "0.8.0", lastTag: "v0.8.0", lastTagDate: "2026-09-30T17:00:00Z", now: new Date("2026-10-01T00:00:00Z") };
test("a compat report counts the run's totals, not numbers inside a test name", () => {
	const run = '(pass) grades "Unverified: 3 pass, 0 fail." [0.1ms]\n\n 1597 pass\n 2 skip\n 0 fail\n 10390 expect() calls\n';
	expect(testTotals(run)).toBe("1597 pass, 0 fail");
	expect(testTotals("(pass) 3 pass, 0 fail")).toBeUndefined();
});

test("release planning batches features but isolates compatibility patches", () => {
	expect(classifyCommit(compat).kind).toBe("compat");
	expect(classifyCommit(feature).kind).toBe("feature");
	expect(classifyCommit(fix).kind).toBe("fix");
	expect(planRelease({ ...release, commits: [fix, compat] })).toMatchObject({ decision: "release", lane: "main", next: "0.8.1" });
	expect(planRelease({ ...release, commits: [feature, compat] })).toMatchObject({ decision: "release", lane: "maintenance", next: "0.8.1", branch: "release/0.8" });
	expect(planRelease({ ...release, commits: [feature] })).toMatchObject({ decision: "hold", next: "0.9.0", holdUntil: "2026-10-07" });
	expect(planRelease({ ...release, commits: [fix], urgent: true })).toMatchObject({ decision: "release", next: "0.8.1" });
	expect(bumpVersion("1.2.3", "major")).toBe("2.0.0");
});

test("version selection and upstream gaps use numeric release ordering", () => {
	expect(newestVersion({ beta: "5.1.0", latest: "5.1.10" })).toBe("5.1.10");
	expect(lastReleaseTag(["v0.9.0", "v0.10.0", "latest"])).toBe("v0.10.0");
	const registry = { distTags: { latest: "5.1.6" }, versions: ["5.1.5", "5.1.6", "5.2.0-beta.1"] };
	expect(upstreamStatus(registry, ["5.1.5"])).toMatchObject({ newest: "5.1.6", upToDate: false, unreviewed: [{ version: "5.1.6" }] });
	expect(upstreamStatus(registry, ["5.1.6"])).toMatchObject({ upToDate: true, unreviewed: [] });
});

test("release notes extraction uses section boundaries and release gates", () => {
	const body = "### Added\n\n- FIXTURE_VALUE\n";
	const changelog = `## [Unreleased]\n\n## [0.5.0] - 2026-09-28\n\n${body}\n## [0.4.1]\n\n- OLD_VALUE\n\n[0.5.0]: https://example.invalid\n`;
	expect(releaseNotes(changelog, "0.5.0")).toBe(body);
	expect(releaseNotes(changelog, "Unreleased")).toBeUndefined();
	expect(releaseNotes(changelog, "0.5.1")).toBeUndefined();
	const candidate = { version: "0.5.0", notes: body, visibility: "PRIVATE", allowPublic: false };
	expect(releaseProblems(candidate)).toEqual([]);
	expect(releaseProblems({ ...candidate, visibility: "PUBLIC" })).toHaveLength(1);
	expect(releaseProblems({ ...candidate, notes: undefined })).toHaveLength(1);
	expect(releaseProblems({ ...candidate, version: "main" })).toHaveLength(1);
});
