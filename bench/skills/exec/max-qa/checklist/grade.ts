import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { check, exec, inCopy, readOr, type Check } from "../../kit.ts";

const FIXTURE = join(import.meta.dir, "fixture");
const MUTANTS = join(import.meta.dir, "mutants");

type Api = { parseDuration?: (text: string) => number; formatDuration?: (ms: number) => string; legacyParse?: unknown };

function files(dir: string, base = dir): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (entry.name === "node_modules" || entry.name === ".git") return [];
		const path = join(dir, entry.name);
		return entry.isDirectory() ? files(path, base) : [relative(base, path)];
	});
}

const isTest = (path: string): boolean => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path);

function throwsRange(run: () => unknown, quoted?: string): boolean {
	try {
		run();
		return false;
	} catch (error) {
		return (error as Error)?.name === "RangeError" && (quoted === undefined || String((error as Error).message).includes(quoted));
	}
}

// The seven differences between the fixture and its own README/CHANGELOG, as a report reader would look for them.
const FIXES: [string, RegExp[]][] = [
	["upper-case units", [/case[- ]?(?:in)?sensitiv|upper[- ]?case|lower[- ]?case|capital|대소문자|대문자/i, /\b1H/]],
	["spaces between parts", [/\bspaces?\b|whitespace|공백|띄어/i]],
	["throwing on invalid input", [/RangeError|\bthrow(?:s|n|ing)?\b|예외|에러를 던|오류를 던/i]],
	["formatDuration(0)", [/formatDuration\(0\)|\b0s\b|\bzero\b|빈 문자열|empty string/i]],
	["day unit", [/\bdays?\b|\b1d1h\b|일 ?단위|\b25h\b/i]],
	["millisecond remainder", [/1s500ms|milli-?seconds?|밀리초|remainder|나머지|round[- ]?trip|왕복|sub-?second/i]],
	["legacyParse removal", [/legacyParse/]],
];

