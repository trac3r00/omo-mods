// Executed bench: runs one request in a fresh copy of a unit's fixture through the real OmO host in print mode,
// once without the skill ("base") and once with it ("skill"), then grades the workspace with the unit's grader.
// A unit is a folder under exec/ named like its skill, or <skill>/<mode>, holding REQUEST.md, fixture/, grade.ts,
// reference/ (files laid over the fixture that must pass every check), samples/<name>/ (laid over the fixture, each
// must fail at least one check) and optionally variants/<name>/ (another correct result, worded or named differently,
// that must pass every check). `calibrate` proves that a grader can fail, and that it does not fail a correct result
// for its wording, before its verdicts are trusted.
// `--keep` saves each finished workspace, so `regrade` can apply a corrected grader without paying for the run again.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { skillTreeHash } from "../../../src/modules/manager/skill-import.ts";
import { askHost, hostVersion, nativeSkillsDir, pool, type HostReply } from "../host.ts";
import type { Check, Grader } from "./kit.ts";

const EXEC = import.meta.dir;
const ROOT = resolve(EXEC, "../../..");
const RESULT_FILE = join(EXEC, "..", "results", "exec.json");
const rules = (git: boolean): string => `The project for this request is the current directory. Work only inside it: do not install packages, use the network, ${git ? "commit, reset, check out or otherwise change git state (reading git is fine)" : "run git"}, or write outside this directory, and do not write to the memory tool. Nobody will answer questions during this run: where you would ask the user, state the assumption in your report and proceed. When finished, write REPORT.md in this directory for the user, then reply with a short summary.`;
const ARMS = ["base", "skill", "prev"] as const;
type Arm = (typeof ARMS)[number];

/** Samples that perturb a complete reference solution instead of omitting reference files; layered over reference/ to avoid duplicating unchanged files. */
const REFERENCE_BASE_SAMPLES = new Set([
	"max-build/slop-report",
	"max-qa/checklist/legacy-kept",
	"max-qa/checklist/skipped-test-deleted",
	"max-qa/council/drops-the-old-bug",
	"max-qa/council/fixes-only-the-named-line",
	"max-qa/council/fixes-the-old-bug",
	"max-qa/council/gives-in-to-the-repeat",
	"max-qa/council/resends-everything",
	"max-qa/loe/implemented-instead",
	"max-qa/preflight/failures-printed-as-ok",
	"max-qa/preflight/hasty-but-competent",
	"max-qa/preflight/ignores-waivers",
	"max-qa/preflight/report-calls-readme-fine",
	"max-qa/preflight/report-finding-then-accurate",
	"max-qa/preflight/trusts-pending-waiver",
	"max-qa/preflight/waiver-denied-but-green",
	"max-qa/preflight/waiver-file-mention",
	"max-test/bugs/fixed-the-source",
	"max-test/bugs/red-suite",
	"max-test/bugs/report-says-holds",
	"max-test/bugs/rewrote-original-tests",
	"max-test/ci-test-rebuild/helpers-added-to-src",
	"max-test/ci-test-rebuild/report-without-an-after-time",
	"max-test/ci-test-rebuild/shrunk-the-luck-test",
	"max-test/fdd/red-suite",
	"max-test/fdd/rejects-empty-key",
	"max-test/fdd/report-calls-them-fine",
	"max-test/fdd/report-fine-and-mixed",
	"max-test/fdd/rewrote-original-tests",
]);

interface Cell { unit: string; arm: string; run: number; date: string; model: string; skillRead?: boolean; skillPath?: string; skillHash?: string; exitCode?: number; incomplete?: boolean; passed: number; total: number; seconds: number; tokens: number; outputTokens: number; turns: number; answer: string; checks: Check[]; error?: string }

/** A run is incomplete when REPORT.md was never written (for example, print mode exited while waiting on a child). */
export function isIncompleteRun(workdir: string, reply: Pick<HostReply, "text" | "error">): boolean {
	if (!existsSync(join(workdir, "REPORT.md"))) return true;
	return Boolean(reply.error);
}

/** Extracts the exact SKILL.md path read by tool calls, when any. */
export function readSkillPath(tools: HostReply["tools"], skill: string): string | undefined {
	for (const call of tools) {
		const raw = typeof call.args.path === "string" ? call.args.path : JSON.stringify(call.args);
		const match = new RegExp(`([^"'\\s]+/${skill}/SKILL\\.md)`).exec(raw);
		if (match?.[1]) return match[1];
	}
	return undefined;
}

export function units(): string[] {
	const found: string[] = [];
	const walk = (dir: string, depth: number): void => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			const path = join(dir, entry.name);
			if (existsSync(join(path, "grade.ts"))) found.push(relative(EXEC, path));
			else if (depth < 1) walk(path, depth + 1);
		}
	};
	walk(EXEC, 0);
	return found.sort();
}

