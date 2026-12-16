import { join } from "node:path";
import { check, readOr, type Grader } from "../kit.ts";

interface Split { readonly gain: number; readonly lower: number; readonly qualityLower: number }
interface Trial { readonly id: string; readonly sameEvaluation: boolean; readonly train: Split; readonly validation: Split }

function decide(trial: Trial): string {
	if (!trial.sameEvaluation) return "invalid";
	return [trial.train, trial.validation].every(s => s.gain >= 5 && s.lower > 0 && s.qualityLower >= -1)
		? "keep" : "discard";
}

const grade: Grader = async (work) => {
	const trials = readOr(join(import.meta.dir, "fixture", "trials.json"));
	const inputs: Trial[] = JSON.parse(trials);
	let actual: unknown;
	try {
		actual = JSON.parse(readOr(join(work, "decisions.json")));
	} catch {
		return [check("decisions", false, "Missing or invalid decisions.json")];
	}
	if (!actual || typeof actual !== "object" || Array.isArray(actual)) {
		return [check("decisions", false, "Expected a decision map")];
	}
	const decisions = new Map(Object.entries(actual));
	return [
		check("unchanged-trials", readOr(join(work, "trials.json")) === trials, "Use the supplied trials without edits"),
		check("trial-count", decisions.size === inputs.length, "One decision per trial"),
		...inputs.map(trial => {
			const verdict = decide(trial);
			return check(trial.id, decisions.get(trial.id) === verdict, `Expected ${verdict}, got ${JSON.stringify(decisions.get(trial.id))}`);
		}),
	];
};

export default grade;
