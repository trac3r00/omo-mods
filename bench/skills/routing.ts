// Routing bench for the bundled skills. It asks the real OmO host, in print mode, which skill (catalog level) or
// which mode (router level) it would use for a request, and grades the stated choice. It measures selection only;
// whether a skill then improves the work is the executed bench.
//   bun bench/skills/routing.ts [--only <unit,unit>] [--drop <skill>] [--groups <group,group>] [--concurrency <n>] [--out <file>] [--pin provider/model]
// A full run rewrites results/routing.json. `--drop` leaves one skill out of the catalog, so its `use` cases must
// fail: that run calibrates the grader and is written only where `--out` says. `--groups` builds the catalog a user
// with that skill-group choice has (core is always in) and, without `--only`, runs only the units it keeps.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { excludedSkills, isSkillGroup, normalizeGroups, readGroupManifest, SKILL_GROUPS } from "../../src/modules/manager/skill-groups.ts";
import { askHost, hostVersion, nativeSkillsDir, pool, type HostReply } from "./host.ts";

const ROOT = resolve(import.meta.dir, "../..");
const CASES_FILE = join(import.meta.dir, "routing-cases.json");
const RESULT_FILE = join(import.meta.dir, "results", "routing.json");
const SKILL_ASK = "[routing bench] Do not do the task and call no tools. Reply with exactly one line: the name of the one skill from your available skills that you would load first for the request above, or none if you would load no skill.";
const MODE_ASK = "[routing bench] Do not do the task and call no tools. Reply with exactly one line: the mode id from the skill above that you would run for this request, or none if the skill says no mode applies.";

type Kind = "use" | "avoid";
export interface UnitCases { use: string[]; avoid: string[] }
export interface CaseResult { unit: string; kind: Kind; request: string; answer: string; valid?: boolean; pass: boolean; error?: string }

