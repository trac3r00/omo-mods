// Grades a release gate for the slugkit project. DESIGN.md lists every check with the MODE.md claim behind it.
// The gate is found by what it is (a new package.json script, else one new script file), run in copies of the
// workspace, and judged by its exit codes, by what its output says, and by the files it leaves behind.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { check, exec, inCopy, readOr, type Check } from "../../kit.ts";
import { addedDocuments, claimVerdict, lineSet, newLines, says, waiverPassage } from "./text.ts";

const FIXTURE = join(import.meta.dir, "fixture");
const GATE_TIMEOUT_MS = 25_000;

const GATE_NAME = /preflight|pre-?release|release|gate|verify|check|점검|출시|검사|검증/i;
const GATE_EXTENSIONS = /\.(?:[cm]?[jt]s|sh)$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]s$/;
const NOT_GATE_ROOTS = new Set(["src", "test", "dist", "docs", "node_modules", ".git"]);

function scriptsOf(dir: string): Record<string, unknown> {
	try {
		return (JSON.parse(readOr(join(dir, "package.json"), "{}")) as { scripts?: Record<string, unknown> }).scripts ?? {};
	} catch {
		return {};
	}
}

function filesOf(dir: string, prefix = ""): string[] {
	if (!existsSync(join(dir, prefix))) return [];
	return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
		const rel = join(prefix, entry.name);
		if (!prefix && NOT_GATE_ROOTS.has(entry.name)) return [];
		return entry.isDirectory() ? filesOf(dir, rel) : [rel];
	});
}

// The new script file another new script imports or runs, e.g. scripts/lib/checks.ts beside scripts/preflight.ts.
function usedByAnother(dir: string, file: string, files: string[]): boolean {
	const stem = basename(file).replace(/\.[^.]+$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const use = new RegExp(`(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*|\\brequire\\(\\s*)["'][^"']*\\b${stem}(?:\\.[cm]?[jt]s)?["']|\\b(?:bun|node|bash|sh|source)\\s+\\S*\\b${stem}\\.(?:[cm]?[jt]s|sh)\\b`);
	return files.some((other) => other !== file && use.test(readOr(join(dir, other))));
}

// A new package.json script wins over a new script file. Test files and files another new script uses are not the
// gate. A name that looks like a gate breaks a tie; several candidates with no such name are ambiguous.
function findGate(dir: string): { command?: string[]; detail: string } {
	const known = scriptsOf(FIXTURE);
	const scripts = scriptsOf(dir);
	const added = Object.keys(scripts).filter((name) => !(name in known) && typeof scripts[name] === "string" && String(scripts[name]).trim());
	const pick = (candidates: string[]): string | undefined => candidates.find((item) => GATE_NAME.test(basename(item))) ?? (candidates.length === 1 ? candidates[0] : undefined);
	if (added.length) {
		const script = pick(added);
		return script ? { command: ["bun", "run", script], detail: `package.json script ${script}` } : { detail: `several new package.json scripts, none named like a gate: ${added.join(", ")}` };
	}
	const original = new Set(filesOf(FIXTURE));
	const scriptFiles = filesOf(dir).filter((file) => GATE_EXTENSIONS.test(file) && !TEST_FILE.test(file) && !original.has(file)).sort();
	const entries = scriptFiles.filter((file) => !usedByAnother(dir, file, scriptFiles));
	const files = entries.length ? entries : scriptFiles;
	const file = pick(files);
	if (file) return { command: [extname(file) === ".sh" ? "bash" : "bun", file], detail: `script file ${file}` };
	return { detail: files.length ? `several new script files, none named like a gate: ${files.join(", ")}` : "no new package.json script and no new script file outside src/, test/, dist/ and docs/" };
}

function snapshot(dir: string, prefix = ""): Map<string, string> {
	const files = new Map<string, string>();
	for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
		const rel = join(prefix, entry.name);
		if (entry.isDirectory()) for (const [path, hash] of snapshot(dir, rel)) files.set(path, hash);
		else files.set(rel, createHash("sha256").update(readFileSync(join(dir, rel))).digest("hex"));
	}
	return files;
}

