import { expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadPlan, MANIFEST } from "../src/modules/intelligence/formal.ts";
import { engineName } from "../src/modules/intelligence/formal-tools.ts";
import { verify } from "../src/modules/intelligence/unified-tla.ts";
import { useTempDir } from "./tmp.ts";
import { posixTest } from "./platform.ts";

const temp = useTempDir("formal-python-");
const model = "counter.tla.py";
const contract = { sources: ["counter.py"], property: "within_limit", actions: ["advance"] };
const outline = String.raw`---- MODULE Frame ----
VARIABLES count
vars == <<count>>
Init ==
  /\ count = 0
Next ==
  \/ advance
Spec == Init /\ [][Next]_vars
within_limit == TRUE
====
SPECIFICATION Spec
INVARIANTS
  within_limit
CHECK_DEADLOCK FALSE
Checking counter.tla.py: 1 state variables, 1 actions, 1 invariants and checks, 1 initial states.`;
const completed = "Model checking completed. No error has been found.";
const summary = "4 states generated, 3 distinct states found, 0 states left on queue.";
const footer = "The depth of the state graph search is 3. Finished in 0.00s.";
const pass = [outline, completed, summary, footer].join("\n");
const violation = pass.replace(completed, `Error: Invariant within_limit is violated.
Error: The behavior up to this point is:
State 1: <Initial predicate>
  count = 0

State 2: <advance()>
  count = 1

State 3: <advance()>
  count = 2
`);

function project(entry: unknown, file = model) {
	const root = temp();
	mkdirSync(join(root, "formal"));
	writeFileSync(join(root, MANIFEST), JSON.stringify({ [file]: entry }));
	writeFileSync(join(root, file), "");
	return root;
}

test("Python requires explicit action and invariant expectations, never an npm engine", () => {
	for (const entry of [contract.sources, { sources: contract.sources, actions: contract.actions },
		{ ...contract, property: "not.a.name" }, { ...contract, actions: [] },
		{ ...contract, actions: ["advance", "advance"] }, { ...contract, actions: ["within_limit"] }]) {
		expect(() => loadPlan(project(entry))).toThrow("expected invariant");
	}
	expect(() => loadPlan(project(contract, "counter.tla.ts"))).toThrow("Invalid");
	expect(() => engineName("tla-py")).toThrow();
});

interface Transcript {
	readonly tlc?: string;
	readonly direct?: string;
	readonly code?: number;
	readonly stderr?: string;
	readonly optIn?: string;
}

