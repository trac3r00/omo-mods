import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import type { CheckOptions, CheckResult } from "./formal.ts";

export interface Execution {
	readonly code: string | number | undefined;
	readonly stdout: string;
	readonly stderr: string;
	readonly failure?: string;
}

export interface PythonExpectation {
	readonly property: string;
	readonly actions: readonly string[];
}

function identifier(value: unknown): value is string {
	return typeof value === "string" && /^[A-Za-z_]\w*$/.test(value);
}

export function pythonExpectation(property: unknown, actions: unknown): PythonExpectation {
	if (!identifier(property) || !Array.isArray(actions) || !actions.length || !actions.every(identifier)
		|| actions.includes(property) || new Set(actions).size !== actions.length) {
		throw new TypeError("tla-py requires an expected invariant (property) and distinct expected actions");
	}
	return { property, actions };
}

function frame(lines: string[], file: string, expected: PythonExpectation) {
	let i = 0;
	if (lines[i++] !== "---- MODULE Frame ----") return;
	const variables = lines[i++]?.match(/^VARIABLES (.+)$/)?.[1];
	if (!variables || lines[i++] !== `vars == <<${variables}>>` || lines[i++] !== "Init ==") return;
	const names = variables.split(", ");
	if (!names.every(identifier) || new Set(names).size !== names.length) return;
	for (const name of names) {
		const initial = lines[i++];
		if (!initial?.startsWith(`  /\\ ${name} = `) && !initial?.startsWith(`  /\\ ${name} \\in {`)) return;
	}
	if (lines[i++] !== "Next ==") return;
	const missing = new Set(expected.actions);
	const asyncActions = new Set<string>();
	for (const _ of expected.actions) {
		const step = lines[i++]?.match(/^ {2}\\\/(?: \\E .+ :)? ([A-Za-z_]\w*)(?:\([\w, ]+\))?( {2}\\\* async: every await is a step)?$/);
		const action = step?.[1];
		if (!action || !missing.delete(action)) return;
		if (step[2]) asyncActions.add(action);
	}
	if (lines[i++] !== "Spec == Init /\\ [][Next]_vars") return;
	const rules = new Set<string>();
	while (lines[i] !== "====") {
		const rule = lines[i++]?.match(/^([A-Za-z_]\w*) == TRUE$/)?.[1];
		if (!rule || rules.has(rule) || expected.actions.includes(rule)) return;
		rules.add(rule);
	}
	if (!rules.has(expected.property) || lines[++i] !== "SPECIFICATION Spec" || lines[++i] !== "INVARIANTS") return;
	for (const rule of rules) if (lines[++i] !== `  ${rule}`) return;
	if (lines[++i] !== "CHECK_DEADLOCK FALSE") return;
	const header = `Checking ${basename(file)}: ${names.length} state variables, ${expected.actions.length} actions, ${rules.size} invariants and checks, `;
	const checking = lines[++i];
	if (!checking?.startsWith(header) || !/^[1-9]\d* initial states\.$/.test(checking.slice(header.length))) return;
	return { outline: lines.slice(0, i + 1).join("\n"), report: lines.slice(i + 1), names, asyncActions };
}

function counterexample(report: string[], names: string[], expected: PythonExpectation, asyncActions: Set<string>) {
	if (report[0] !== `Error: Invariant ${expected.property} is violated.`
		|| report[1] !== "Error: The behavior up to this point is:"
		|| report[2] !== "State 1: <Initial predicate>") return false;
	let i = 3;
	let state = 1;
	const tasks = new Map<string, string>();
	let shown: string[] | undefined;
	for (;;) {
		const fields: string[] = [];
		while (report[i]?.startsWith("  ")) {
			const key = report[i++]?.match(/^ {2}(\w+) = .+$/)?.[1];
			if (!key || !names.includes(key) || fields.includes(key)) return false;
			fields.push(key);
		}
		if (!fields.length || report[i++] !== "" || (shown && fields.join() !== shown.join())) return false;
		shown = fields;
		if (i === report.length) return true;
		const next = report[i++]?.match(/^State (\d+): <(\w+)\((.*)\)(?:( resumes)? \[task ([1-9]\d*)\])?>$/);
		if (next?.[1] !== String(++state) || !next[2] || !expected.actions.includes(next[2])) return false;
		const task = next[5];
		if (asyncActions.has(next[2]) !== Boolean(task)) return false;
		if (task) {
			const call = `${next[2]}(${next[3]})`;
			if (next[4] && tasks.get(task) !== call) return false;
			tasks.set(task, call);
		}
	}
}

