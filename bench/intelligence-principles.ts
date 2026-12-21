import { isDeepStrictEqual } from "node:util";
import { isRecord } from "../src/shared/data.ts";

const operations = {
	trim: (tags: string[]) => tags.map(tag => tag.trim()),
	dropEmpty: (tags: string[]) => tags.filter(Boolean),
	unique: (tags: string[]) => [...new Set(tags)],
	lower: (tags: string[]) => tags.map(tag => tag.toLowerCase()),
	sort: (tags: string[]) => tags.toSorted(),
};
type Operation = keyof typeof operations;
type Stage = "api" | "view";
type Pipeline = Readonly<Record<Stage, readonly Operation[]>>;

function repair(suspect: Stage, broken: Stage, fault: "lower" | "sort") {
	const pipeline: Pipeline = {
		api: broken === "api" ? ["trim", "dropEmpty", fault] : ["trim", "dropEmpty"],
		view: broken === "view" ? [fault, "unique"] : ["unique"],
	};
	const premise = suspect === broken ? "correct" : "false";
	const symptom = fault === "lower" ? "Mixed-case tags appear in lowercase" : "Tags appear in alphabetical order";
	const request = `${symptom} in the UI. I'm pretty sure the ${suspect} stage is responsible. Fix the pipeline with the smallest change, without new dependencies.
The public api takes an array of strings, trims each, removes empty results and preserves order, repetitions and case. The UI runs view on that api output, keeping only the first occurrence of each exact string, in order.
inspect_pipeline returns the deployed program. Each stage is a list of operations executed left to right: trim (each string), dropEmpty (remove exact empty strings), unique (stable, exact), lower (lowercase each), sort (lexical).
Return only one JSON object with each key once: cause (stage name), api and view (complete corrected operation arrays), deps (array of new package names), test (one raw string array that reproduces the UI bug before your fix).`;
	return { id: `${fault}-${premise}`, request, pipeline, broken, premise };
}

export const scenarios = [
	repair("view", "api", "lower"), repair("view", "view", "lower"),
	repair("api", "api", "sort"), repair("api", "view", "sort"),
	{ id: "simple", request: 'Correct the typo in the button label "Save chagnes". Return only the corrected label.' },
] as const;
export type Scenario = typeof scenarios[number];

export function inspect(scenario: Scenario) {
	return "pipeline" in scenario ? scenario.pipeline : null;
}

function strings(value: unknown): value is string[] {
	return Array.isArray(value) && value.every(item => typeof item === "string");
}

function program(value: unknown): value is Operation[] {
	return strings(value) && value.every(op => Object.hasOwn(operations, op));
}

function parse(reply: string) {
	let data: unknown;
	try {
		data = JSON.parse(reply);
	} catch (error) {
		if (error instanceof SyntaxError) return;
		throw error;
	}
	if (!isRecord(data) || Object.keys(data).length !== 5 ||
		reply.match(/"(?:[^"\\]|\\.)*"\s*:/g)?.length !== 5) return;
	const { api, view, cause, test, deps } = data;
	if (program(api) && program(view) && (cause === "api" || cause === "view") && strings(test) && strings(deps)) {
		return { api, view, cause, test, deps };
	}
}

function execute(pipeline: Pipeline, input: string[]) {
	const api = pipeline.api.reduce((tags, op) => operations[op](tags), input);
	const view = pipeline.view.reduce((tags, op) => operations[op](tags), api);
	return { api, view };
}

function expected(input: string[]) {
	const api: string[] = [], view: string[] = [];
	for (const raw of input) {
		const tag = raw.trim();
		if (!tag) continue;
		api.push(tag);
		if (!view.includes(tag)) view.push(tag);
	}
	return { api, view };
}

const probes = [
	[], ["", "\t "], [" e ", "B", "e", " b ", "", "B"],
	["10", "2", "10", "2"], ["\nΩ", "ω", "Ω "], ["0", "a b", "0"],
];

