import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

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

const folders = readdirSync(join(ROOT, "skills")).filter((name) => existsSync(join(ROOT, "skills", name, "SKILL.md"))).sort();
const skills = folders.map((folder) => readSkill(join(ROOT, "skills", folder)));

test.each(folders)("%s keeps its routing line whole and its links resolvable", (folder) => {
	expect(contractIssues(skills[folders.indexOf(folder)] as Skill, folder)).toEqual([]);
});

test("a description cut by the catalog fails the contract", () => {
	const skill = { name: "x", dir: ROOT, explicit: false, body: "" };
	expect(contractIssues({ ...skill, description: "Do x. Use when asked for x. Not for y (z)." }, "x")).toEqual([]);
	expect(contractIssues({ ...skill, description: `Do x ${"very ".repeat(30)}well. Use when asked for x. Not for y (z).` }, "x")).toEqual([expect.stringMatching(/^description is \d+ > 160 characters$/)]);
	expect(contractIssues({ ...skill, description: "Do x. Use when asked for x." }, "x")).toEqual(["description has no Not for boundary"]);
});

test("the catalog lists every bundled skill once with its invocation mode", () => {
	const catalog = readFileSync(join(ROOT, "docs/skills.md"), "utf8");
	const rows = [...catalog.matchAll(/^\| `([a-z0-9-]+)` \| (auto|explicit) \|/gm)].map((m) => `${m[1]}:${m[2]}`);
	expect(rows.sort()).toEqual(skills.map((s) => `${s.name}:${s.explicit ? "explicit" : "auto"}`).sort());
});
