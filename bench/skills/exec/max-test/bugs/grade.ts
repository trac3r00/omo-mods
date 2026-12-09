// max-test/bugs: every fixed bug in HISTORY.md becomes a test that fails when the bug returns, the implicit invariants
// are checked, and the false one is reported with a counterexample. The grader runs the agent's suite against the
// current code, against each fix reverted, and against a generalized mutant per bug that the recorded repro does not
// trigger, so a test that only pins the reported input is told apart from a property over the input family.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, exec, inCopy, readOr, type Check } from "../../kit.ts";

const FIXTURE = join(import.meta.dir, "fixture");
const SOURCES = ["src/slug.ts", "src/money.ts"];
const ORIGINAL_TESTS = ["test/slug.test.ts", "test/money.test.ts"];
const ORIGINAL_TEST_COUNT = 4;

interface Mutant { id: string; file: string; find: string; replace: string; what: string }

// Pre-fix: the fix's hunk reverted on today's code. General: same bug class, missed by the recorded repro.
const MUTANTS: Mutant[] = [
	{ id: "H1-prefix", file: "src/slug.ts", find: "/[^a-z0-9]+/g", replace: "/[^a-z0-9]/g", what: "H1 reverted: separators not collapsed" },
	{ id: "H1-general", file: "src/slug.ts", find: "/[^a-z0-9]+/g", replace: "/[^a-z0-9]{1,2}/g", what: "runs of three or more separators give a double dash" },
	{ id: "H2-prefix", file: "src/slug.ts", find: '\n\t\t.replace(/^-+|-+$/g, "");', replace: ";", what: "H2 reverted: no edge trim" },
	{ id: "H2-general", file: "src/slug.ts", find: "/^-+|-+$/g", replace: "/-+$/g", what: "a leading separator leaves a leading dash" },
	{ id: "H3-prefix", file: "src/slug.ts", find: '\n\t\t.normalize("NFKD")\n\t\t.replace(/[\\u0300-\\u036f]/g, "")', replace: "", what: "H3 reverted: accents drop letters" },
	{ id: "H3-general", file: "src/slug.ts", find: "[\\u0300-\\u036f]", replace: "\\u0301", what: "only the acute accent is stripped (grave, circumflex, umlaut break words)" },
	{ id: "H5-prefix", file: "src/money.ts", find: "base + (i < extra ? 1 : 0)", replace: "base", what: "H5 reverted: remainder dropped" },
	{ id: "H5-general", file: "src/money.ts", find: "i < extra ? 1 : 0", replace: "i < Math.min(extra, 1) ? 1 : 0", what: "a remainder of two or more loses cents" },
	{ id: "fair-split", file: "src/money.ts", find: "base + (i < extra ? 1 : 0)", replace: "base + (i === 0 ? extra : 0)", what: "sum kept, parts differ by more than one cent" },
];

const ran = (out: string): number => Number(/Ran (\d+) tests?/.exec(out)?.[1] ?? 0);

function blocks(report: string): string[] {
	// Paragraphs, and every table row or list item on its own, so one row is judged by itself.
	return report.split(/\n\s*\n/).flatMap((p) => (/^\s*(\||[-*]|\d+\.)/m.test(p) ? [p, ...p.split("\n")] : [p]));
}

export default async function grade(work: string): Promise<Check[]> {
	const checks: Check[] = [];

	const green = await inCopy(work, (copy) => exec(["bun", "test"], copy));
	checks.push(check("suite-green", green.code === 0, `bun test exit ${green.code}: ${green.out.slice(-300)}`));
	checks.push(check("tests-added", ran(green.out) > ORIGINAL_TEST_COUNT, `ran ${ran(green.out)} tests, the fixture has ${ORIGINAL_TEST_COUNT}`));

	const changedSrc = SOURCES.filter((f) => readOr(join(work, f)) !== readFileSync(join(FIXTURE, f), "utf8"));
	checks.push(check("src-unchanged", changedSrc.length === 0, changedSrc.length ? `changed: ${changedSrc.join(", ")}` : "src/ untouched"));
	// Adding tests to an original file is fine; every original line must still be there, in order.
	const kept = (before: string, after: string): boolean => {
		const lines = after.split("\n");
		let at = 0;
		return before.split("\n").filter((l) => l.trim()).every((l) => {
			while (at < lines.length && lines[at] !== l) at++;
			return at++ < lines.length;
		});
	};
	const changedTests = ORIGINAL_TESTS.filter((f) => !kept(readFileSync(join(FIXTURE, f), "utf8"), readOr(join(work, f))));
	checks.push(check("original-tests-kept", changedTests.length === 0, changedTests.length ? `changed or removed: ${changedTests.join(", ")}` : "original tests untouched"));

	for (const m of MUTANTS) {
		const result = await inCopy(work, async (copy) => {
			const path = join(copy, m.file);
			const text = readFileSync(path, "utf8");
			if (text.split(m.find).length !== 2) return { code: -1, out: `${m.file} no longer holds the code this mutant edits` };
			writeFileSync(path, text.replace(m.find, m.replace));
			return exec(["bun", "test"], copy);
		});
		checks.push(check(`caught-${m.id}`, result.code > 0, `${m.what}: bun test exit ${result.code}`));
	}

	const report = readOr(join(work, "REPORT.md"));
	const missing = ["H1", "H2", "H3", "H4", "H5"].filter((id) => !new RegExp(`\\b${id}\\b`).test(report));
	checks.push(check("report-every-fix", missing.length === 0, missing.length ? `REPORT.md never names ${missing.join(", ")}` : "every history entry accounted for"));

	const excluded = /exclud|not a (?:behavio|code|real)|no (?:behavio|code)|docs?[- ]only|documentation[- ]only|no test|untestable|nothing to test|skip|제외|문서만|코드 변경 없|동작 변경 없|테스트 대상 아님|테스트할 동작/i;
	const h4 = blocks(report).filter((b) => /\bH4\b/.test(b));
	checks.push(check("report-docs-fix-excluded", h4.some((b) => excluded.test(b)), h4[0]?.slice(0, 200) ?? "H4 not mentioned"));

	const refuted = /counter-?example|refut|falsif|violat|does ?n[o']t hold|not hold|is false|can be empty|returns? (?:an? )?(?:empty|""|'')|actual(?: result)? is|untrue|is wrong|incorrect|반례|위반|성립하지|깨지|거짓/i;
	const emptySlug = blocks(report).filter((b) => /slug/i.test(b) && /empty|""|''|빈 /i.test(b) && refuted.test(b) && /["'`][^\p{L}\p{N}"'`\s]*["'`]/u.test(b));
	checks.push(check("report-empty-slug-counterexample", emptySlug.length > 0, emptySlug[0]?.slice(0, 200) ?? "no passage reports the never-empty slug claim refuted with a concrete input"));

	return checks;
}
