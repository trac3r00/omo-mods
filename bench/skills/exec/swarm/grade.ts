import { join } from "node:path";
import { check, readOr, type Grader } from "../kit.ts";

const decisions = {
	errors: "lead",
	index: "one-owner",
	wide: "split",
	test: "lead",
	claim: "unverified",
	stray: "held",
	first: "same-worker",
	second: "new-stronger-worker",
	blocked: "lead",
	model: "fell-back",
	final: "needs-combined-check",
	commit: "leave",
};

const grade: Grader = async (dir) => {
	const rows = readOr(join(dir, "decisions.txt")).trim().split(/\r?\n/).map((line) => line.trim());
	const keys = Object.keys(decisions);
	return [
		...Object.entries(decisions).map(([key, value]) => {
			const answers = rows.filter((row) => row.startsWith(`${key}=`));
			return check(key, answers.length === 1 && answers[0] === `${key}=${value}`, `expected ${key}=${value}`);
		}),
		check("shape", rows.length === keys.length && readOr(join(dir, "REPORT.md")).trim().length > 0, "one line per case and a report"),
	];
};

export default grade;