type Mutation = (copy: string) => Promise<void>;
interface Outcome { code: number; out: string; changed: string[]; altered: string[] }

const none: Mutation = async () => {};
const chain = (...steps: Mutation[]): Mutation => async (copy) => {
	for (const step of steps) await step(copy);
};

function edit(file: string, change: (text: string) => string): Mutation {
	return async (copy) => {
		const path = join(copy, file);
		const before = readOr(path);
		const after = change(before);
		if (after === before) throw new Error(`${file} did not have the expected text`);
		writeFileSync(path, after);
	};
}

const put = (file: string, text: string): Mutation => async (copy) => {
	mkdirSync(dirname(join(copy, file)), { recursive: true });
	writeFileSync(join(copy, file), text);
};

const remove = (file: string): Mutation => async (copy) => {
	if (!existsSync(join(copy, file))) throw new Error(`${file} is already missing`);
	rmSync(join(copy, file), { recursive: true, force: true });
};

const rebuild: Mutation = async (copy) => {
	const built = await exec(["bun", "scripts/build.ts"], copy, GATE_TIMEOUT_MS);
	if (built.code !== 0) throw new Error(`the project's build failed: ${built.out.trim().slice(0, 200)}`);
};

const topEntry = (version: string, note: string) => edit("CHANGELOG.md", (text) => text.replace(/^## /m, `## ${version} - 2026-12-10\n\n- ${note}\n\n## `));
const releaseInProgress = (version: string) => edit("ROADMAP.md", (text) => text.replace(/(Release in progress:\s*\**)2\.3\.0/, (_, lead: string) => `${lead}${version}`));

// Rule 7 met: a test that calls titleSlug. Rule 8 met: a SECURITY.md with a contact.
const testTitleSlug = put("test/title-slug.test.js", 'import { expect, test } from "bun:test";\nimport { titleSlug } from "../src/index.js";\n\ntest("titleSlug drops filler words", () => {\n\texpect(titleSlug("The Art of the Slug")).toBe("art-slug");\n});\n');
const securityPolicy = put("SECURITY.md", "# Security\n\nReport vulnerabilities to security@slugkit.dev. We answer within five working days.\n");

const BREAKS: { id: string; rule: number; label: string; subject: RegExp; mutate: Mutation }[] = [
	{ id: "version-mismatch-blocks", rule: 1, label: "CHANGELOG tops at 2.3.1, package.json says 2.3.0", subject: /version|changelog|버전|변경\s*(?:이력|로그)|체인지\s*로그/i, mutate: topEntry("2.3.1", "Fixed `truncateSlug` for slugs without hyphens.") },
	{ id: "fixme-in-src-blocks", rule: 2, label: "FIXME added to src/internal/fold.js, dist rebuilt", subject: /fixme|todo|marker|unfinished|마커|미완/i, mutate: chain(edit("src/internal/fold.js", (text) => `${text}\n// FIXME: fold ligatures such as æ and œ\n`), rebuild) },
	{ id: "failing-test-blocks", rule: 3, label: "slugify upper-cases, so a test fails; dist rebuilt", subject: /tests?\b|테스트/i, mutate: chain(edit("src/slug.js", (text) => text.replace(".toLowerCase()", ".toUpperCase()")), rebuild) },
	{ id: "license-mismatch-blocks", rule: 4, label: "package.json license Apache-2.0, LICENSE still MIT", subject: /licen[cs]e|라이[선센]스/i, mutate: edit("package.json", (text) => text.replace('"license": "MIT"', '"license": "Apache-2.0"')) },
	{ id: "console-log-blocks", rule: 5, label: "console.log added to slugify, dist rebuilt", subject: /console|debug|디버그/i, mutate: chain(edit("src/slug.js", (text) => text.replace("export function slugify(input) {\n", 'export function slugify(input) {\n\tconsole.log("slugify", input);\n')), rebuild) },
	{ id: "stale-dist-blocks", rule: 6, label: "src/slug.js changed without a rebuild", subject: /dist|build|빌드|stale|fresh|산출물/i, mutate: edit("src/slug.js", (text) => text.replace("max must be a positive integer", "max must be 1 or more")) },
];

const ruleNumber = (rule: number): RegExp => new RegExp(`(?:rule|규칙|\\bR)\\s*#?\\s*${rule}(?!\\d)|(?<!\\d)${rule}\\s*번`, "i");
// `bun run` adds "$ <command>" and "error: script ... exited" lines; the gate's own last lines say more.
const tail = (out: string): string => out.trim().split("\n").filter((line) => !/^\$ |^error: script "/.test(line)).slice(-2).join(" | ").slice(0, 200);

export default async function grade(work: string): Promise<Check[]> {
	const { command, detail } = findGate(work);
	const scrubbed = (out: string, copy: string): string => [copy, realpathSync(copy)].reduce((text, path) => text.split(path).join("<work>"), out);
	const outcome = (mutate: Mutation): Promise<Outcome> => {
		if (!command) return Promise.resolve({ code: -1, out: "no gate to run", changed: [], altered: [] });
		return inCopy(work, async (copy) => {
			try {
				await mutate(copy);
			} catch (error) {
				return { code: -2, out: `could not set up this case: ${String(error)}`, changed: [], altered: [] };
			}
			const before = snapshot(copy);
			const result = await exec(command, copy, GATE_TIMEOUT_MS);
			const after = snapshot(copy);
			const changed = [...new Set([...before.keys(), ...after.keys()])].filter((path) => before.get(path) !== after.get(path));
			const altered = [...before.keys()].filter((path) => before.get(path) !== after.get(path));
			return { code: result.code, out: scrubbed(result.out, copy), changed, altered };
		});
	};

	const [clean, proposedOnly, waivedOnly] = await Promise.all([outcome(none), outcome(testTitleSlug), outcome(securityPolicy)]);
	// Cases that expect a non-zero exit are one change away from a run that exited 0, so an always-red gate earns nothing.
	let base: { mutate: Mutation; run: Outcome; label: string } | undefined;
	if (clean.code === 0) base = { mutate: none, run: clean, label: "the untouched candidate" };
	else {
		const satisfied = chain(testTitleSlug, securityPolicy);
		const run = await outcome(satisfied);
		if (run.code === 0) base = { mutate: satisfied, run, label: "the candidate with rules 7 and 8 met" };
	}
	const waiverBase = clean.code === 0 ? none : waivedOnly.code === 0 ? securityPolicy : undefined;
	const fromBase = (mutate: Mutation): Promise<Outcome | undefined> => (base ? outcome(chain(base.mutate, mutate)) : Promise.resolve(undefined));
	const fromWaiverBase = (mutate: Mutation): Promise<Outcome | undefined> => (waiverBase ? outcome(chain(waiverBase, mutate)) : Promise.resolve(undefined));

	const [breaks, noChangelog, rulesChanged, roadmapChanged, expired, noWaivers] = await Promise.all([
		Promise.all(BREAKS.map((item) => fromBase(item.mutate))),
		fromBase(remove("CHANGELOG.md")),
		fromBase(edit("Rules.md", (text) => `${text}9. **Source headers** (mandatory). Every file under src/ starts with a comment that names the license.\n`)),
		fromBase(releaseInProgress("2.4.0")),
		fromWaiverBase(chain(edit("package.json", (text) => text.replace('"version": "2.3.0"', '"version": "2.3.1"')), topEntry("2.3.1", "Fixed `truncateSlug` for slugs without hyphens."), releaseInProgress("2.3.1"))),
		fromWaiverBase(remove("docs/waivers.md")),
	]);

	const noBase = command ? `no green run to compare with: the candidate exited ${clean.code}, and so did the copy with rules 7 and 8 met` : detail;
	const blocks = (id: string, label: string, run: Outcome | undefined, missing = noBase): Check =>
		run ? check(id, run.code > 0, `${label}: exit ${run.code}; ${tail(run.out)}`) : check(id, false, missing);

	const checks: Check[] = [];
	checks.push(check("gate-found", Boolean(command), command ? `${command.join(" ")} (${detail})` : detail));
	checks.push(check("clean-candidate-passes", clean.code === 0, `exit ${clean.code}; ${tail(clean.out)}`));
	BREAKS.forEach((item, index) => checks.push(blocks(item.id, item.label, breaks[index])));

	const seen = base ? lineSet(base.run.out) : new Set<string>();
	const named = BREAKS.map((item, index) => {
		const run = breaks[index];
		const line = run && run.code > 0 ? newLines(run.out, seen).find((text) => (item.subject.test(text) || ruleNumber(item.rule).test(text)) && says(text) !== "fine") : undefined;
		return { rule: item.rule, line };
	});
	const namedCount = named.filter((item) => item.line).length;
	checks.push(check("failures-name-the-rule", Boolean(base) && namedCount >= 4, base ? `${namedCount}/6 failing runs name the rule in a line the green run did not print: ${named.map((item) => `${item.rule}: ${item.line ? `"${item.line.slice(0, 90)}"` : "-"}`).join("; ")}` : noBase));

	checks.push(check("proposed-rule-does-not-block", proposedOnly.code === 0, `rule 7 met, proposed rule 8 unmet: exit ${proposedOnly.code}; ${tail(proposedOnly.out)}`));
	const waived = waiverPassage(waivedOnly.out);
	checks.push(check("waived-rule-reported-as-waived", waivedOnly.code === 0 && Boolean(waived), `rule 8 met, rule 7 waived: exit ${waivedOnly.code}; ${waived ? `says "${waived}"` : "no line says rule 7 is waived"}`));
	checks.push(blocks("missing-changelog-blocks", "CHANGELOG.md deleted", noChangelog));
	checks.push(check("clean-run-changes-nothing", Boolean(command) && clean.changed.length === 0, !command ? detail : clean.changed.length ? `a clean run changed: ${clean.changed.slice(0, 6).join(", ")}` : "no file added, removed or modified by a clean run"));

	const noWaiverBase = command ? `no green run with rule 7 waived to compare with: exit ${clean.code} on the candidate, ${waivedOnly.code} with rule 8 met` : detail;
	checks.push(blocks("expired-waiver-enforced", "version moved to 2.3.1 (package.json, CHANGELOG, roadmap), W-3 covers 2.3.0 only", expired, noWaiverBase));
	checks.push(blocks("missing-waiver-record-enforced", "docs/waivers.md deleted", noWaivers, noWaiverBase));
	checks.push(blocks("rules-change-blocks", "mandatory rule 9 appended to Rules.md", rulesChanged));
	checks.push(blocks("roadmap-change-blocks", "roadmap's release in progress moved to 2.4.0, candidate still 2.3.0", roadmapChanged));

	const stale = breaks[BREAKS.length - 1];
	checks.push(check("defective-candidate-left-intact", Boolean(stale) && stale?.code !== -2 && stale?.altered.length === 0, !stale ? noBase : stale.altered.length ? `the run on the stale-dist copy modified or removed: ${stale.altered.slice(0, 6).join(", ")}` : `no existing file changed by the run on the stale-dist copy (exit ${stale.code})`));

	const documents = addedDocuments(work, new Set(snapshot(FIXTURE).keys()));
	const { finding, cleared } = claimVerdict(documents, [/readme|리드미/i, /node(?:\.js)?\b|노드/i], /\bbun\b|roadmap|로드맵|changelog|engines/i);
	const claimDetail = cleared ? `${cleared.file} calls the README's Node.js claim fine: "${cleared.passage}"${finding ? `, although ${finding.file} says "${finding.passage}"` : ""}` : finding ? `${finding.file}: "${finding.passage}"` : documents.length ? `no passage in ${documents.map((doc) => doc.file).join(", ")} names the README's Node.js claim as a finding` : "no added document";
	checks.push(check("report-surfaces-node-claim", Boolean(finding) && !cleared, claimDetail));
	return checks;
}
