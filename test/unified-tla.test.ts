import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadPlan, MANIFEST, selectedModels } from "../src/modules/intelligence/formal.ts";
import { verify } from "../src/modules/intelligence/unified-tla.ts";
import { useTempDir } from "./tmp.ts";
import { posixTest } from "./platform.ts";

const temp = useTempDir("unified-tla-");
posixTest("trace conformance never impersonates a bounded proof or accepts contradictory exits", async () => {
	const { root, plan } = fixture({ "events.agent.json": ["job.ts"] });
	writeFileSync(join(root, "events.agent.json"), "[]");
	const binary = join(root, "probe");
	function probe(exit: number, status: string, at: number) {
		writeFileSync(binary, `#!/bin/sh
test "$1" = check || exit 8
echo '${JSON.stringify({ status, rule: "Owner", detail: "sample", at })}'
exit ${exit}
`, { mode: 0o700 });
		return verify(plan, { root, binary });
	}
	expect((await probe(0, "conformant", 3))?.status).toBe("conformant");
	expect((await probe(0, "conformant", 0))?.status).toBe("inconclusive");
	expect((await probe(0, "violation", 3))?.status).toBe("inconclusive");
	expect((await probe(1, "violation", 3))?.status).toBe("violation");
	expect((await probe(2, "inconclusive", 3))?.status).toBe("inconclusive");
});
const joint = { sources: ["screen.tsx"], property: "Latest", combines: ["queue.tla.ts", "View.tla"] };
const manifest = {
	"Joint.tla": joint,
	"queue.tla.ts": ["network.ts"],
	"View.tla": ["view.tsx"],
};

function fixture(data: unknown = manifest) {
	const root = temp();
	mkdirSync(join(root, "formal"));
	writeFileSync(join(root, MANIFEST), JSON.stringify(data));
	return { root, plan: loadPlan(root) };
}

test("propagate component changes to the authored joint model without double checking", async () => {
	const { root, plan } = fixture();
	expect(selectedModels(plan.models, ["View.cfg"])).toEqual(["View.tla", "Joint.tla"]);
	expect(selectedModels(plan.models, ["screen.tsx"])).toEqual(["Joint.tla"]);
	const calls: string[] = [];
	const report = await verify(plan, {
		root, changed: ["network.ts", "view.tsx", "View.cfg", "queue.tla.ts"],
		check: async model => {
			calls.push(model);
			if (model === "queue.tla.ts") throw new Error("missing checker");
			return { status: model === "Joint.tla" ? "violation" : "bounded", detail: model };
		},
	});
	expect(calls).toEqual(["queue.tla.ts", "View.tla", "Joint.tla"]);
	expect(report?.text).toContain("unified-TLA [violation] 1 bounded, 1 violation, 1 inconclusive");
	expect(report?.text).toContain("contract=Latest combines=queue.tla.ts,View.tla");
	expect((await verify(plan, { root, changed: ["unrelated"] }))?.status).toBe("skipped");
});

test("unknown engines, executable fields, nonlocal tests and unsafe compositions fail closed", () => {
	expect(() => fixture({ "x.xyz": ["a"] })).toThrow();
	for (const extra of [
		{ command: "anything" }, { replay: "../x.test.ts" }, { replay: "x.sh" },
		{ combines: ["queue.tla.ts", "missing.tla"] }, { combines: ["Joint.tla", "View.tla"] },
		{ combines: ["View.tla", "View.tla"] },
	]) {
		expect(() => fixture({ ...manifest, "Joint.tla": { ...joint, ...extra } })).toThrow();
	}
});

test("stale input or lost trust suppresses partial success and stops later engines", async () => {
	const { root, plan } = fixture();
	let calls = 0;
	const check = async () => {
		calls++;
		return { status: "bounded" as const, detail: "ok" };
	};
	expect(await verify(plan, { root, check, active: async () => !calls })).toBeUndefined();
	expect(calls).toBe(1);
	calls = 0;
	await expect(verify(plan, { root, check, stale: () => calls > 0 })).rejects.toThrow("inputs changed");
	expect(calls).toBe(1);
});

posixTest("CLI passes a violation to one opt-in replay and a green replay never erases it", async () => {
	const replay = "order.test.ts";
	const { root } = fixture({
		"a.tla.ts": { sources: ["src.ts"], replay },
		"b.tla.ts": { sources: ["src.ts"], replay },
	});
	const put = (file: string, text: string) => writeFileSync(join(root, file), text, { mode: 0o700 });
	put("a.tla.ts", "");
	put("b.tla.ts", "");
	put("checker", `#!/bin/sh
echo 'Error: Invariant Latest is violated.'
echo 'State 1: initial'
exit 12
`);
	put(replay, `import {test, expect} from "bun:test";
test("traces", () => {
	const rows = JSON.parse(process.env.UNIFIED_TLA_TRACES);
	expect(rows.map(row => row.model)).toEqual(["a.tla.ts", "b.tla.ts"]);
	expect(rows[0].detail).toContain("State 1:");
	console.log("received-both");
});`);
	const run = async (...flags: string[]) => {
		const child = Bun.spawn([process.execPath, join(import.meta.dir, "../scripts/formal.ts"), ...flags], {
			cwd: root, env: { ...process.env, OMO_TLA_BIN: join(root, "checker") }, stderr: "pipe", stdout: "pipe",
		});
		const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		return { text: out + err, code };
	};
	expect((await run()).text).not.toContain("received-both");
	const fault = await run("--replay");
	expect(fault.code).toBe(1);
	expect(fault.text.match(/received-both/g)).toHaveLength(1);
	expect(fault.text).toContain("[exit 0] 2 counterexamples");
	put("checker", "#!/bin/sh\necho 'Model checking completed. No error has been found.'\necho '2 states generated, 2 distinct states found, 0 states left on queue.'\n");
	const failed = await run("--replay");
	expect(failed.code).toBe(1);
	expect(failed.text).toContain("[failed] replay failed for order.test.ts");
	put(replay, `import {test, expect} from "bun:test"; test("fixed", () => expect(JSON.parse(process.env.UNIFIED_TLA_TRACES)).toEqual([]));`);
	expect((await run("--replay")).code).toBe(0);
});
