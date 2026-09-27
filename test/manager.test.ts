import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { managerSections } from "../src/modules/manager/section.ts";
import { parseFrontmatter, SkillManager, type SkillRoot } from "../src/modules/manager/skills.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function sandbox() {
	const root = mkdtempSync(join(tmpdir(), "omo-ext-mgr-"));
	dirs.push(root);
	const agentDir = join(root, "agent");
	const cwd = join(root, "project");
	mkdirSync(agentDir, { recursive: true });
	mkdirSync(cwd, { recursive: true });
	return { root, agentDir, cwd };
}

function writeSkill(dir: string, name: string, description = `${name} does things`): void {
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: "${description}"\n---\n\n# ${name}\n`);
}

describe("SkillManager", () => {
	function manager() {
		const box = sandbox();
		const roots: SkillRoot[] = [
			{ origin: "default", label: "OmO default", path: join(box.root, "default"), writable: false },
			{ origin: "custom", label: "Custom", path: join(box.root, "custom"), writable: true },
		];
		writeSkill(join(box.root, "default", "frontend"), "frontend");
		writeSkill(join(box.root, "custom", "frontend"), "frontend", "my frontend");
		writeSkill(join(box.root, "custom", "notes"), "notes");
		return { box, skills: new SkillManager(box.agentDir, box.cwd, roots) };
	}

	test("lists every root, flags name collisions, and parses front matter", () => {
		const { skills } = manager();
		const list = skills.list();
		expect(list.map((s) => `${s.origin}:${s.name}`)).toEqual(["default:frontend", "custom:frontend", "custom:notes"]);
		expect(list[1]?.shadowedBy).toContain("OmO default");
		expect(parseFrontmatter('---\nname: x\ndescription: "a: b"\n---')).toEqual({ name: "x", description: "a: b" });
	});

	test("defaults are read-only until forked; custom skills edit, disable, delete and restore", () => {
		const { box, skills } = manager();
		const defaultPath = join(box.root, "default", "frontend");
		expect(() => skills.save(defaultPath, "---\nname: frontend\ndescription: x\n---")).toThrow("read-only");

		const notes = join(box.root, "custom", "notes");
		expect(() => skills.save(notes, "no front matter")).toThrow("name and description");
		skills.save(notes, "---\nname: notes\ndescription: better\n---\nbody");
		expect(skills.list().find((s) => s.name === "notes")?.description).toBe("better");

		const disabledAt = skills.setEnabled(notes, false);
		expect(existsSync(notes)).toBe(false);
		expect(skills.list().find((s) => s.name === "notes")?.enabled).toBe(false);
		skills.setEnabled(disabledAt, true);
		expect(existsSync(notes)).toBe(true);

		const { trashId } = skills.remove(notes);
		expect(skills.list().some((s) => s.name === "notes")).toBe(false);
		expect(skills.restore(trashId)).toBe(notes);
		expect(readFileSync(join(notes, "SKILL.md"), "utf8")).toContain("better");
	});

	test("installs bundled skills only where no skill of that name exists, with provenance", () => {
		const box = sandbox();
		const custom = join(box.root, "custom");
		writeSkill(join(custom, "herdr"), "herdr", "user copy");
		const skills = new SkillManager(box.agentDir, box.cwd, [{ origin: "custom", label: "Custom", path: custom, writable: true }]);
		expect(skills.installBundled()).toEqual([
			"apple-home",
			"apple-suite",
			"apple-tv",
			"appshot",
			"browser-aside",
			"coding-agent-sessions",
			"discord-messenger",
			"fable-init",
			"finder",
			"iphone-mirroring",
			"kakao-messenger",
			"luna-init",
			"macos-settings",
			"moffice",
			"opus-init",
			"phone-facetime",
			"pro-review",
			"project-management",
			"session-finder",
			"slack-messenger",
			"software-developer",
			"sol-init",
			"spotify",
			"sys-health",
		]);
		expect(readFileSync(join(custom, "herdr", "SKILL.md"), "utf8")).toContain("user copy");
		expect(skills.list().find((s) => s.name === "pro-review")?.imported?.source).toBe("omo-extension (bundled)");
		expect(skills.installBundled()).toEqual([]);
	});

	test("leaves a dangling user symlink alone and still installs the rest", () => {
		const box = sandbox();
		const custom = join(box.root, "custom");
		mkdirSync(custom, { recursive: true });
		symlinkSync(join(box.root, "gone", "skill"), join(custom, "kakao-messenger"));
		const skills = new SkillManager(box.agentDir, box.cwd, [{ origin: "custom", label: "Custom", path: custom, writable: true }]);
		const installed = skills.installBundled();
		expect(installed).not.toContain("kakao-messenger");
		expect(installed).toContain("sys-health");
		expect(lstatSync(join(custom, "kakao-messenger")).isSymbolicLink()).toBe(true);
	});

	test("shadows the native transcript router without replacing user skills", () => {
		const box = sandbox();
		const defaultRoot = join(box.root, "default");
		const custom = join(box.root, "custom");
		writeSkill(join(defaultRoot, "coding-agent-sessions"), "coding-agent-sessions", "native transcript router");
		const skills = new SkillManager(box.agentDir, box.cwd, [
			{ origin: "default", label: "OmO default", path: defaultRoot, writable: false },
			{ origin: "custom", label: "Custom", path: custom, writable: true },
		]);

		expect(skills.installBundled()).toContain("coding-agent-sessions");
		expect(readFileSync(join(custom, "coding-agent-sessions", "SKILL.md"), "utf8")).toContain("Disabled native router");
		expect(skills.installBundled()).toEqual([]);

		const userCopy = join(box.root, "user");
		writeSkill(join(userCopy, "coding-agent-sessions"), "coding-agent-sessions", "user transcript router");
		const userManager = new SkillManager(box.agentDir, box.cwd, [
			{ origin: "default", label: "OmO default", path: defaultRoot, writable: false },
			{ origin: "custom", label: "Custom", path: userCopy, writable: true },
		]);
		expect(userManager.installBundled()).not.toContain("coding-agent-sessions");
		expect(readFileSync(join(userCopy, "coding-agent-sessions", "SKILL.md"), "utf8")).toContain("user transcript router");
	});

	test("creates a skill scaffold and rejects unsafe names", () => {
		const { skills } = manager();
		const path = skills.create("release-notes", 'Use when "shipping"');
		expect(parseFrontmatter(readFileSync(join(path, "SKILL.md"), "utf8")).name).toBe("release-notes");
		expect(() => skills.create("../escape", "x")).toThrow();
	});

	test("imports from a local folder with preview, records provenance, and refuses silent overwrite", async () => {
		const { box, skills } = manager();
		const pack = join(box.root, "pack");
		writeSkill(join(pack, "skills", "alpha"), "alpha");
		writeSkill(join(pack, "skills", "notes"), "notes");
		mkdirSync(join(pack, "skills", "alpha", "scripts"));
		const candidates = await skills.inspect(pack);
		expect(candidates.map((c) => [c.name, c.exists, c.hasScripts])).toEqual([
			["alpha", false, true],
			["notes", true, false],
		]);
		await expect(skills.import(pack)).rejects.toThrow("already exists");
		expect(await skills.import(pack, { names: ["alpha"] })).toEqual(["alpha"]);
		expect(skills.list().find((s) => s.name === "alpha")?.imported?.source).toBe(pack);
		expect(await skills.import(pack, { names: ["notes"], overwrite: true })).toEqual(["notes"]);
	});
});

describe("skills section responses", () => {
	test("delete and fork return the state after the change, not before", async () => {
		const box = sandbox();
		const custom = join(box.root, "custom");
		const roots: SkillRoot[] = [
			{ origin: "default", label: "OmO default", path: join(box.root, "default"), writable: false },
			{ origin: "custom", label: "Custom", path: custom, writable: true },
		];
		writeSkill(join(custom, "notes"), "notes");
		writeSkill(join(box.root, "default", "frontend"), "frontend");
		const managers = { skills: new SkillManager(box.agentDir, box.cwd, roots) };
		const section = managerSections(() => managers).find((s) => s.id === "skills");
		if (!section?.action) throw new Error("skills section missing");
		const names = (r: unknown) => ((r as { state: { skills: Array<{ name: string; origin: string }> } }).state.skills).map((s) => `${s.origin}:${s.name}`);
		expect(names(await section.action("delete", { path: join(custom, "notes") }))).not.toContain("custom:notes");
		expect(names(await section.action("fork", { path: join(box.root, "default", "frontend") }))).toContain("custom:frontend");
	});
});
