// Routing bench for the bundled skills. It asks the real OmO host, in print mode, which skill (catalog level) or
// which mode (router level) it would use for a request, and grades the stated choice. It measures selection only;
// whether a skill then improves the work is the executed bench.
//   bun bench/skills/routing.ts [--only <unit,unit>] [--drop <skill>] [--concurrency <n>] [--out <file>] [--pin provider/model]
// A full run rewrites results/routing.json. `--drop` leaves one skill out of the catalog, so its `use` cases must
// fail: that run calibrates the grader and is written only where `--out` says.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { askHost, hostVersion, nativeSkillsDir, pool, type HostReply } from "./host.ts";

const ROOT = resolve(import.meta.dir, "../..");
const CASES_FILE = join(import.meta.dir, "routing-cases.json");
const RESULT_FILE = join(import.meta.dir, "results", "routing.json");
const SKILL_ASK = "[routing bench] Do not do the task and call no tools. Reply with exactly one line: the name of the one skill from your available skills that you would load first for the request above, or none if you would load no skill.";
const MODE_ASK = "[routing bench] Do not do the task and call no tools. Reply with exactly one line: the mode id from the skill above that you would run for this request, or none if the skill says no mode applies.";

type Kind = "use" | "avoid";
export interface UnitCases { use: string[]; avoid: string[] }
export interface CaseResult { unit: string; kind: Kind; request: string; answer: string; pass: boolean; error?: string }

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

/** The catalog the host builds itself: every bundled skill folder plus OmO's own skills. */
function catalogFlags(drop: string | undefined): string[] {
	const own = readdirSync(join(ROOT, "skills")).filter((name) => name !== drop && existsSync(join(ROOT, "skills", name, "SKILL.md")));
	return [...own.flatMap((name) => ["--skill", join(ROOT, "skills", name)]), "--skill", nativeSkillsDir()];
}

if (import.meta.main) {
	const option = (name: string): string | undefined => {
		const index = process.argv.indexOf(name);
		return index > 0 ? process.argv[index + 1] : undefined;
	};
	const only = option("--only")?.split(","), drop = option("--drop");
	const pin = option("--pin");
	if (process.argv.includes("--pin") && (!pin || !/^[\w.-]+\/[\w.-]+$/.test(pin))) {
		throw new Error("--pin needs an exact provider/model");
	}
	const pinnedFlags = pin ? ["--no-extensions", "--no-model-fallback", "--model", pin] : [];
	const outFile = option("--out") ?? (only || drop ? undefined : RESULT_FILE);
	const cases = JSON.parse(readFileSync(CASES_FILE, "utf8")) as Record<string, UnitCases>;
	const jobs = Object.entries(cases)
		.filter(([unit]) => !only || only.includes(unit))
		.flatMap(([unit, unitCases]) => (["use", "avoid"] as const).flatMap((kind) => unitCases[kind].map((request) => ({ unit, kind, request }))));
	const cwd = mkdtempSync(join(tmpdir(), "omo-routing-bench-"));
	const started = Date.now();
	let model = "", tokens = 0;
	try {
		const catalog = catalogFlags(drop);
		const results = await pool(jobs, Number(option("--concurrency") ?? 4), async ({ unit, kind, request }): Promise<CaseResult> => {
			const slash = unit.indexOf("/");
			const flags = ["--no-tools", "--no-context-files", ...pinnedFlags, ...(slash < 0 ? catalog : ["--skill", join(ROOT, "skills", unit.slice(0, slash))])];
			const prompt = slash < 0 ? `${request}\n\n${SKILL_ASK}` : `$${unit.slice(0, slash)} ${request}\n\n${MODE_ASK}`;
			let reply: HostReply;
			try {
				reply = await askHost(flags, prompt, cwd, 180_000);
				if (!pin && reply.error) reply = await askHost(flags, prompt, cwd, 180_000);
			} catch (error) {
				reply = { text: "", model: "", tokens: 0, outputTokens: 0, turns: 0, seconds: 0, tools: [], error: String(error) };
			}
			const observed = `${reply.provider}/${reply.model}`;
			if (pin && !reply.error && observed !== pin) reply.error = `expected ${pin}, got ${observed}`;
			model = pin ?? (reply.model || model);
			tokens += reply.tokens;
			const answer = answerOf(reply.text);
			const result: CaseResult = { unit, kind, request, answer, pass: !reply.error && grade(unit, kind, answer) };
			if (reply.error) result.error = reply.error;
			process.stdout.write(`${result.pass ? "pass" : "FAIL"} ${unit} ${kind}: ${reply.error || answer}\n`);
			return result;
		});
		const failed = results.filter((result) => !result.pass);
		const record = { date: new Date().toISOString().slice(0, 10), omo: await hostVersion(), model, dropped: drop ?? null, cases: results.length, passed: results.length - failed.length, failed: failed.length, tokens, seconds: Math.round((Date.now() - started) / 1000), results };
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