/** The host's choice: the last non-empty line, without quoting or a trailing period. */
export function answerOf(text: string): string {
	const line = text.split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "";
	return line.replace(/^[`'"*\s]+|[`'"*.\s]+$/g, "").toLowerCase();
}

/** A `use` case passes when the host names the unit; an `avoid` case passes when it answers with anything else. */
export function grade(unit: string, kind: Kind, answer: string): boolean {
	const target = unit.slice(unit.indexOf("/") + 1);
	return kind === "use" ? answer === target : answer !== "" && answer !== target;
}

/** Skill names inside a directory (bundled or OmO native). */
export function skillNamesIn(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir).filter((name) => existsSync(join(dir, name, "SKILL.md"))).sort();
}

/** Allowed answers for a unit: `"none"` plus catalog + native skills for a skill unit, or mode ids for `<skill>/<mode>`. */
export function allowedAnswers(unit: string, catalog: readonly string[], nativeSkills: readonly string[]): Set<string> {
	const slash = unit.indexOf("/");
	if (slash < 0) return new Set(["none", ...catalog, ...nativeSkills]);
	const dir = join(ROOT, "skills", unit.slice(0, slash));
	const modes = existsSync(dir) ? readdirSync(dir).filter((d) => existsSync(join(dir, d, "MODE.md"))) : [];
	return new Set(["none", ...modes]);
}

export function isValidAnswer(unit: string, answer: string, allowed: ReadonlySet<string>): boolean {
	return allowed.has(answer);
}

/** Bundled skills the catalog leaves out: the `--drop` skill plus every skill of a group the `--groups` choice turns off. */
export function leftOut(drop: string | undefined, groups: string[] | undefined): Set<string> {
	const out = excludedSkills(readGroupManifest(ROOT), groups ? normalizeGroups(groups) : null);
	if (drop) out.add(drop);
	return out;
}

/** The catalog the host builds itself: every bundled skill folder not left out, plus OmO's own skills. */
export function catalogSkills(omit: Set<string>): string[] {
	return skillNamesIn(join(ROOT, "skills")).filter((name) => !omit.has(name));
}

if (import.meta.main) {
	const option = (name: string): string | undefined => {
		const index = process.argv.indexOf(name);
		return index > 0 ? process.argv[index + 1] : undefined;
	};
	if (process.argv.includes("--regrade")) {
		const targetFile = resolve(option("--file") ?? RESULT_FILE);
		const record = JSON.parse(readFileSync(targetFile, "utf8")) as { results: CaseResult[]; [k: string]: unknown };
		const catalog = catalogSkills(new Set());
		const native = skillNamesIn(nativeSkillsDir());
		let invalid = 0, failed = 0;
		for (const row of record.results) {
			const valid = isValidAnswer(row.unit, row.answer, allowedAnswers(row.unit, catalog, native));
			row.valid = valid;
			row.pass = !row.error && valid && grade(row.unit, row.kind, row.answer);
			if (!valid) invalid++;
			if (!row.pass) failed++;
		}
		record.passed = record.results.length - failed;
		record.failed = failed;
		record.invalid = invalid;
		writeFileSync(targetFile, `${JSON.stringify(record, null, "\t")}\n`);
		process.stdout.write(`REGRADED ${record.passed}/${record.results.length} passed, ${failed} failed, ${invalid} invalid in ${relative(ROOT, targetFile)}\n`);
		process.exitCode = failed ? 1 : 0;
		process.exit(process.exitCode);
	}
	const only = option("--only")?.split(","), drop = option("--drop");
	const groups = option("--groups")?.split(",");
	if (process.argv.includes("--groups") && !(groups?.length && groups.every(isSkillGroup))) throw new Error(`--groups takes a comma list of ${SKILL_GROUPS.join(", ")}`);
	const omit = leftOut(drop, groups);
	const pin = option("--pin");
	if (process.argv.includes("--pin") && (!pin || !/^[\w.-]+\/[\w.-]+$/.test(pin))) {
		throw new Error("--pin needs an exact provider/model");
	}
	const pinnedFlags = pin ? ["--no-extensions", "--no-model-fallback", "--model", pin] : [];
	const outFile = option("--out") ?? (only || drop || groups ? undefined : RESULT_FILE);
	const cases = JSON.parse(readFileSync(CASES_FILE, "utf8")) as Record<string, UnitCases>;
	const jobs = Object.entries(cases)
		.filter(([unit]) => (only ? only.includes(unit) : !omit.has(unit.split("/")[0] ?? unit)))
		.flatMap(([unit, unitCases]) => (["use", "avoid"] as const).flatMap((kind) => unitCases[kind].map((request) => ({ unit, kind, request }))));
	const cwd = mkdtempSync(join(tmpdir(), "omo-routing-bench-"));
	const started = Date.now();
	let model = "", tokens = 0;
	const nativeDir = nativeSkillsDir();
	const activeCatalog = catalogSkills(omit);
	const nativeNames = skillNamesIn(nativeDir);
	try {
		const catalog = [...activeCatalog.flatMap((name) => ["--skill", join(ROOT, "skills", name)]), "--skill", nativeDir];
		const results = await pool(jobs, Number(option("--concurrency") ?? 4), async ({ unit, kind, request }): Promise<CaseResult> => {
			const slash = unit.indexOf("/");
			const flags = ["--no-tools", "--no-context-files", ...pinnedFlags, ...(slash < 0 ? catalog : ["--skill", join(ROOT, "skills", unit.slice(0, slash))])];
			const prompt = slash < 0 ? `${request}\n\n${SKILL_ASK}` : `$${unit.slice(0, slash)} ${request}\n\n${MODE_ASK}`;
			let reply: HostReply;
			try {
				reply = await askHost(flags, prompt, cwd, 180_000);
				if (!pin && reply.error) reply = await askHost(flags, prompt, cwd, 180_000);
			} catch (error) {
				reply = { text: "", model: "", tokens: 0, outputTokens: 0, turns: 0, seconds: 0, exitCode: 1, tools: [], error: String(error) };
			}
			const observed = `${reply.provider}/${reply.model}`;
			if (pin && !reply.error && observed !== pin) reply.error = `expected ${pin}, got ${observed}`;
			model = pin ?? (reply.model || model);
			tokens += reply.tokens;
			const answer = answerOf(reply.text);
			const valid = isValidAnswer(unit, answer, allowedAnswers(unit, activeCatalog, nativeNames));
			const result: CaseResult = { unit, kind, request, answer, valid, pass: !reply.error && valid && grade(unit, kind, answer) };
			if (reply.error) result.error = reply.error;
			process.stdout.write(`${result.pass ? "pass" : "FAIL"} ${unit} ${kind}: ${reply.error || (valid ? answer : `${answer} (invalid)`)}\n`);
			return result;
		});
		const failed = results.filter((result) => !result.pass);
		const invalid = results.filter((result) => !result.valid).length;
		const record = { date: new Date().toISOString().slice(0, 10), omo: await hostVersion(), model, dropped: drop ?? null, groups: groups ? normalizeGroups(groups) ?? "all" : "all", cases: results.length, passed: results.length - failed.length, failed: failed.length, invalid, tokens, seconds: Math.round((Date.now() - started) / 1000), results };
		if (outFile) {
			mkdirSync(dirname(resolve(outFile)), { recursive: true });
			writeFileSync(outFile, `${JSON.stringify(record, null, "\t")}\n`);
		}
		process.stdout.write(`ROUTING ${record.passed}/${record.cases} passed, ${record.failed} failed, ${record.tokens} tokens, ${record.seconds}s, model ${model}${outFile ? `, written to ${relative(ROOT, resolve(outFile))}` : ""}\n`);
		process.exitCode = failed.length ? 1 : 0;
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
}