function evidence(run: Execution, file: string, expected: PythonExpectation) {
	if (run.failure || run.stderr || (run.code !== 0 && run.code !== 12)) return;
	const parsed = frame(run.stdout.replaceAll("\r\n", "\n").replace(/\n$/, "").split("\n"), file, expected);
	if (!parsed) return;
	const { report, outline, names } = parsed;
	const depth = report.pop()?.match(/^The depth of the state graph search is (\d+)\. Finished in \d+\.\d{2}s\.$/)?.[1];
	const summary = report.pop();
	const counts = summary?.match(/^([\d,]+) states generated, ([\d,]+) distinct states found, ([\d,]+) states left on queue\.$/);
	if (!depth || !summary || !counts) return;
	const numbers = counts.slice(1).map(value => Number(value.replaceAll(",", "")));
	if (!numbers.every((n, i) => Number.isSafeInteger(n) && n.toLocaleString("en-US") === counts[i + 1])) return;
	const [generated = 0, distinct = 0, queued = 0] = numbers;
	if (!distinct || generated < distinct || queued > distinct) return;
	if (run.code === 12 && counterexample(report, names, expected, parsed.asyncActions)) {
		return { status: "violation", detail: report.join("\n").slice(0, 4000) } as const;
	}
	if (run.code === 0 && report.length === 1 && report[0] === "Model checking completed. No error has been found."
		&& !queued && distinct > 1 && Number(depth) > 0 && Number(depth) <= distinct) {
		return { status: "bounded", detail: summary, outline, distinct } as const;
	}
}

function incomplete(stage: string, run: Execution): CheckResult {
	const reason = run.failure ?? (run.code === "ENOENT" ? "checker missing; check OMO_TLA_PY_BIN"
		: `incomplete or conflicting evidence (exit ${run.code}); check frame, coverage and TLA2TOOLS_JAR`);
	return { status: "inconclusive", detail: `tla-py ${stage}: ${reason}` };
}

export async function checkPython(file: string, { python: expected, beforeCoverage }: CheckOptions,
	run: (args: string[], env: NodeJS.ProcessEnv) => Promise<Execution>): Promise<CheckResult> {
	if (!expected || /[*?[]/.test(file)) return { status: "inconclusive", detail: "expected a literal model path and tla-py contract" };
	pythonExpectation(expected.property, expected.actions);
	const jar = process.env.TLA2TOOLS_JAR ?? join(homedir(), ".cache/tla-py/tla2tools-v1.8.0.jar");
	if (!isAbsolute(jar)) return { status: "inconclusive", detail: "TLA2TOOLS_JAR must be absolute" };
	const env = { TLA2TOOLS_JAR: jar, PYTHONDONTWRITEBYTECODE: "1" };
	const args = ["--frame", "--strict-throws", file];
	const tlc = await run(["--engine", "tlc", "-workers", "1", ...args], env);
	const result = evidence(tlc, file, expected);
	if (!result) return incomplete("TLC", tlc);
	if (result.status === "violation") return result;
	if (beforeCoverage && !await beforeCoverage()) return { status: "inconclusive", detail: "verification no longer active" };
	const direct = await run(["--engine", "python", ...args], env);
	const coverage = evidence(direct, file, expected);
	if (coverage?.status !== "bounded" || result.outline !== coverage.outline || result.distinct !== coverage.distinct) {
		return incomplete("action coverage", direct);
	}
	return { status: "bounded", detail: result.detail };
}
