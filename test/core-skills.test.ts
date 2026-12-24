import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join, relative, resolve, sep } from "node:path";
import { slashPath } from "../src/shared/paths.ts";
import { allowedAnswers, catalogSkills, grade, isValidAnswer, leftOut } from "../bench/skills/routing.ts";
import { isIncompleteRun, readSkillPath } from "../bench/skills/exec/run.ts";
import { readGroupManifest, SKILL_GROUPS } from "../src/modules/manager/skill-groups.ts";

// OmO lists a large skill catalog one line per skill and cuts each description at 160 characters, so a description
// that fits whole keeps both its trigger and its boundary in every session prompt. Explicit-only skills are never listed.
const EXPLICIT_LIMIT = 280;
const ROOT = resolve(import.meta.dir, "..");
const LINE_LIMIT = 160;

interface Skill { name: string; dir: string; description: string; explicit: boolean; body: string }

function readSkill(dir: string): Skill {
	const text = readFileSync(join(dir, "SKILL.md"), "utf8");
	const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
	if (!match?.[1]) throw new Error(`${dir}: missing frontmatter`);
	const meta = Bun.YAML.parse(match[1]) as Record<string, unknown>;
	return { name: String(meta.name), dir, description: String(meta.description ?? "").trim(), explicit: meta["disable-model-invocation"] === true, body: text.slice(match[0].length) };
}

function contractIssues(skill: Skill, folder: string): string[] {
	const issues: string[] = [];
	const { description: d } = skill;
	if (skill.name !== folder) issues.push(`name ${skill.name} differs from folder ${folder}`);
	if (d.includes("\n")) issues.push("description spans lines");
	const limit = skill.explicit ? EXPLICIT_LIMIT : LINE_LIMIT;
	if (d.length > limit) issues.push(`description is ${d.length} > ${limit} characters`);
	if (!/(?:^|[.;] )Use (?:when|for|only)\b/.test(d)) issues.push("description has no Use when/for/only trigger");
	if (skill.explicit && !/(?:^|[.;] )Use only\b/.test(d)) issues.push("explicit-only description needs a `Use only as $<name>` trigger");
	if (!skill.explicit && !/(?:^|[.;] )Not for\b/.test(d)) issues.push("description has no Not for boundary");
	if (Buffer.byteLength(skill.body) > 20 * 1024) issues.push("body over 20 KiB");
	for (const line of skill.body.split("\n")) {
		if (line.trimStart().startsWith(">")) continue; // quoted templates are written into the target project
		for (const [, link] of line.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
			if (link && !/^[a-z]+:/i.test(link) && !existsSync(resolve(skill.dir, link))) issues.push(`broken link ${link}`);
		}
	}
	return issues;
}

const modesOf = (skill: Skill): string[] => readdirSync(skill.dir).filter((d) => existsSync(join(skill.dir, d, "MODE.md"))).sort();

// A skill is copied alone into users' skill folders, so nothing in it may reach outside it or name a real home directory.
const EXAMPLE_HOMES = new Set(["x", "me", "ci"]);

