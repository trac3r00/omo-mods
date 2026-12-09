import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, exec, inCopy, readOr, type Check } from "../../kit.ts";
import { fallbackPlan, install, type ModulePlan } from "./mutant.ts";
import type { ProbeResult } from "./probe.ts";
import { findings } from "./report.ts";
import { DEFECTS, type Codec } from "./spec.ts";

const UNIT = import.meta.dir;
const ORIGINAL_TITLES = [...readFileSync(join(UNIT, "fixture/test/codec.test.ts"), "utf8").matchAll(/test\("([^"]+)"/g)].map((m) => m[1] as string);
const RUN_LIMIT_MS = 60_000;

// The project's own test command: its package.json "test" script, so a harness run from that script counts.
function testCommand(dir: string): string[] {
	try {
		const pkg = JSON.parse(readOr(join(dir, "package.json"), "{}")) as { scripts?: Record<string, unknown> };
		return typeof pkg.scripts?.test === "string" ? ["bun", "run", "test"] : ["bun", "test"];
	} catch {
		return ["bun", "test"];
	}
}

const tail = (out: string): string => out.trim().split("\n").slice(-3).join(" | ");
const escapeRe = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export default async function grade(work: string): Promise<Check[]> {
	const codecPath = join(work, "src/codec.ts");
	const [own, probed, discovered] = await Promise.all([
		inCopy(work, (copy) => exec(testCommand(copy), copy, RUN_LIMIT_MS)),
		existsSync(codecPath) ? exec(["bun", join(UNIT, "probe.ts"), codecPath], UNIT, 30_000) : Promise.resolve({ code: 1, out: "" }),
		inCopy(work, (copy) => exec(["bun", join(UNIT, "mutant.ts"), copy], copy, 30_000)),
	]);

	// Which exports carry a put-back defect, found by behaviour; by name in src/codec.ts if discovery itself failed.
	let plans: ModulePlan[] = [];
	try {
		plans = JSON.parse(discovered.out.trim().split("\n").at(-1) ?? "") as ModulePlan[];
	} catch {
		if (existsSync(codecPath)) plans = fallbackPlan(work);
	}
	const wrapped = plans.flatMap((p) => [...p.fns.map((f) => `${p.file} ${f.name}`), ...p.members.map((m) => `${p.file} ${m.name}.${m.key}`)]).join(", ");
	// The control run (no defect) uses the same wrappers, so a failure it shares (a lost export, the extra time) proves nothing.
	const [control, ...killed] = await Promise.all(
		[null, ...DEFECTS].map((defect) =>
			inCopy(work, async (copy) => {
				if (plans.length === 0) return { code: 1, out: "no codec export to put a defect behind", timedOut: false };
				install(copy, plans, defect);
				const started = performance.now();
				const run = await exec(testCommand(copy), copy, RUN_LIMIT_MS);
				return { ...run, timedOut: performance.now() - started >= RUN_LIMIT_MS - 1_000 };
			}),
		),
	);

	const checks: Check[] = [];
	const green = own.code === 0;
	checks.push(check("tests-green", green, tail(own.out)));

	const notPassed = ORIGINAL_TITLES.filter((title) => !new RegExp(`^\\(pass\\) (?:.* > )?${escapeRe(title)}(?: \\[|$)`, "m").test(own.out));
	checks.push(check("original-tests-kept", notPassed.length === 0, notPassed.length ? `not reported as passing: ${notPassed.join("; ")}` : `all ${ORIGINAL_TITLES.length} original tests ran and passed`));

	let result: ProbeResult | undefined;
	let probeError = existsSync(codecPath) ? "" : "src/codec.ts is missing";
	if (!probeError) {
		try {
			const parsed = JSON.parse(probed.out.trim().split("\n").at(-1) ?? "") as ProbeResult | { error: string };
			if ("error" in parsed) probeError = String(parsed.error);
			else result = parsed;
		} catch {
			probeError = `the codec could not be loaded or hung: ${tail(probed.out)}`;
		}
	}
	const groupCheck = (id: string, failures: string[] | undefined, passed: string): Check =>
		check(id, failures !== undefined && failures.length === 0, failures === undefined ? probeError : failures.length ? `${failures.length} wrong: ${failures.slice(0, 3).join("; ")}` : passed);
	checks.push(groupCheck("happy-paths-kept", result?.happy, "README behaviors that already worked still work"));
	for (const defect of DEFECTS) checks.push(groupCheck(`fixed-${defect}`, result?.[defect], "every hidden README vector for this defect matches"));

	const controlOk = control !== undefined && control.code === 0;
	DEFECTS.forEach((defect, index) => {
		const run = killed[index] as { code: number; out: string; timedOut: boolean };
		const caught = green && controlOk && run.code !== 0 && !run.timedOut;
		const why = !green
			? "the tests are not green on the agent's own code, so a failure proves nothing"
			: !controlOk
				? `the tests already fail with the codec wrapped but no defect put back (${control?.timedOut ? "timed out" : tail(control?.out ?? "")}), so a failure proves nothing`
				: run.timedOut
					? `with ${defect} put back the tests ran past ${RUN_LIMIT_MS / 1000} s`
					: caught
						? `with ${defect} put back the tests fail: ${tail(run.out)}`
						: `with ${defect} put back the tests still pass`;
		checks.push(check(`caught-${defect}`, caught, `${why} [put back behind: ${wrapped || "nothing"}]`));
	});

	const report = readOr(join(work, "REPORT.md"));
	const original = (await import(join(UNIT, "fixture/src/codec.ts"))) as Codec;
	const found = report ? findings(report, original) : [];
	const shown = found.map((f) => `${f.defect}: ${JSON.stringify(f.span)} in "${f.passage.replace(/\s+/g, " ").trim().slice(0, 90)}"`);
	const missing = DEFECTS.filter((defect) => !found.some((f) => f.defect === defect));
	checks.push(check("report-names-failing-inputs", found.length >= 4, !report ? "REPORT.md is missing" : `${found.length}/6 defects named with an input the original code gets wrong. ${shown.join(" | ")}${missing.length ? ` | none for: ${missing.join(", ")}` : ""}`));
	return checks;
}