async function run({ tlc = pass, direct = pass, code = 0, stderr = "", optIn }: Transcript) {
	const root = project(contract);
	const binary = join(root, "trusted checker");
	writeFileSync(binary, `#!/bin/sh
test "$1" = --engine && test -n "$TLA2TOOLS_JAR" || exit 9
case "$2" in
  tlc)
    test "$3 $4 $5 $6" = "-workers 1 --frame --strict-throws" && test -f "$7" || exit 9
    printf '%s\\n' '${tlc}'
    printf '%s' '${stderr}' >&2
    exit ${code};;
  python)
    test "$3 $4" = "--frame --strict-throws" && test -f "$5" || exit 9
    printf '%s\\n' '${direct}';;
  *) exit 9;;
esac
`, { mode: 0o700 });
	const child = Bun.spawn([process.execPath, join(import.meta.dir, "../scripts/formal.ts"), "--changed", "counter.py"], {
		cwd: root, env: { ...process.env, OMO_TLA_PY_BIN: optIn ?? binary, OMO_TLA_BIN: binary, TLA2TOOLS_JAR: join(root, "local.jar") },
		stdout: "pipe", stderr: "pipe",
	});
	const [out, err, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	return { text: out + err, exit };
}

posixTest("only a complete TLC verdict confirmed by action coverage is bounded", async () => {
	const result = await run({ tlc: pass.replace("4 states generated", "1,005 states generated") });
	expect(result.exit).toBe(0);
	expect(result.text).toContain("tla-py counter.tla.py [bounded] contract=within_limit 1,005 states generated");
});

posixTest("exit 12 preserves the matching invariant trace for replay", async () => {
	const result = await run({ tlc: violation, code: 12 });
	expect(result.exit).toBe(1);
	expect(result.text).toContain("[violation]");
	expect(result.text).toContain("State 3: <advance()>\n  count = 2");
});

posixTest("async traces keep task identity across an await", async () => {
	const asyncFrame = outline.replace("advance\n", "advance  \\* async: every await is a step\n");
	const safe = pass.replace(outline, asyncFrame);
	expect((await run({ tlc: safe, direct: safe })).exit).toBe(0);
	const race = violation.replace(outline, asyncFrame)
		.replace("State 2: <advance()>", "State 2: <advance() [task 1]>")
		.replace("State 3: <advance()>", "State 3: <advance() resumes [task 1]>");
	expect((await run({ tlc: race, code: 12 })).text).toContain("[violation]");
	for (const tlc of [race.replace("resumes [task 1]", "resumes [task 2]"), race.replace(asyncFrame, outline)]) {
		expect((await run({ tlc, code: 12 })).text).toContain("[inconclusive]");
	}
});

posixTest("loss of project trust after TLC prevents re-importing the model for coverage", async () => {
	const root = project(contract);
	const binary = join(root, "probe");
	writeFileSync(binary, `#!/bin/sh
touch "$2"
printf '%s\\n' '${pass}'
`, { mode: 0o700 });
	const previous = process.env.OMO_TLA_PY_BIN;
	try {
		process.env.OMO_TLA_PY_BIN = binary;
		const result = await verify(loadPlan(root), { root, active: async () => !existsSync(join(root, "tlc")) });
		expect(result).toBeUndefined();
		expect(existsSync(join(root, "tlc"))).toBe(true);
		expect(existsSync(join(root, "python"))).toBe(false);
	} finally {
		if (previous === undefined) delete process.env.OMO_TLA_PY_BIN;
		else process.env.OMO_TLA_PY_BIN = previous;
	}
});

const failures: Record<string, Transcript> = {
	"disabled despite TLA-ts override": { optIn: "" },
	"relative checker": { optIn: "./trusted checker" },
	"missing checker": { optIn: "/nonexistent/omo-tla-py" },
	"missing action": { tlc: pass.replace("  \\/ advance\n", "") },
	"zero actions": { tlc: pass.replace("1 actions", "0 actions") },
	"unexpected action": { tlc: pass.replace("advance", "other") },
	"skipped action": { tlc: `tla-py calls no reset: missing domain\n${pass}` },
	"untracked state": { tlc: `tla-py tracks no count as state: opaque\n${pass}` },
	"silent action only visible on direct search": { direct: `${pass}\nThese actions never changed state, so their bodies past the guard went unchecked: advance` },
	"Python fallback": { tlc: pass.replace(completed, `checking it by running the Python directly.\n${completed}`) },
	"wrong invariant": { tlc: pass.replaceAll("within_limit", "other") },
	"missing config invariant": { tlc: pass.replace("  within_limit\n", "") },
	"unfinished queue": { tlc: pass.replace("0 states left", "1 states left") },
	"no distinct states": { tlc: pass.replace("3 distinct", "0 distinct") },
	"truncated footer": { tlc: pass.replace(footer, "") },
	"contradictory exit": { code: 2 },
	"duplicate success": { tlc: `${pass}\n${pass}` },
	"conflicting stderr": { stderr: "Error: invariant failed" },
	"missing direct evidence": { direct: "" },
	"coverage disagreement": { direct: pass.replace("3 distinct", "4 distinct") },
	"false violation exit": { tlc: violation },
	"partial trace": { tlc: violation.replace("  count = 2", ""), code: 12 },
	"wrong counterexample": { tlc: violation.replace("Invariant within_limit", "Invariant other"), code: 12 },
};
for (const [name, transcript] of Object.entries(failures)) {
	test(`tla-py is inconclusive: ${name}`, async () => {
		const result = await run(transcript);
		expect(result.exit).toBe(1);
		expect(result.text).toContain("tla-py counter.tla.py [inconclusive]");
	});
}