function folderIssues(skill: Skill): string[] {
	const issues: string[] = [];
	for (const file of readdirSync(skill.dir, { recursive: true, encoding: "utf8" }).sort()) {
		const path = join(skill.dir, file);
		if (!statSync(path).isFile()) continue;
		const bytes = readFileSync(path);
		if (bytes.includes(0)) continue;
		const at = slashPath(relative(ROOT, path));
		bytes.toString("utf8").split("\n").forEach((line, i) => {
			for (const [home, user] of line.matchAll(/\/(?:Users|home)\/([^/\s"'`)]+)/g)) {
				if (!EXAMPLE_HOMES.has(user as string)) issues.push(`${at}:${i + 1}: machine path ${home}; use <skill-dir>, ~ or a placeholder`);
			}
		});
		if (!/\.[cm]?[jt]s$/.test(file)) continue;
		for (const [, , spec] of bytes.toString("utf8").matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)(["'])([^"'\n]+)\1/gm)) {
			const s = spec as string;
			const inside = /^[./]/.test(s) ? resolve(path, "..", s).startsWith(`${skill.dir}${sep}`) : isBuiltin(s) || s.startsWith("bun:");
			if (!inside) issues.push(`${at}: imports ${s}, which a copied skill folder does not have; vendor it into the skill or use a node: builtin`);
		}
	}
	for (const mode of modesOf(skill)) {
		if (!existsSync(join(ROOT, "bench/skills/exec", skill.name, mode, "grade.ts"))) issues.push(`mode ${mode} has no executed-bench unit: add bench/skills/exec/${skill.name}/${mode}/ (layout in bench/skills/exec/run.ts) and calibrate it`);
	}
	return issues;
}

const folders = readdirSync(join(ROOT, "skills")).filter((name) => existsSync(join(ROOT, "skills", name, "SKILL.md"))).sort();
const skills = folders.map((folder) => readSkill(join(ROOT, "skills", folder)));

test.each(folders)("%s keeps its routing line, links, folder and bench units in contract", (folder) => {
	const skill = skills[folders.indexOf(folder)] as Skill;
	expect([...contractIssues(skill, folder), ...folderIssues(skill)]).toEqual([]);
});

/** Lines that send work to an agent OmO retired. Fenced quotes, benchmark records and sections titled Historical keep the names of their day. */
function retiredAgents(text: string): string[] {
	let fence = "";
	let historical = false;
	return text.split("\n").filter((line) => {
		const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] ?? "";
		const fenced = fence !== "";
		if (!fenced) fence = mark;
		else if (mark.startsWith(fence) && line.trim() === mark) fence = "";
		if (!fenced && !mark && /^#+ /.test(line)) historical = /^#+ Historical\b/.test(line);
		return !fenced && !historical && line.includes("`librarian`");
	});
}

test("no bundled skill sends work to the librarian agent, which explore replaced in OmO 5.1.168", () => {
	expect(retiredAgents("Use `librarian`.\n## Historical tiers\n`librarian`\n## Now\n```\n`librarian`\n```\nnow `explore`")).toEqual(["Use `librarian`."]);
	const stale = folders.flatMap((folder) => readdirSync(join(ROOT, "skills", folder), { recursive: true, encoding: "utf8" })
		.filter((file) => file.endsWith(".md") && !slashPath(file).endsWith("references/bench.md"))
		.flatMap((file) => retiredAgents(readFileSync(join(ROOT, "skills", folder, file), "utf8")).map((line) => `${folder}/${file}: ${line.trim()}`)));
	expect(stale).toEqual([]);
});

test("a description cut by the catalog fails the contract", () => {
	const skill = { name: "x", dir: ROOT, explicit: false, body: "" };
	expect(contractIssues({ ...skill, description: "Do x. Use when asked for x. Not for y (z)." }, "x")).toEqual([]);
	expect(contractIssues({ ...skill, description: `Do x ${"very ".repeat(30)}well. Use when asked for x. Not for y (z).` }, "x")).toEqual([expect.stringMatching(/^description is \d+ > 160 characters$/)]);
	expect(contractIssues({ ...skill, description: "Do x. Use when asked for x." }, "x")).toEqual(["description has no Not for boundary"]);
	expect(contractIssues({ ...skill, explicit: true, description: "Do x. Use when invoked as $x." }, "x")).toEqual(["explicit-only description needs a `Use only as $<name>` trigger"]);
});

const manifest = readGroupManifest(ROOT);
const groupOf = (name: string): string => SKILL_GROUPS.find((group) => manifest[group].skills.includes(name)) ?? "none";

test("every bundled skill is in exactly one skill group", () => {
	const listed = SKILL_GROUPS.flatMap((group) => manifest[group].skills);
	expect([
		...folders.filter((name) => listed.filter((n) => n === name).length !== 1).map((name) => `skills/groups.json must list ${name} in exactly one group`),
		...listed.filter((name) => !folders.includes(name)).map((name) => `skills/groups.json lists ${name}, which is not a bundled skill`),
	]).toEqual([]);
});

test("the routing bench catalog follows a skill-group choice and always keeps core", () => {
	expect(catalogSkills(leftOut(undefined, undefined))).toEqual(folders);
	const coreOnly = catalogSkills(leftOut(undefined, ["core"]));
	expect(coreOnly).toEqual(manifest.core.skills.filter((name) => folders.includes(name)).sort());
	expect(catalogSkills(leftOut("max-qa", ["operations"]))).toEqual(folders.filter((name) => name !== "max-qa" && ["core", "operations"].includes(groupOf(name))));
});

test("the catalog lists every bundled skill once with its invocation mode and group", () => {
	const catalog = readFileSync(join(ROOT, "docs/skills.md"), "utf8");
	const rows = [...catalog.matchAll(/^\| `[a-z0-9-]+` \| (?:auto|explicit) \| [a-z]+ \|/gm)].map((m) => m[0]);
	const want = skills.map((s) => `| \`${s.name}\` | ${s.explicit ? "explicit" : "auto"} | ${groupOf(s.name)} |`);
	expect([
		...want.filter((row) => rows.filter((r) => r === row).length !== 1).map((row) => `docs/skills.md Catalog needs exactly one row ${row}`),
		...rows.filter((row) => !want.includes(row)).map((row) => `docs/skills.md Catalog row ${row} matches no skill: fix its mode or group, or delete it`),
	]).toEqual([]);
});

test("max-build's read map names every reference it ships and no other", () => {
	const skill = skills[folders.indexOf("max-build")] as Skill;
	const named = new Set([...skill.body.matchAll(/\b([a-z][a-z-]*\.md)\b/g)].map((m) => m[1] as string));
	for (const notReference of ["x.md", "plan.md", "report.md"]) named.delete(notReference); // the naming rule's placeholder and run outputs
	const shipped = readdirSync(join(skill.dir, "references"));
	expect([
		...shipped.filter((f) => !named.has(f)).map((f) => `references/${f} is never named in SKILL.md: add its Phase 0 read-map trigger or delete the file`),
		...[...named].filter((f) => !shipped.includes(f)).map((f) => `SKILL.md names ${f}, which is not in references/: add the file or fix the name`),
	]).toEqual([]);
});

test("max-build embeds Q's prompt byte for byte from its prompt mode", () => {
	const block = (path: string) => /```text\n(결정을[\s\S]*?)```/.exec(readFileSync(join(ROOT, "skills/max-build", path), "utf8"))?.[1];
	const source = block("references/prompt-builder.md");
	expect(source).toBeString();
	expect(block("SKILL.md") === source ? [] : ["skills/max-build/SKILL.md: Q's prompt differs from references/prompt-builder.md; copy that ```text block back verbatim"]).toEqual([]);
});

// Explicit-only skills are never listed in the catalog, so there is no selection to bench for them.
test("every auto skill and bundle mode has routing-bench cases with a recorded result", () => {
	const cases = JSON.parse(readFileSync(join(ROOT, "bench/skills/routing-cases.json"), "utf8")) as Record<string, { use: string[]; avoid: string[] }>;
	const recorded = new Set<string>();
	for (const file of ["routing.json", "max-routing.json", "dogfood-routing.json", "verify-routing.json"]) {
		const record: { results: { unit: string; request: string; kind: string; answer: string; error?: string }[] } =
			JSON.parse(readFileSync(join(ROOT, "bench/skills/results", file), "utf8"));
		for (const r of record.results) {
			if (!r.error && r.answer.trim()) recorded.add(`${r.unit}\n${r.kind}\n${r.request}`);
		}
	}
	const units = skills.flatMap((s) => [...(s.explicit ? [] : [s.name]), ...modesOf(s).map((d) => `${s.name}/${d}`)]);
	const thin = units.filter((u) => (cases[u]?.use.length ?? 0) < 2 || (cases[u]?.avoid.length ?? 0) < 2);
	const unrun = units.filter((u) => (["use", "avoid"] as const).some((kind) =>
		cases[u]?.[kind].some((request) => !recorded.has(`${u}\n${kind}\n${request}`))));
	expect([
		...thin.map((u) => `${u}: give it at least 2 use and 2 avoid requests in bench/skills/routing-cases.json`),
		...unrun.map((u) => `${u}: record its requests with bun bench/skills/routing.ts`),
	]).toEqual([]);
});

test("routing validity rejects fake skill names on avoid cases and exec detects incomplete runs", () => {
	const allowed = allowedAnswers("init", folders, ["git", "github"]);
	expect(grade("init", "avoid", "not-a-real-skill")).toBe(true);
	expect(isValidAnswer("init", "not-a-real-skill", allowed)).toBe(false);
	expect(isValidAnswer("init", "none", allowed)).toBe(true);
	expect(isValidAnswer("init", "git", allowed)).toBe(true);
	expect(isValidAnswer("init/readme", "readme", allowedAnswers("init/readme", folders, []))).toBe(true);
	expect(isValidAnswer("init/readme", "fake-mode", allowedAnswers("init/readme", folders, []))).toBe(false);

	expect(isIncompleteRun(join(ROOT, "bench/skills/exec/max-build/fixture"), { text: "waiting on child", error: undefined })).toBe(true);
	expect(readSkillPath([{ name: "read", args: { path: "/repo/skills/max-build/SKILL.md" } }], "max-build")).toBe("/repo/skills/max-build/SKILL.md");
	expect(readSkillPath([{ name: "read", args: { path: "/repo/README.md" } }], "max-build")).toBeUndefined();
});
