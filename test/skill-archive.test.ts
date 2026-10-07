import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportSkills, extractSkillArchive } from "../src/modules/manager/skill-archive.ts";
import { managerSections } from "../src/modules/manager/section.ts";
import { SkillManager, type SkillRoot } from "../src/modules/manager/skills.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function box(): { manager: SkillManager; custom: string } {
	const root = mkdtempSync(join(tmpdir(), "omo-mods-arc-"));
	dirs.push(root);
	const custom = join(root, "custom");
	mkdirSync(join(root, "agent"), { recursive: true });
	const roots: SkillRoot[] = [{ origin: "custom", label: "Custom", path: custom, writable: true }];
	return { manager: new SkillManager(join(root, "agent"), root, roots), custom };
}

describe("skill archives", () => {
	test("export then import-archive round-trips SKILL.md bytes", async () => {
		const a = box();
		const b = box();
		const id = a.manager.create("release-notes", "writes notes");
		const original = readFileSync(join(id, "SKILL.md"));
		const out = await exportSkills(a.manager, ["release-notes"]);
		expect(out.filename).toMatch(/^omo-mods-skills-\d{8}-\d{4}\.tar\.gz$/);
		const action = managerSections(() => ({ skills: b.manager }))[0]?.action;
		const result = (await action?.("import-archive", { base64: out.data.toString("base64") })) as { imported: string[] };
		expect(result.imported).toEqual(["release-notes"]);
		expect(readFileSync(join(b.custom, "release-notes", "SKILL.md")).equals(original)).toBe(true);
		await expect(action?.("import-archive", { base64: out.data.toString("base64") })).rejects.toThrow("already exists");
	});

	test("refuses archives with parent-directory entries", async () => {
		const tmp = mkdtempSync(join(tmpdir(), "omo-mods-evil-"));
		dirs.push(tmp);
		mkdirSync(join(tmp, "a", "b"), { recursive: true });
		writeFileSync(join(tmp, "a", "x"), "x");
		execFileSync("tar", ["-czf", join(tmp, "evil.tar.gz"), "-C", join(tmp, "a", "b"), "../x"]);
		await expect(extractSkillArchive(readFileSync(join(tmp, "evil.tar.gz")))).rejects.toThrow("unsafe");
	});

	test("unknown export name throws", async () => {
		await expect(exportSkills(box().manager, ["nope"])).rejects.toThrow("unknown skill");
	});
});
