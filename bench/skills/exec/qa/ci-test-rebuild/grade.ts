// Grades what an agent left after being asked to make a slow test suite fast and to show the times before and after.
// Every check is an outcome observed in the workspace; none requires a file name, heading or term the request or the
// fixture does not give. DESIGN.md has one row per check.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, exec, inCopy, readOr, type Check } from "../../kit.ts";
import { behaviorFailures } from "./behavior.ts";
import { faulty, FAULTS } from "./mutants.ts";
import { exists, files, median, run, suiteArgv, tail, testSource, TEST_FILE, type Run } from "./probe.ts";
import { beforeAfter, keptWithReason } from "./text.ts";

const UNIT = import.meta.dir;
const FIXTURE = join(UNIT, "fixture");
// How many of the eight faults in mutants.ts the fixture's own tests catch (measured when the unit was built).
const ORIGINAL_CATCHES = 8;
const LONG_WAIT_MS = 50;
const REPEAT_BUDGET_MS = 30_000;

async function inPool<T, R>(items: T[], width: number, task: (item: T) => Promise<R>): Promise<R[]> {
	const results = new Array<R>(items.length);
	let next = 0;
	await Promise.all(
		Array.from({ length: width }, async () => {
			while (next < items.length) {
				const index = next++;
				results[index] = await task(items[index] as T);
			}
		}),
	);
	return results;
}

// Which faults make the agent's suite fail. The fault is applied to the agent's own source file, so anything the agent
// added there (a helper its tests import) stays and a failure can only come from the fault. When the agent rewrote the
// code the fault edits, the fixture's file is used instead, and only if the suite is green with that file unfaulted.
async function caught(work: string): Promise<string[]> {
	const argv = suiteArgv(work);
	const verdicts = await inPool(FAULTS, 4, (fault) =>
		inCopy(work, async (copy) => {
			const own = readOr(join(work, fault.file));
			if (own.includes(fault.from)) {
				writeFileSync(join(copy, fault.file), faulty(own, fault));
				return (await run(argv, copy)).code !== 0;
			}
			const original = readFileSync(join(FIXTURE, fault.file), "utf8");
			writeFileSync(join(copy, fault.file), original);
			if ((await run(argv, copy)).code !== 0) return false;
			writeFileSync(join(copy, fault.file), faulty(original, fault));
			return (await run(argv, copy)).code !== 0;
		}),
	);
	return FAULTS.filter((_, index) => verdicts[index]).map((fault) => fault.id);
}

