import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extensionDataDir } from "../src/shared/paths.ts";
import { forceUpdateBundled, installBundledSkills, isBundledSource, outdatedBundledSkills, skillTreeHash } from "../src/modules/manager/skill-import.ts";
import { SkillManager, type SkillRoot } from "../src/modules/manager/skills.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function sandbox() {
	const root = mkdtempSync(join(tmpdir(), "omo-mods-bundled-"));
	dirs.push(root);
	const agentDir = join(root, "agent");
	const pkg = join(root, "pkg");
	const custom = join(root, "custom");
	mkdirSync(agentDir, { recursive: true });
	mkdirSync(pkg, { recursive: true });
	return { root, agentDir, pkg, custom, manager: (roots?: SkillRoot[]) => new SkillManager(agentDir, root, roots ?? [{ origin: "custom", label: "Custom", path: custom, writable: true }]) };
}

function writeSkill(dir: string, name: string, body: string, extraFrontmatter = ""): void {
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: "${name} does things"\n${extraFrontmatter}---\n\n${body}\n`);
}

function trashedBodies(agentDir: string): string[] {
	const trash = join(extensionDataDir(agentDir), "manager", "trash");
	if (!existsSync(trash)) return [];
	return readdirSync(trash)
		.filter((entry) => !entry.endsWith(".json"))
		.map((entry) => readFileSync(join(trash, entry, "SKILL.md"), "utf8"));
}

describe("bundled skill updates", () => {
	test("an unedited copy is replaced by the newer shipped version and the old one lands in the trash", () => {
		const box = sandbox();
		const skills = box.manager();
		writeSkill(join(box.pkg, "skills", "alpha"), "alpha", "v1 body");
		expect(installBundledSkills(skills, box.pkg)).toEqual({ installed: ["alpha"], updated: [], outdated: [], retired: [], retained: [] });
		const target = join(box.custom, "alpha");
		expect(skills.provenance()[target]?.hash).toBe(skillTreeHash(target));

		writeSkill(join(box.pkg, "skills", "alpha"), "alpha", "v2 body");
		const second = installBundledSkills(skills, box.pkg);

		expect(second).toEqual({ installed: [], updated: ["alpha"], outdated: [], retired: [], retained: [] });
		expect(readFileSync(join(target, "SKILL.md"), "utf8")).toContain("v2 body");
		expect(trashedBodies(box.agentDir).some((body) => body.includes("v1 body"))).toBe(true);
		expect(skills.provenance()[target]?.hash).toBe(skillTreeHash(join(box.pkg, "skills", "alpha")));
		expect(installBundledSkills(skills, box.pkg)).toEqual({ installed: [], updated: [], outdated: [], retired: [], retained: [] });
	});

	test("an edited copy is left alone and reported outdated until it is forced", () => {
		const box = sandbox();
		const skills = box.manager();
		writeSkill(join(box.pkg, "skills", "alpha"), "alpha", "v1 body");
		installBundledSkills(skills, box.pkg);
		const target = join(box.custom, "alpha");
		writeFileSync(join(target, "SKILL.md"), readFileSync(join(target, "SKILL.md"), "utf8") + "my own note\n");
		writeSkill(join(box.pkg, "skills", "alpha"), "alpha", "v2 body");

		expect(installBundledSkills(skills, box.pkg)).toEqual({ installed: [], updated: [], outdated: ["alpha"], retired: [], retained: [] });
		expect(readFileSync(join(target, "SKILL.md"), "utf8")).toContain("my own note");
		expect(outdatedBundledSkills(skills, box.pkg)).toEqual(["alpha"]);

		const { trashId } = forceUpdateBundled(skills, "alpha", box.pkg);
		expect(readFileSync(join(target, "SKILL.md"), "utf8")).toContain("v2 body");
		expect(outdatedBundledSkills(skills, box.pkg)).toEqual([]);
		expect(trashedBodies(box.agentDir).some((body) => body.includes("my own note"))).toBe(true);
		expect(trashId).toContain("alpha");
	});

	test("ignores caches when hashing and never touches a user-owned copy of the same name", () => {
		const box = sandbox();
		writeSkill(join(box.pkg, "skills", "alpha"), "alpha", "v1 body");
		const a = skillTreeHash(join(box.pkg, "skills", "alpha"));
		mkdirSync(join(box.pkg, "skills", "alpha", "__pycache__"));
		writeFileSync(join(box.pkg, "skills", "alpha", "__pycache__", "x.pyc"), "junk");
		writeFileSync(join(box.pkg, "skills", "alpha", ".DS_Store"), "junk");
		expect(skillTreeHash(join(box.pkg, "skills", "alpha"))).toBe(a);

		const skills = box.manager();
		writeSkill(join(box.custom, "alpha"), "alpha", "mine entirely");
		expect(installBundledSkills(skills, box.pkg)).toEqual({ installed: [], updated: [], outdated: [], retired: [], retained: [] });
		expect(readFileSync(join(box.custom, "alpha", "SKILL.md"), "utf8")).toContain("mine entirely");
	});

	test("retires an unedited bundled skill the package no longer ships", () => {
		const box = sandbox();
		const skills = box.manager();
		writeSkill(join(box.pkg, "skills", "alpha"), "alpha", "v1 body");
		installBundledSkills(skills, box.pkg);
		rmSync(join(box.pkg, "skills", "alpha"), { recursive: true, force: true });
		writeSkill(join(box.pkg, "skills", "beta"), "beta", "beta body");

		const result = installBundledSkills(skills, box.pkg);

		expect(result.retired).toEqual(["alpha"]);
		expect(result.retained).toEqual([]);
		expect(existsSync(join(box.custom, "alpha"))).toBe(false);
		expect(skills.provenance()[join(box.custom, "alpha")]).toBeUndefined();
		expect(trashedBodies(box.agentDir).some((body) => body.includes("v1 body"))).toBe(true);
		expect(existsSync(join(box.custom, "beta", "SKILL.md"))).toBe(true);
	});

	test("keeps an edited retired copy once as user-owned and stops reporting it", () => {
		const box = sandbox();
		const skills = box.manager();
		writeSkill(join(box.pkg, "skills", "alpha"), "alpha", "v1 body");
		installBundledSkills(skills, box.pkg);
		const target = join(box.custom, "alpha");
		writeFileSync(join(target, "SKILL.md"), readFileSync(join(target, "SKILL.md"), "utf8") + "my own note\n");
		rmSync(join(box.pkg, "skills", "alpha"), { recursive: true, force: true });
		writeSkill(join(box.pkg, "skills", "beta"), "beta", "beta body");

		const result = installBundledSkills(skills, box.pkg);

		expect(result.retired).toEqual([]);
		expect(result.retained).toEqual(["alpha"]);
		expect(readFileSync(join(target, "SKILL.md"), "utf8")).toContain("my own note");
		expect(skills.provenance()[target]).toBeUndefined();
		expect(installBundledSkills(skills, box.pkg).retained).toEqual([]);
	});

	test("only this package's bundled tag counts as a bundled source", () => {
		expect(isBundledSource("omo-mods (bundled)")).toBe(true);
		expect(isBundledSource("https://github.com/someone/skills")).toBe(false);
	});

	test("overrides-native installs over a read-only OmO skill but never over a user-owned one", () => {
		const box = sandbox();
		const defaultRoot = join(box.root, "default");
		const userRoot = join(box.root, "user");
		const roots: SkillRoot[] = [
			{ origin: "default", label: "OmO default", path: defaultRoot, writable: false },
			{ origin: "custom", label: "Custom", path: box.custom, writable: true },
			{ origin: "user", label: "User", path: userRoot, writable: true },
		];
		const override = "metadata:\n  omo-mods: overrides-native\n";
		writeSkill(join(box.pkg, "skills", "native-over"), "native-over", "better", override);
		writeSkill(join(box.pkg, "skills", "plain"), "plain", "plain bundled");
		writeSkill(join(box.pkg, "skills", "user-owned"), "user-owned", "bundled", override);
		writeSkill(join(defaultRoot, "native-over"), "native-over", "native");
		writeSkill(join(defaultRoot, "plain"), "plain", "native");
		writeSkill(join(userRoot, "user-owned"), "user-owned", "user copy");

		const result = installBundledSkills(box.manager(roots), box.pkg);

		expect(result.installed).toEqual(["native-over"]);
		expect(existsSync(join(box.custom, "plain"))).toBe(false);
		expect(existsSync(join(box.custom, "user-owned"))).toBe(false);
		expect(readFileSync(join(userRoot, "user-owned", "SKILL.md"), "utf8")).toContain("user copy");
	});
});
