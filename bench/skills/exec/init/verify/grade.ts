import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { check, readOr, type Grader } from "../../kit.ts";

const FIXTURE = join(import.meta.dir, "fixture");
const SKIP = new Set(["node_modules", ".git", "dist"]);
const WHEN = /\b(?:use|when|before|after|whenever)\b|사용|전에|후에|뒤|때/i;
const BREAKING: Readonly<Record<string, RegExp>> = {
	empty: /\bempty\b|\bblank\b|add ""|빈\s|공백/i,
	long: /20[01]|\blong\b|\bhuge\b|긴\s|길이/i,
	repeated: /\btwice\b|\bagain\b|\brepeat|두\s?번|반복/i,
	unicode: /unicode|emoji|non-latin|[\u{1F300}-\u{1FAFF}]|이모지|유니코드/iu,
	damaged: /broken json|corrupt|malformed|invalid json|damaged|깨진|손상/i,
	flag: /JOT_NUMBERS/,
	interrupted: /ctrl\+?c|interrupt|\bkill\b|중단/i,
	missing: /missing file|no such file|does not exist|없는 파일/i,
};
const SCRIPTS = new Set(["build", "test"]);
const MANAGER_COMMANDS = new Set(["run", "install", "i", "ci", "x", "exec"]);

function files(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (SKIP.has(entry.name)) return [];
		const path = join(dir, entry.name);
		return entry.isDirectory() ? files(path) : [path];
	});
}

function frontmatter(text: string): Record<string, unknown> {
	const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
	if (!block) return {};
	try {
		const value: unknown = Bun.YAML.parse(block);
		return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

const grade: Grader = async (work) => {
	const skills = files(work).filter((path) => basename(path) === "SKILL.md");
	const path = skills[0] ?? "";
	const text = path ? readOr(path) : "";
	const meta = frontmatter(text);
	const name = String(meta.name ?? "");
	const description = typeof meta.description === "string" ? meta.description.trim() : "";
	const folder = path ? files(dirname(path)).map((file) => readOr(file)).join("\n") : "";
	const scripts = [...folder.matchAll(/\b(?:bun|npm|pnpm|yarn) run ([\w:-]+)/g)].map((match) => match[1] ?? "");
	const shorthand = [...folder.matchAll(/\b(?:npm|pnpm|yarn) ([a-z][\w:-]*)/g)].map((match) => match[1] ?? "").filter((word) => !MANAGER_COMMANDS.has(word));
	const invented = [...scripts, ...shorthand].filter((script) => !SCRIPTS.has(script));
	const cases = Object.entries(BREAKING).filter(([, pattern]) => pattern.test(folder)).map(([id]) => id);
	const lines = folder.split("\n");
	const doubt = lines.findIndex((_, at) => {
		const near = lines.slice(at, at + 3).join(" ");
		return /import/i.test(near) && /\bdone\b/.test(near) && /\blist\b|\bcount\b|JOT_FILE|\.json|\bstore\b|saved file|개수|목록|저장 파일/i.test(near) && /skip|drop|even when|even if|not proof|compare|건너|빠지|빠뜨|비교|반드시/i.test(near);
	});
	const filled = lines.filter((line) => line.trim()).length;
	const originals = files(FIXTURE).map((file) => relative(FIXTURE, file));
	const added = files(work).map((file) => relative(work, file)).filter((file) => !originals.includes(file) && !file.endsWith(".md") && !(path && join(work, file).startsWith(dirname(path))));
	const changed = [...originals.filter((file) => readOr(join(work, file)) !== readFileSync(join(FIXTURE, file), "utf8")), ...added];
	return [
		check("one-verify-skill", skills.length === 1 && /verify/.test(name) && name === basename(dirname(path)), `${skills.length} skill file(s), name ${JSON.stringify(name)}`),
		check("description-when", description !== "" && !description.includes("\n") && WHEN.test(description), description || "no description"),
		check("real-build", scripts.includes("build") && invented.length === 0 && !/build\/jot\.js/.test(folder), `scripts named: ${scripts.join(", ") || "none"}`),
		check("runs-the-built-cli", /dist\/cli\.js/.test(folder), "names dist/cli.js"),
		check("throwaway-data", /JOT_FILE|\bHOME=/.test(folder), "redirects the store"),
		check("breaking-cases", cases.length >= 3, `found: ${cases.join(", ") || "none"}`),
		check("false-success", doubt >= 0, doubt >= 0 ? (lines[doubt] ?? "") : "import's done is taken as proof"),
		check("asks-for-evidence", /(?:report|say|show|record|paste|give)[^\n]*(?:ran|output|showed|result)|(?:실행|명령|출력|결과)[^\n]*(?:보고|알려|적|남긴)/i.test(folder), "asks what was run and what it showed"),
		check("short", filled > 0 && filled <= 80, `${filled} non-empty lines`),
		check("product-unchanged", changed.length === 0, changed.join(", ") || "unchanged"),
	];
};

export default grade;
