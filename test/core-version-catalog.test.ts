import { afterEach, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REVIEWED_ENGINES } from "../src/modules/repair/index.ts";
import { RECIPES } from "../src/modules/repair/catalog.ts";
import { applyBadge, loadVersionInputs, renderBadge, renderCompatibility, staleFiles, testedRange, versionCatalog, writeVersionCatalog } from "../scripts/version-catalog.ts";

const repo = join(import.meta.dir, "..");
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const recipes = [
	{ engineVersion: "2026.10.10-6", omoVersion: "5.1.24", scope: "account-routing" as const },
	{ engineVersion: "2026.10.23-1", omoVersion: "5.1.45", scope: "account-management" as const },
];
const inputs = { testedWith: ["2026.10.10-6", "2026.10.16"], reports: [{ senpi: "2026.10.16", omo: "5.1.34" }], recipes };

test("catalog separates tested builds from repairable ones and carries the repair scope", () => {
	expect(versionCatalog(inputs)).toEqual([
		{ engine: "2026.10.10-6", omo: "5.1.24", tested: true, repair: "account-routing" },
		{ engine: "2026.10.16", omo: "5.1.34", tested: true },
		{ engine: "2026.10.23-1", omo: "5.1.45", tested: false, repair: "account-management" },
	]);
});

test("a build whose OmO version cannot be resolved is an error, not a guess", () => {
	expect(() => versionCatalog({ ...inputs, reports: [] })).toThrow("2026.10.16");
});

test("badge and compatibility page speak only for tested builds; a repairable-only build is never in the badge range", () => {
	const rows = versionCatalog(inputs);
	expect(testedRange(rows)).toEqual({ oldest: "5.1.24", newest: "5.1.34" });
	expect(renderBadge(rows)).toContain("OmO%20tested-5.1.24%20to%205.1.34-");
	const page = renderCompatibility(rows);
	expect(page).toContain("| 5.1.45 | 2026.10.23-1 | no | account management only |");
	expect(page).toContain("| 5.1.34 | 2026.10.16 | yes | none |");
	expect(page).toContain("| 5.1.24 | 2026.10.10-6 | yes | full account routing |");
});

test("the README badge line is replaced in place and a README without one is rejected", () => {
	const rows = versionCatalog(inputs);
	const readme = "# t\n[![OmO](https://img.shields.io/badge/OmO-5.1.28-6b4fbb)](x)\n[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)\n";
	const next = applyBadge(readme, rows);
	expect(next.split("\n")).toEqual(["# t", renderBadge(rows), "[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)", ""]);
	expect(() => applyBadge("# no badge\n", rows)).toThrow("badge");
});

test("generation from a package fixture writes the files and detects drift after a new tested build", () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-version-catalog-"));
	roots.push(dir);
	mkdirSync(join(dir, "docs"));
	cpSync(join(repo, "compat"), join(dir, "compat"), { recursive: true });
	writeFileSync(join(dir, "README.md"), readFileSync(join(repo, "README.md")));
	const manifest = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { omoMods: { testedWith: string[] } };
	manifest.omoMods.testedWith = ["2026.10.10-6"];
	writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
	expect(writeVersionCatalog(dir).sort()).toEqual(["README.md", "docs/compatibility.md"]);
	expect(staleFiles(dir)).toEqual([]);
	expect(readFileSync(join(dir, "README.md"), "utf8")).toContain("OmO%20tested-5.1.24-");
	manifest.omoMods.testedWith.push("2026.12.9");
	writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
	expect(staleFiles(dir).sort()).toEqual(["README.md", "docs/compatibility.md"]);
});

test("the committed README badge and docs/compatibility.md match the repository's own version data", () => {
	expect(staleFiles(repo)).toEqual([]);
});

test("every tested engine resolves to an OmO build and the startup reviewed list matches the recipe catalog", () => {
	const rows = versionCatalog(loadVersionInputs(repo));
	const tested = loadVersionInputs(repo).testedWith;
	expect(rows.filter((row) => row.tested).map((row) => row.engine).sort()).toEqual([...tested].sort());
	expect([...REVIEWED_ENGINES].sort()).toEqual(RECIPES.map((recipe) => recipe.engineVersion).sort());
});