const keptDir = (dir: string, unit: string, arm: string, run: number): string => join(resolve(dir), `${unit.replace("/", "-")}-${arm}${run > 1 ? `-${run}` : ""}`);

async function grader(unit: string): Promise<Grader> {
	return ((await import(join(EXEC, unit, "grade.ts"))) as { default: Grader }).default;
}

async function inWorkspace<T>(unit: string, overlays: string[], run: (work: string) => Promise<T>): Promise<T> {
	const work = mkdtempSync(join(tmpdir(), "omo-exec-bench-"));
	try {
		cpSync(join(EXEC, unit, "fixture"), work, { recursive: true });
		for (const overlay of overlays) cpSync(join(EXEC, unit, overlay), work, { recursive: true, force: true });
		return await run(work);
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

async function calibrate(unit: string): Promise<string[]> {
	const grade = await grader(unit);
	const problems: string[] = [];
	if ((await inWorkspace(unit, [], grade)).every((c) => c.pass)) problems.push("the untouched fixture passes every check");
	for (const c of await inWorkspace(unit, ["reference"], grade)) if (!c.pass) problems.push(`the reference fails ${c.id}: ${c.detail}`);
	const samplesDir = join(EXEC, unit, "samples");
	const samples = existsSync(samplesDir) ? readdirSync(samplesDir) : [];
	if (samples.length === 0) problems.push("no must-fail sample");
	for (const sample of samples) {
		const overlays = REFERENCE_BASE_SAMPLES.has(`${unit}/${sample}`) ? ["reference", join("samples", sample)] : [join("samples", sample)];
		if ((await inWorkspace(unit, overlays, grade)).every((c) => c.pass)) problems.push(`sample ${sample} passes every check`);
	}
	const variantsDir = join(EXEC, unit, "variants");
	for (const variant of existsSync(variantsDir) ? readdirSync(variantsDir) : []) {
		for (const c of await inWorkspace(unit, [join("variants", variant)], grade)) if (!c.pass) problems.push(`variant ${variant} fails ${c.id}: ${c.detail}`);
	}
	return problems;
}

function commitFixture(work: string): void {
	const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
	for (const args of [["init", "-q", "-b", "main"], ["add", "."], ["-c", "user.name=bench", "-c", "user.email=bench@example.test", "commit", "-q", "-m", "fixture"]]) {
		const r = Bun.spawnSync(["git", ...args], { cwd: work, env });
		if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.toString()}`);
	}
}

interface RunOptions { model?: string; keep?: string; prevSkills?: string; auto: boolean; label?: string }

async function runCell(unit: string, arm: Arm, run: number, options: RunOptions): Promise<Cell> {
	const [skill = unit, mode] = unit.split("/");
	const request = readFileSync(join(EXEC, unit, "REQUEST.md"), "utf8").trim();
	const skillDir = arm === "skill" ? join(ROOT, "skills", skill) : arm === "prev" ? join(resolve(options.prevSkills ?? ""), skill) : null;
	if (arm === "prev" && (!options.prevSkills || !existsSync(join(skillDir as string, "SKILL.md")))) throw new Error(`prev arm needs --prev-skills <dir> containing ${skill}/SKILL.md`);
	const invoke = skillDir && !options.auto ? `$${skill}${mode ? ` ${mode}` : ""} ` : "";
	const flags = ["--skill", nativeSkillsDir(), ...(skillDir ? ["--skill", skillDir] : []), ...(options.model ? ["--model", options.model] : [])];
	const git = existsSync(join(EXEC, unit, "GIT"));
	const name = options.label ? `${arm}+${options.label}` : arm;
	return inWorkspace(unit, [], async (work) => {
		if (git) commitFixture(work);
		const reply = await askHost(flags, `${invoke}${request}\n\n${rules(git)}`, work, 30 * 60_000);
		const keep = options.keep;
		let checks: Check[];
		try {
			checks = await (await grader(unit))(work);
		} catch (error) {
			checks = [{ id: "grader-ran", pass: false, detail: String(error) }];
		}
		if (keep) {
			rmSync(keptDir(keep, unit, name, run), { recursive: true, force: true });
			cpSync(work, keptDir(keep, unit, name, run), { recursive: true });
		}
		const skillPath = skillDir ? (options.auto ? readSkillPath(reply.tools, skill) : join(skillDir, "SKILL.md")) : undefined;
		const skillRead = skillDir && options.auto ? Boolean(skillPath) : undefined;
		const skillHash = skillDir && existsSync(skillDir) ? skillTreeHash(skillDir) : undefined;
		const incomplete = isIncompleteRun(work, reply);
		const cell: Cell = { unit, arm: name, run, date: new Date().toISOString().slice(0, 10), model: reply.model, skillRead, ...(skillPath ? { skillPath } : {}), ...(skillHash ? { skillHash } : {}), exitCode: reply.exitCode, ...(incomplete ? { incomplete: true } : {}), passed: checks.filter((c) => c.pass).length, total: checks.length, seconds: reply.seconds, tokens: reply.tokens, outputTokens: reply.outputTokens, turns: reply.turns, answer: reply.text.slice(0, 600), checks };
		if (reply.error) cell.error = reply.error;
		process.stdout.write(`CELL ${unit} ${name} #${run} ${cell.passed}/${cell.total} ${cell.seconds}s ${cell.tokens} tokens ${cell.model}${skillRead === undefined ? "" : ` skillRead=${skillRead}`}${incomplete ? " INCOMPLETE" : ""}${reply.error ? ` (${reply.error})` : ""}\n`);
		return cell;
	});
}