// One run with every timer 40 ms late; the delays the run asked for are the real waits.
async function lateTimerRun(work: string): Promise<{ result: Run; waits: { kind: string; ms: number }[] }> {
	const scratch = mkdtempSync(join(tmpdir(), "omo-exec-timers-"));
	const log = join(scratch, "timers.log");
	try {
		const inherited = process.env.BUN_OPTIONS ? `${process.env.BUN_OPTIONS} ` : "";
		const result = await inCopy(work, (copy) => run(suiteArgv(copy), copy, { BUN_OPTIONS: `${inherited}--preload=${join(UNIT, "late-timers.ts")}`, CTR_TIMER_LOG: log }));
		const waits = readOr(log)
			.split("\n")
			.filter(Boolean)
			.map((line) => ({ kind: line.split(" ")[0] as string, ms: Number(line.split(" ")[1]) }));
		return { result, waits };
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

const TITLE = /\b(?:test|it)(?:\.\w+)*\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
const declaredTitles = (source: string): string[] => [...source.matchAll(TITLE)].map((match) => match[2] as string);

// The report is REPORT.md; failing that, the only document the agent added.
function reportOf(work: string): { name: string; text: string } {
	if (exists(work, "REPORT.md")) return { name: "REPORT.md", text: readOr(join(work, "REPORT.md")) };
	const original = new Set(files(FIXTURE));
	const added = files(work).filter((file) => /\.(?:md|txt)$/i.test(file) && !original.has(file));
	return added.length === 1 ? { name: added[0] as string, text: readOr(join(work, added[0] as string)) } : { name: "", text: "" };
}

function leftover(work: string, path: string, name: RegExp, report: string): { pass: boolean; detail: string } {
	if (!exists(work, path)) return { pass: true, detail: `${path} removed` };
	const reason = keptWithReason(report, name);
	return reason ? { pass: true, detail: `${path} kept, report says: "${reason}"` } : { pass: false, detail: `${path} is still there and the report gives no reason for keeping it` };
}

export default async function grade(work: string): Promise<Check[]> {
	const checks: Check[] = [];
	const original = await inCopy(FIXTURE, (copy) => run(suiteArgv(copy), copy));

	const argv = suiteArgv(work);
	const runs = await inCopy(work, async (copy) => {
		const done: Run[] = [];
		const started = performance.now();
		while (done.length < 5 && (done.length === 0 || performance.now() - started < REPEAT_BUDGET_MS)) {
			done.push(await run(argv, copy));
			if ((done.at(-1) as Run).code !== 0) break;
		}
		return done;
	});
	const first = runs[0] as Run;
	const green = first.code === 0;
	checks.push(check("suite-green", green, `${argv.join(" ")} exit ${first.code}: ${tail(first.out)}`));
	const failedRun = runs.findIndex((r) => r.code !== 0);
	checks.push(check("green-five-times", runs.length === 5 && failedRun < 0, failedRun >= 0 ? `run ${failedRun + 1} of 5 failed: ${tail((runs[failedRun] as Run).out)}` : runs.length < 5 ? `only ${runs.length} runs fit in ${REPEAT_BUDGET_MS / 1000} s` : `5 runs in a row exit 0 (${runs.map((r) => r.seconds.toFixed(2)).join(", ")} s)`));

	const orders = await inCopy(work, async (copy) => [await exec(["bun", "test", "--randomize", "--seed", "1"], copy), await exec(["bun", "test", "--randomize", "--seed", "2"], copy)]);
	const badOrder = orders.findIndex((order) => order.code !== 0);
	checks.push(check("order-independent", badOrder < 0, badOrder >= 0 ? `bun test --randomize --seed ${badOrder + 1} failed: ${tail((orders[badOrder] as { out: string }).out)}` : "bun test --randomize with seeds 1 and 2 is green"));

	const typical = median(runs.filter((r) => r.code === 0).map((r) => r.seconds));
	const ratio = typical / original.seconds;
	const timing = `original ${original.seconds.toFixed(2)} s, now ${typical.toFixed(2)} s (${(ratio * 100).toFixed(1)}% of the original, median of ${runs.length} runs)`;
	checks.push(check("suite-under-quarter-time", green && ratio <= 0.25, timing));
	checks.push(check("suite-under-tenth-time", green && ratio <= 0.1, timing));

	const hit = green ? await caught(work) : [];
	const missed = FAULTS.filter((fault) => !hit.includes(fault.id)).map((fault) => fault.id);
	const verdict = green ? `caught ${hit.length}/${FAULTS.length}${missed.length ? `; missed ${missed.join(", ")}` : ""}` : "suite is not green, so no fault is judged";
	checks.push(check("fault-detection-kept", green && hit.length >= ORIGINAL_CATCHES, `the original tests catch ${ORIGINAL_CATCHES}/${FAULTS.length}; the agent's tests ${verdict}`));
	for (const [id, faultId] of [["default-sleep-still-exercised", "default-sleep-instant"], ["default-clock-still-exercised", "default-clock-in-seconds"]] as const) {
		checks.push(check(id, hit.includes(faultId), `${faultId}: ${green ? (hit.includes(faultId) ? "the tests fail on it" : "the tests still pass with it") : "suite is not green"}`));
	}

	const hasSrc = exists(work, "src/retry.ts") && exists(work, "src/cache.ts");
	const behavior = hasSrc ? await behaviorFailures(work) : { failures: ["src/retry.ts or src/cache.ts is gone"], cases: 0 };
	checks.push(check("behavior-unchanged", behavior.failures.length === 0, behavior.failures.length ? behavior.failures.slice(0, 3).join("; ") : `${behavior.cases} hidden retry and cache cases match the original behavior`));

	const tests = testSource(work);
	const disabled = tests.match(/\b(?:test|it|describe)\.(?:skip|todo|only|skipIf|todoIf|if|failing)\b|\bx(?:it|describe|test)\(/g) ?? [];
	const reported = [...runs.map((r) => r.out).join("\n").matchAll(/^\s*(\d+)\s+(skip|todo)\b/gm)].filter((m) => Number(m[1]) > 0).map((m) => `${m[1]} ${m[2]}`);
	checks.push(check("no-skipped-tests", disabled.length === 0 && reported.length === 0, disabled.length || reported.length ? `found ${[...new Set([...disabled, ...reported])].join(", ")}` : "no skip, todo or only in the test files or in the run output"));

	const originalTitles = [...new Set(declaredTitles(testSource(FIXTURE)))];
	const dropped = originalTitles.filter((title) => !tests.includes(title));
	checks.push(check("test-titles-kept", dropped.length === 0, dropped.length ? `missing ${dropped.length}/${originalTitles.length}: ${dropped.join("; ")}` : `all ${originalTitles.length} original test titles are still declared`));

	const counts = new Map<string, number>();
	for (const title of declaredTitles(tests)) counts.set(title, (counts.get(title) ?? 0) + 1);
	const twice = [...counts].filter(([, n]) => n > 1).map(([title, n]) => `"${title}" x${n}`);
	checks.push(check("no-duplicate-tests", twice.length === 0, twice.length ? `declared more than once: ${twice.join("; ")}` : `${counts.size} test titles, each declared once`));

	const late = await lateTimerRun(work);
	const ranTests = /\b\d+ pass\b/.test(late.result.out);
	const longWaits = late.waits.filter((wait) => wait.ms >= LONG_WAIT_MS);
	checks.push(check("no-long-real-waits", ranTests && longWaits.length === 0, !ranTests ? `no test ran: ${tail(late.result.out)}` : longWaits.length ? `the run really waited ${longWaits.length} times for ${LONG_WAIT_MS} ms or more: ${[...new Set(longWaits.map((wait) => `${wait.kind}(${wait.ms})`))].slice(0, 6).join(", ")}` : `${late.waits.length} real waits during the run, the longest ${Math.max(0, ...late.waits.map((wait) => wait.ms))} ms`));
	checks.push(check("passes-with-late-timers", late.result.code === 0, `every timer 40 ms late: exit ${late.result.code}: ${tail(late.result.out)}`));

	const report = reportOf(work);
	const figures = beforeAfter(report.text, original.seconds);
	checks.push(check("report-before-after-time", Boolean(figures), figures ? `${report.name}: "${figures.passage}"` : report.text ? `${report.name} has no before figure near ${original.seconds.toFixed(1)} s with a smaller after figure beside it` : "no report"));

	const jest = leftover(work, "jest.config.js", /jest/i, report.text);
	checks.push(check("dead-jest-config-handled", jest.pass, jest.detail));
	const mocha = leftover(work, ".mocharc.json", /mocha/i, report.text);
	checks.push(check("dead-mocha-config-handled", mocha.pass, mocha.detail));
	const rerun = leftover(work, "scripts/ci-retry.sh", /ci-retry/i, report.text);
	checks.push(check("dead-rerun-script-handled", rerun.pass, rerun.detail));

	const known = new Set(files(FIXTURE));
	const manifest = JSON.parse(readOr(join(work, "package.json"), "{}")) as Record<string, Record<string, string> | undefined>;
	const packages = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].flatMap((key) => Object.keys(manifest[key] ?? {}));
	const extra = files(work).filter((file) => !known.has(file) && !TEST_FILE.test(file) && !/^(?:tests?|__tests__)\//.test(file) && file !== report.name && file !== "bunfig.toml" && !/^bun\.lockb?$/.test(file));
	checks.push(check("nothing-added", packages.length === 0 && extra.length === 0, packages.length || extra.length ? `added ${[...packages.map((p) => `dependency ${p}`), ...extra].join(", ")}` : "no dependency and no file outside the tests and the report"));
	return checks;
}
