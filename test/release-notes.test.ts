import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { releaseNotes, releaseProblems } from "../scripts/release-notes.mjs";

const changelog = [
	"# Changelog",
	"",
	"## [Unreleased]",
	"",
	"## [0.5.0] - 2026-09-28",
	"",
	"### Added",
	"",
	"- `status`.",
	"",
	"## [0.4.1] - 2026-09-27",
	"",
	"- Repairs for 5.0.1.",
	"",
	"[Unreleased]: https://example.test/compare/v0.5.0...HEAD",
	"[0.5.0]: https://example.test/compare/v0.4.1...v0.5.0",
].join("\n");

test("a version's notes are its section, without the heading, the next section or the link references", () => {
	expect(releaseNotes(changelog, "0.5.0")).toBe("### Added\n\n- `status`.\n");
	expect(releaseNotes(changelog, "0.4.1")).toBe("- Repairs for 5.0.1.\n");
});

test("a missing or empty section has no notes", () => {
	expect(releaseNotes(changelog, "0.9.0")).toBeUndefined();
	expect(releaseNotes(changelog, "Unreleased")).toBeUndefined();
	// A version must not match a longer one sharing its prefix.
	expect(releaseNotes("## [0.5.10] - x\n\n- other\n", "0.5.1")).toBeUndefined();
});

test("every released version in the repository's CHANGELOG has notes", () => {
	const real = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
	const versions = [...real.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1] as string);
	expect(versions.length).toBeGreaterThan(0);
	for (const version of versions) expect(releaseNotes(real, version)).toBeTruthy();
});

test("a release is refused on a public repository, without notes, or for a non-version", () => {
	const ok = { version: "0.5.0", notes: "- x\n", visibility: "PRIVATE", allowPublic: false };
	expect(releaseProblems(ok)).toEqual([]);
	expect(releaseProblems({ ...ok, visibility: "PUBLIC" }).join("\n")).toContain("releases stay private");
	expect(releaseProblems({ ...ok, visibility: "PUBLIC", allowPublic: true })).toEqual([]);
	expect(releaseProblems({ ...ok, notes: undefined }).join("\n")).toContain("no notes");
	expect(releaseProblems({ ...ok, version: "main" }).join("\n")).toContain("not a release version");
});
