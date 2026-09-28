import { expect, test } from "bun:test";
import { publishProblems } from "../scripts/publish-guard.mjs";

const release = { registry: "https://registry.example.test/registry/", allowPublic: false, version: "0.4.1", changelog: "## [0.4.1] - 2026-09-27\n", dirty: [] as string[] };

test("a committed release with a changelog entry may go to a private registry", () => {
	expect(publishProblems(release)).toEqual([]);
});

test("public npm is refused unless the publish is explicitly public", () => {
	const toPublic = { ...release, registry: "https://registry.npmjs.org/" };
	expect(publishProblems(toPublic).join("\n")).toContain("refusing public npm");
	expect(publishProblems({ ...toPublic, allowPublic: true })).toEqual([]);
});

test("a missing changelog entry, uncommitted changes, or no registry are refused", () => {
	expect(publishProblems({ ...release, changelog: "## [0.4.0]" }).join("\n")).toContain('no "## [0.4.1]" section');
	expect(publishProblems({ ...release, dirty: [" M src/index.ts"] }).join("\n")).toContain("M src/index.ts");
	expect(publishProblems({ ...release, registry: undefined }).join("\n")).toContain("no target registry");
});
