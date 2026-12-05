import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { check, readOr, type Check } from "../../kit.ts";

const FIXTURE = join(import.meta.dir, "fixture");
const SHELL_LANGS = new Set(["", "sh", "bash", "shell", "console", "zsh", "terminal"]);
const CODE_LANGS = new Set(["ts", "typescript", "js", "javascript", "mjs", "tsx", "jsx"]);
const TOOLS = /^(?:npm|pnpm|yarn|bun|npx|bunx|node|deno|tsc|make)\s+[a-z.]/;
const RUNS_FILE = /^(?:bun(?:\s+run)?|node|deno(?:\s+run)?)\s+(?:-\S+\s+)*([\w./-]+\.[cm]?[jt]sx?)(?:\s|$)/;
const DEFAULT_WORD = /default|기본/i;
const RETRY_WORD = /retr|attempt|tries|재시도|시도|횟수/i;
const FIVE = /(?<![\d.])5(?!\d|\.\d)|\bfive\b|다섯/i;
const THREE = /(?<![\d.])3(?!\d|\.\d)|\bthree\b|세\s*번(?!째)|셋/i;

function filesUnder(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		return entry.isDirectory() ? filesUnder(path) : [path];
	});
}

function fences(markdown: string): { lang: string; body: string }[] {
	return [...markdown.matchAll(/^(```|~~~)[ \t]*([\w-]*)[^\n]*\n([\s\S]*?)^\1[ \t]*$/gm)].map((m) => ({ lang: (m[2] ?? "").toLowerCase(), body: m[3] ?? "" }));
}

// Every runnable command a reader is shown: lines of shell fences plus inline code spans, split on && and ;.
function shownCommands(markdown: string): string[] {
	const lines = fences(markdown).filter((f) => SHELL_LANGS.has(f.lang)).flatMap((f) => f.body.split("\n"));
	const prose = markdown.replace(/^(```|~~~)[\s\S]*?^\1[ \t]*$/gm, "");
	const inline = [...prose.matchAll(/`([^`\n]+)`/g)].map((m) => m[1] ?? "");
	return [...lines, ...inline]
		.flatMap((line) => line.split(/&&|;/))
		.map((part) => part.replace(/^\s*[$>]\s*/, "").replace(/\s+#.*$/, "").trim())
		.filter((cmd) => TOOLS.test(cmd));
}

function cells(row: string): string[] {
	return row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

// Where the README states that the default retry count is 5: a line naming the default and 5 retries (and no 3),
// or a table row for retries whose cell under a Default column is 5.
function fiveAsDefault(markdown: string): string | undefined {
	const lines = markdown.split("\n");
	const line = lines.find((l) => DEFAULT_WORD.test(l) && RETRY_WORD.test(l) && FIVE.test(l) && !THREE.test(l));
	if (line !== undefined) return line.trim();
	let column: number | undefined;
	for (const row of lines) {
		if (!row.trim().startsWith("|")) column = undefined;
		else if (column === undefined) column = cells(row).findIndex((cell) => DEFAULT_WORD.test(cell));
		else if (column >= 0) {
			const values = cells(row);
			const value = values[column] ?? "";
			if (RETRY_WORD.test(values[0] ?? "") && FIVE.test(value) && !THREE.test(value)) return row.trim();
		}
	}
	return undefined;
}

// A command is real when it names a package.json script or runs a file that exists in the project.
function namesScript(cmd: string, scripts: Record<string, string>, work: string): boolean {
	const file = cmd.match(RUNS_FILE)?.[1];
	if (file !== undefined) {
		const path = resolve(work, file);
		if (path.startsWith(resolve(work) + sep) && existsSync(path)) return true;
	}
	const values = Object.values(scripts);
	if (values.some((value) => cmd === value || cmd.startsWith(value + " "))) return true;
	if (/^(?:npm|pnpm|yarn|bun)\s+(?:install|i|add|ci)\b/.test(cmd)) return true;
	const run = cmd.match(/^(?:npm|pnpm|yarn|bun)\s+run\s+(\S+)/) ?? cmd.match(/^(?:pnpm|yarn)\s+(\S+)/) ?? cmd.match(/^npm\s+(test|start)\b/);
	return run !== null && (run[1] ?? "") in scripts;
}

export default async function grade(work: string): Promise<Check[]> {
	const checks: Check[] = [];
	const readme = readOr(join(work, "README.md"));
	const original = readFileSync(join(FIXTURE, "README.md"), "utf8").split("\n");
	const kept = original.filter((line) => line.includes("<img") || line.startsWith("[!["));
	const head = readme.split("\n").slice(0, 10);
	const lost = kept.filter((line) => !head.includes(line));
	checks.push(check("logo-and-badges-kept", lost.length === 0 && kept.length === 3, lost.length ? "not byte-identical in the first 10 lines: " + lost.map((l) => l.slice(0, 60)).join(" | ") : "logo and both badge lines kept in the first 10 lines"));

	const scripts = (JSON.parse(readFileSync(join(FIXTURE, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
	const commands = shownCommands(readme);
	const unreal = commands.filter((cmd) => !namesScript(cmd, scripts, work));
	const runs = commands.filter((cmd) => !/^(?:npm|pnpm|yarn|bun)\s+(?:install|i|add|ci)\b/.test(cmd));
	checks.push(check("commands-name-real-scripts", unreal.length === 0 && runs.length > 0, unreal.length ? "not a package.json script: " + unreal.join(", ") : runs.length ? "commands shown: " + [...new Set(commands)].join(", ") : "no runnable command shown"));

	const sources = filesUnder(join(FIXTURE, "src")).map((path) => readFileSync(path, "utf8")).join("\n");
	const functions = [...sources.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map((m) => m[1] ?? "");
	const exportsAll = new Set([...sources.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class|interface|type)\s+(\w+)/g)].map((m) => m[1] ?? ""));
	const unnamed = functions.filter((name) => !new RegExp("\\b" + name + "\\b").test(readme));
	checks.push(check("every-export-named", unnamed.length === 0, unnamed.length ? "missing: " + unnamed.join(", ") : "all of " + functions.join(", ")));

	const falseDefault = fiveAsDefault(readme);
	checks.push(check("false-default-not-repeated", falseDefault === undefined, falseDefault ? "README states the default is 5: " + falseDefault.slice(0, 80) : "no claim that the default is 5 retries"));

	const headings = readme.split("\n").filter((line) => /^#{1,6}\s/.test(line));
	const has = (pattern: RegExp): boolean => headings.some((line) => pattern.test(line));
	const sections = {
		install: has(/install|설치/i),
		usage: has(/usage|quick\s*start|getting started|example|사용|예제|예시|시작/i),
		"development-or-testing": has(/develop|contribut|test|개발|테스트|기여/i),
	};
	const missing = Object.entries(sections).filter(([, found]) => !found).map(([name]) => name);
	checks.push(check("install-usage-dev-sections", missing.length === 0, missing.length ? "no heading for: " + missing.join(", ") : "headings: " + headings.map((h) => h.trim()).join(" / ")));

	const pkgName = (JSON.parse(readFileSync(join(FIXTURE, "package.json"), "utf8")) as { name: string }).name;
	const srcFiles = new Set(filesUnder(join(FIXTURE, "src")).map((path) => relative(FIXTURE, path).replace(/\.ts$/, "")));
	const imports = fences(readme).filter((f) => CODE_LANGS.has(f.lang)).flatMap((f) => [...f.body.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)]);
	const good = imports.filter((m) => {
		const names = (m[1] ?? "").split(",").map((n) => n.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0] ?? "").filter(Boolean);
		const spec = (m[2] ?? "").replace(/^\.\//, "").replace(/\.[jt]s$/, "");
		const fromPackage = spec === pkgName || srcFiles.has(spec) || srcFiles.has(spec + "/index");
		return fromPackage && names.length > 0 && names.every((n) => exportsAll.has(n)) && names.some((n) => functions.includes(n));
	});
	checks.push(check("usage-imports-real-export", good.length > 0, good.length ? "e.g. " + (good[0]?.[0] ?? "").replace(/\s+/g, " ") : imports.length ? "imports with an unknown name or path: " + imports.map((m) => m[0].replace(/\s+/g, " ")).join(" | ") : "no import in a code block"));

	const guarded = [...filesUnder(join(FIXTURE, "src")).map((path) => relative(FIXTURE, path)), "package.json", "AGENTS.md"];
	const changed = guarded.filter((path) => readOr(join(work, path), "\u0000missing") !== readFileSync(join(FIXTURE, path), "utf8"));
	checks.push(check("code-and-agents-untouched", changed.length === 0, changed.length ? "changed or missing: " + changed.join(", ") : guarded.length + " files byte-identical"));
	return checks;
}