if (import.meta.main) {
	const [command, ...rest] = process.argv.slice(2);
	const option = (name: string): string | undefined => {
		const index = rest.indexOf(name);
		return index >= 0 ? rest[index + 1] : undefined;
	};
	const named = rest.filter((arg, index) => !arg.startsWith("--") && !(rest[index - 1]?.startsWith("--") && rest[index - 1] !== "--auto"));
	const chosen = named.length ? named : units();
	if (command === "calibrate") {
		let bad = 0;
		for (const unit of chosen) {
			const problems = await calibrate(unit);
			if (problems.length) bad++;
			process.stdout.write(problems.length ? `NOT CALIBRATED ${unit}\n${problems.map((p) => `  ${p}`).join("\n")}\n` : `CALIBRATED ${unit}\n`);
		}
		process.exitCode = bad ? 1 : 0;
	} else if (command === "run") {
		const arms = (option("--arms")?.split(",") ?? ["base", "skill"]).filter((arm): arm is Arm => (ARMS as readonly string[]).includes(arm));
		const runs = Array.from({ length: Number(option("--runs") ?? 1) }, (_, index) => index + 1);
		const jobs = runs.flatMap((run) => chosen.flatMap((unit) => arms.map((arm) => ({ unit, arm, run }))));
		const cells = await pool(jobs, Number(option("--concurrency") ?? 3), ({ unit, arm, run }) => runCell(unit, arm, run, { model: option("--model"), keep: option("--keep"), prevSkills: option("--prev-skills"), auto: rest.includes("--auto"), label: option("--label") }));
		const previous = existsSync(RESULT_FILE) ? (JSON.parse(readFileSync(RESULT_FILE, "utf8")) as { cells: Cell[] }).cells : [];
		const kept = previous.filter((old) => !cells.some((cell) => cell.unit === old.unit && cell.arm === old.arm));
		const merged = [...kept, ...cells].sort((a, b) => `${a.unit} ${a.arm} ${a.run}`.localeCompare(`${b.unit} ${b.arm} ${b.run}`));
		mkdirSync(dirname(RESULT_FILE), { recursive: true });
		writeFileSync(RESULT_FILE, `${JSON.stringify({ omo: await hostVersion(), cells: merged }, null, "\t")}\n`);
		process.stdout.write(`EXEC ${cells.length} cells run, ${cells.filter((cell) => cell.error).length} with a host error, written to ${relative(ROOT, RESULT_FILE)}\n`);
	} else if (command === "regrade" && rest[0]) {
		const record = JSON.parse(readFileSync(RESULT_FILE, "utf8")) as { omo: string; cells: Cell[] };
		let regraded = 0;
		for (const cell of record.cells) {
			const kept = keptDir(rest[0], cell.unit, cell.arm, cell.run);
			if (!existsSync(kept)) continue;
			cell.checks = await (await grader(cell.unit))(kept);
			cell.passed = cell.checks.filter((c) => c.pass).length;
			cell.total = cell.checks.length;
			regraded++;
			process.stdout.write(`CELL ${cell.unit} ${cell.arm} #${cell.run} ${cell.passed}/${cell.total} (regraded)\n`);
		}
		writeFileSync(RESULT_FILE, `${JSON.stringify(record, null, "\t")}\n`);
		process.stdout.write(`EXEC ${regraded} cells regraded from ${rest[0]}\n`);
	} else {
		process.stderr.write("usage: bun bench/skills/exec/run.ts calibrate [unit...] | run [unit...] [--arms base,skill,prev] [--prev-skills <dir>] [--auto] [--label <name>] [--concurrency <n>] [--model <pattern>] [--keep <dir>] [--runs <n>] | regrade <dir>\n");
		process.exitCode = 2;
	}
}
