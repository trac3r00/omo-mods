import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { skillTreeHash } from "../src/modules/manager/skill-import.ts";
import { referencedSkills, type SkillFinding, type SkillHealth } from "../src/modules/manager/skill-health.ts";

const CLI = resolve(import.meta.dir, "..", "bin", "omo-mods.ts");
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

interface Fixture { base: string; native: string; custom: string; user: string; agentDir: string }

function fixture(): Fixture {
	const base = mkdtempSync(join(tmpdir(), "omo-skill-health-"));
	roots.push(base);
	return { base, native: join(base, "omo-ai", "plugin", "skills"), custom: join(base, "home", ".agents", "skills"), user: join(base, "agent", "skills"), agentDir: join(base, "agent") };
}

function skill(root: string, name: string, description: string, version = "1.0.0"): string {
	const dir = join(root, name);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: "${description}"\nversion: ${version}\n---\n\n# ${name}\n`);
	return dir;
}

function recordBundled(f: Fixture, dirs: string[]): void {
	const imports: Record<string, unknown> = {};
	for (const dir of dirs) imports[dir] = { source: "omo-mods (bundled)", importedAt: 1, hash: skillTreeHash(dir) };
	mkdirSync(join(f.agentDir, "omo-mods", "manager"), { recursive: true });
	writeFileSync(join(f.agentDir, "omo-mods", "manager", "imports.json"), JSON.stringify(imports));
}

function health(f: Fixture, ...args: string[]) {
	const result = Bun.spawnSync([process.execPath, CLI, "skills", "health", ...args], {
		cwd: f.base,
		env: { PATH: process.env.PATH ?? "", HOME: join(f.base, "home"), USERPROFILE: join(f.base, "home"), OMO_AI_ROOT: join(f.base, "omo-ai"), OMO_CODING_AGENT_DIR: f.agentDir },
	});
	return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() };
}

test("a healthy skill set exits 0 and changes nothing", () => {
	const f = fixture();
	skill(f.native, "git", "Local git. Use for commits. Not for pull requests (github).");
	skill(f.native, "github", "Pull requests. Use for GitHub.");
	const herdr = skill(f.custom, "herdr", "Drive Herdr. Use when driving panes. Not for process lists (git).", "1.3.0");
	recordBundled(f, [herdr]);
	const before = readFileSync(join(herdr, "SKILL.md"), "utf8");
	const result = health(f, "--json");
	expect(result.err).toBe("");
	expect(result.code).toBe(0);
	expect(JSON.parse(result.out)).toEqual({ active: 3, findings: [], problems: 0 } satisfies SkillHealth);
	expect(readFileSync(join(herdr, "SKILL.md"), "utf8")).toBe(before);
	expect(health(f).out).toContain("Healthy; no files changed.");
});

test("shadowed copies and routes to retired skills are reported with the owner's fix", () => {
	const f = fixture();
	skill(f.native, "git", "Local git. Use for commits.", "1.0.0");
	const herdr = skill(f.custom, "herdr", "Drive Herdr. Use when driving panes. Not for process lists (session-finder).", "1.2.0");
	const edited = skill(f.custom, "edited", "Mine. Use for x. Not for y ($gone).");
	recordBundled(f, [herdr, edited]);
	writeFileSync(join(f.custom, "edited", "extra.md"), "edited after install");
	skill(f.custom, "notes", "Notes. Use for notes.", "1.0.0");
	skill(f.user, "notes", "Notes. Use for notes.", "1.0.0");
	skill(f.user, "git", "Local git. Use for commits.", "2.0.0");

	const result = health(f, "--json");
	expect(result.code).toBe(1);
	const report = JSON.parse(result.out) as SkillHealth;
	const find = (kind: SkillFinding["kind"], skillName: string) => report.findings.find((x) => x.kind === kind && x.skill === skillName);

	const retired = find("broken-reference", "herdr");
	expect(retired).toMatchObject({ level: "problem", owner: "bundled" });
	expect(retired?.detail).toContain('"session-finder"');
	expect(retired?.fix).toContain("omo-mods update");

	const gone = find("broken-reference", "edited");
	expect(gone).toMatchObject({ level: "problem", owner: "edited-bundled" });
	expect(gone?.detail).toContain('"gone"');
	expect(gone?.fix).toContain(join(f.custom, "edited", "SKILL.md"));

	const hiddenNewer = find("shadowed", "git");
	expect(hiddenNewer).toMatchObject({ level: "problem", owner: "user", path: join(f.user, "git") });
	expect(hiddenNewer?.detail).toContain("v1.0.0");
	expect(hiddenNewer?.detail).toContain("v2.0.0");
	expect(hiddenNewer?.fix).toContain("native");

	expect(find("shadowed", "notes")).toMatchObject({ level: "note", path: join(f.user, "notes") });
	expect(report.problems).toBe(3);
	expect(report.findings.some((x) => x.skill === "git" && x.kind === "broken-reference")).toBe(false);

	const text = health(f);
	expect(text.code).toBe(1);
	expect(text.out).toContain("3 skill problem(s) need attention; no files changed.");
});

test("a route to a disabled skill names the disabled state; unknown arguments are refused", () => {
	const f = fixture();
	skill(f.native, "git", "Local git. Use for commits.");
	skill(f.custom, "herdr", "Drive Herdr. Use when driving panes. Not for logs (watcher).");
	mkdirSync(join(f.agentDir, "omo-mods", "manager", "disabled", "custom"), { recursive: true });
	skill(join(f.agentDir, "omo-mods", "manager", "disabled", "custom"), "watcher", "Watch. Use for watching.");
	const report = JSON.parse(health(f, "--json").out) as SkillHealth;
	expect(report.findings.map((x) => [x.skill, x.detail.includes("is disabled"), x.fix])).toEqual([["herdr", true, "Enable watcher in /skills."]]);
	expect(health(f, "--fix").code).toBe(2);
});

test("descriptions route only through their Not-for boundary and $skill tokens", () => {
	expect(referencedSkills("Drive Herdr (hc) panes. Use when (x). Not for process lists (session-finder) or (Claude, Codex). Prefer $max-build.")).toEqual(["session-finder", "max-build"]);
	expect(referencedSkills("Not for AGENTS.md (init-deep). Not for e.g. (a b), costs $5.")).toEqual(["init-deep"]);
});