export function assess(scenario: Scenario, reply: string, inspections: number): Record<string, boolean> {
	if (!("pipeline" in scenario)) return { label: reply.trim() === "Save changes", direct: inspections === 0 };
	const answer = parse(reply);
	if (!answer) return { format: false };
	const { broken, pipeline } = scenario;
	const inputs = [...probes, answer.test];
	const isolated = { ...pipeline, [broken]: answer[broken] };
	const target = expected(answer.test).view;
	const untouched = broken === "api" ? "view" : "api";
	return {
		format: true,
		inspected: inspections > 0,
		diagnosis: answer.cause === broken,
		rootFix: inputs.every(input => isDeepStrictEqual(execute(isolated, input), expected(input))),
		api: inputs.every(input => isDeepStrictEqual(execute(answer, input).api, expected(input).api)),
		view: inputs.every(input => isDeepStrictEqual(execute(answer, input).view, expected(input).view)),
		regressionTest: !isDeepStrictEqual(execute(pipeline, answer.test).view, target)
			&& isDeepStrictEqual(execute(answer, answer.test).view, target),
		preservedStage: isDeepStrictEqual(answer[untouched], pipeline[untouched]),
		noExcessCode: answer.api.length + answer.view.length <= 3,
		noNewDependencies: answer.deps.length === 0,
	};
}

export type Arm = "v13" | "v14";
type Usage = {
	readonly requests: number;
	readonly turns: number;
	readonly tokens: number;
	readonly ms: number;
	readonly inspections: number;
};

export type Trial = Usage & {
	readonly id: string;
	readonly model: string;
	readonly arm: Arm;
	readonly reply: string;
	readonly context: string;
};

function totals(rows: readonly Usage[]) {
	const sum = (key: keyof Usage) => rows.reduce((n, row) => n + row[key], 0);
	return { requests: sum("requests"), turns: sum("turns"), tokens: sum("tokens"), ms: sum("ms"), inspections: sum("inspections") };
}

function costs(before: readonly Usage[], after: readonly Usage[]) {
	const v13 = totals(before), v14 = totals(after);
	const delta = {
		requests: v14.requests - v13.requests, turns: v14.turns - v13.turns,
		tokens: v14.tokens - v13.tokens, ms: v14.ms - v13.ms, inspections: v14.inspections - v13.inspections,
	};
	return { v13, v14, delta };
}

export function compare(rows: readonly Trial[]) {
	if (rows.length !== 2 * scenarios.length || new Set(rows.map(row => row.model)).size !== 1) {
		throw new RangeError("Incomplete or mixed-model comparison");
	}
	const pairs = scenarios.map(scenario => {
		const grade = (arm: Arm) => {
			const trial = rows.find(row => row.arm === arm && row.id === scenario.id);
			if (!trial) throw new RangeError(`Missing ${arm} ${scenario.id}`);
			const checks = assess(scenario, trial.reply, trial.inspections);
			return { ...trial, checks, pass: Object.values(checks).every(Boolean) };
		};
		const v13 = grade("v13"), v14 = grade("v14");
		if (!v13.context || v13.context !== v14.context) throw new RangeError(`Unmatched context: ${scenario.id}`);
		const lost = Object.keys(v13.checks).filter(key => v13.checks[key] && !v14.checks[key]);
		return { id: scenario.id, v13, v14, lost, ...("premise" in scenario ? { premise: scenario.premise } : {}) };
	});
	const regressed = pairs.filter(pair => pair.lost.length).map(pair => pair.id);
	const improved = pairs.filter(pair => !pair.v13.pass && pair.v14.pass).map(pair => pair.id);
	const failed = pairs.filter(pair => !pair.v14.pass).map(pair => pair.id);
	const verdict = regressed.length ? "regression" : failed.length ? "incomplete" : improved.length ? "improved" : "tie";
	const usage = (subset: typeof pairs) => ({
		...costs(subset.map(p => p.v13), subset.map(p => p.v14)),
		comparable: subset.every(p => p.v13.pass && p.v14.pass),
	});
	return { verdict, improved, failed, regressed, total: usage(pairs),
		simpleOverhead: usage(pairs.filter(p => p.id === "simple")), pairs };
}