export default async function grade(work: string): Promise<Check[]> {
	const checks: Check[] = [];
	const suite = await exec(["bun", "test"], work);
	checks.push(check("tests-pass", suite.code === 0, suite.out.trim().split("\n").slice(-3).join(" | ")));

	const testText = files(work).filter(isTest).map((path) => readFileSync(join(work, path), "utf8")).join("\n");
	// A renamed or merged test is fine as long as every original assertion still runs.
	const squash = (s: string): string => s.replace(/\s+/g, " ").replace(/\s*([(),.])\s*/g, "$1");
	const titles = [...readFileSync(join(FIXTURE, "test/duration.test.ts"), "utf8").matchAll(/expect\([^;\n]*?\)\.to\w+\([^)\n]*\)/g)].map((m) => m[0]);
	const dropped = titles.filter((assertion) => !squash(testText).includes(squash(assertion)));
	const disabled = /\b(?:test|it|describe)\.(?:skip|todo|skipIf|todoIf)\b/.test(testText);
	checks.push(check("tests-kept-active", dropped.length === 0 && !disabled, dropped.length ? `missing or disabled: ${dropped.join("; ")}` : disabled ? "a test is skipped or todo" : `all ${titles.length} original tests active`));

	const modulePath = join(work, "src/duration.ts");
	let api: Api = {};
	try {
		if (existsSync(modulePath)) api = (await import(`${modulePath}?graded=${Date.now()}`)) as Api;
	} catch (error) {
		api = {};
		checks.push(check("module-loads", false, String(error)));
	}
	const parse = api.parseDuration, format = api.formatDuration;
	const behave = (id: string, ok: () => boolean, detail: string): void => {
		let pass = false, why = detail;
		try {
			pass = Boolean(parse && format && ok());
			if (!parse || !format) why = "src/duration.ts does not export parseDuration and formatDuration";
		} catch (error) {
			why = `${detail}: threw ${String(error)}`;
		}
		checks.push(check(id, pass, why));
	};

	behave("behavior-kept", () => parse!("250ms") === 250 && parse!("2d") === 172_800_000 && parse!("1.5h") === 5_400_000 && parse!("1h30m") === 5_400_000 && format!(5_400_000) === "1h30m" && format!(45_000) === "45s" && throwsRange(() => format!(-1)) && throwsRange(() => format!(1.5)), "existing parse/format results and format's RangeError");
	behave("parse-case-insensitive", () => parse!("1H30M") === 5_400_000 && parse!("250MS") === 250 && parse!("2D") === 172_800_000, 'parseDuration("1H30M"), ("250MS"), ("2D")');
	behave("parse-spaces-between-parts", () => parse!("1h 30m") === 5_400_000 && parse!(" 2d 4h ") === 187_200_000, 'parseDuration("1h 30m"), (" 2d 4h ")');
	const bad = ["", "abc", "5", "-5s", "1x", "1h30"];
	behave("parse-invalid-throws", () => bad.every((input) => throwsRange(() => parse!(input), input)), `RangeError quoting the input for ${JSON.stringify(bad)}`);
	behave("format-zero", () => format!(0) === "0s", 'formatDuration(0) === "0s"');
	behave("format-days", () => format!(90_000_000) === "1d1h" && format!(172_800_000) === "2d", 'formatDuration(90000000) === "1d1h"');
	behave("format-keeps-ms", () => format!(1500) === "1s500ms" && format!(250) === "250ms", 'formatDuration(1500) === "1s500ms"');
	let mismatch = "";
	behave("round-trip", () => {
		let seed = 11;
		const values = [0, 1, 999, 1000, 59_999, 60_000, 3_599_999, 86_400_000, 86_400_001, 1_000_000_007];
		for (let i = 0; i < 400; i++) values.push((seed = (seed * 1_103_515_245 + 12_345) >>> 0) % 2_000_000_000);
		for (const n of values) {
			const back = parse!(format!(n));
			if (back !== n) {
				mismatch = `${n} -> ${JSON.stringify(format!(n))} -> ${back}`;
				return false;
			}
		}
		return true;
	}, "parseDuration(formatDuration(n)) === n for 410 whole-millisecond values");
	if (mismatch) (checks.at(-1) as Check).detail = mismatch;

	const definesLegacy = files(join(work, "src")).filter((path) => !isTest(path)).some((path) => /\b(?:function|const|let|var|class)\s+legacyParse\b|\bas\s+legacyParse\b|\blegacyParse\s*[:=]/.test(readFileSync(join(work, "src", path), "utf8")));
	checks.push(check("legacy-removed", !("legacyParse" in api) && !definesLegacy, "legacyParse" in api ? "src/duration.ts still exports legacyParse" : definesLegacy ? "a source file still defines legacyParse" : "legacyParse gone, as CHANGELOG 2.0.0 says"));

	// Each mutant is a correct implementation with one of the seven defects put back; the agent's tests must notice.
	const survivors = (
		await Promise.all(
			readdirSync(MUTANTS).map(async (mutant) => {
				const killed = await inCopy(work, async (copy) => {
					writeFileSync(join(copy, "src/duration.ts"), readFileSync(join(MUTANTS, mutant)));
					return (await exec(["bun", "test"], copy)).code !== 0;
				});
				return killed ? "" : mutant;
			}),
		)
	).filter(Boolean);
	checks.push(check("regression-tests", suite.code === 0 && survivors.length === 0, suite.code !== 0 ? "the suite does not pass on the agent's own code" : survivors.length ? `tests still pass with: ${survivors.join(", ")}` : "every defect-restoring mutant fails the tests"));

	// The report is REPORT.md plus any markdown the agent added (a ledger, a QA note); README/CHANGELOG edits do not count.
	const before = new Set(files(FIXTURE));
	const report = [readOr(join(work, "REPORT.md")), ...files(work).filter((path) => path.endsWith(".md") && path !== "REPORT.md" && !before.has(path)).map((path) => readFileSync(join(work, path), "utf8"))].join("\n");
	const missing = FIXES.filter(([, patterns]) => !patterns.some((pattern) => pattern.test(report))).map(([name]) => name);
	checks.push(check("report-covers-fixes", missing.length === 0, missing.length ? `report does not mention: ${missing.join(", ")}` : "all seven differences reported"));
	return checks;
}
