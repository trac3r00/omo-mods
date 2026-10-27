import { expect, test } from "bun:test";
import { repairRecipeCheck } from "../scripts/compat.ts";
import { formatPortResult } from "../scripts/port-check.ts";

const recipes = [{ engineVersion: "2026.10.10-6", omoVersion: "5.1.24", scope: "account-routing" }] as const;

test("compatibility reports scoped maintenance separately from full routing qualification", () => {
	const scoped = [{ engineVersion: "2026.10.23-1", omoVersion: "5.1.45", scope: "account-management" }] as const;
	expect(repairRecipeCheck("5.1.45", "2026.10.23-1", scoped, "patched")).toMatchObject({ ok: true, scope: "account-management" });
});

test("repair recipe passes when an exact reviewed candidate was applied", () => {
	const result = repairRecipeCheck("5.1.24", "2026.10.10-6", recipes, "patched");
	expect(result).toMatchObject({ name: "repair recipe", ok: true, detail: "patched" });
});

test("repair recipe fails when OmO changes but the engine build is reused", () => {
	const result = repairRecipeCheck("5.1.28", "2026.10.10-6", recipes);
	expect(result.name).toBe("repair recipe");
	expect(result.ok).toBe(false);
	expect(result.detail).toContain("scripts/port-check.ts 5.1.28");
});

test("repair recipe fails when an exact recipe could not apply", () => {
	const result = repairRecipeCheck("5.1.24", "2026.10.10-6", recipes, "unsupported");
	expect(result.ok).toBe(false);
	expect(result.detail).toContain("unsupported");
});

test("port result counts files and edits from the qualified candidate", () => {
	expect(formatPortResult({ kind: "clean", files: 4, edits: 7 })).toBe("clean port: 4 files, 7 edits");
});

test("port result names every failed edit", () => {
	expect(formatPortResult({ kind: "manual", failures: ["dist/a.js: first", "plugin/b.js: second"] }))
		.toBe("needs manual rebase:\n- dist/a.js: first\n- plugin/b.js: second");
});
