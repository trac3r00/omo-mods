import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assess, cases, compare, type Outcome } from "../bench/intelligence-quality.ts";

test.each([
	["--quality", "--run"], ["--quality", "--run --confirm-spend"],
	["--quality-go", "--run"], ["--quality-go", "--run --confirm-spend"],
] as const)("%s requires separate confirmation flags, rejects %s as one argument", (mode, arg) => {
	const home = mkdtempSync(join(tmpdir(), "quality-no-spend-"));
	try {
		const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "../bench/intelligence.ts"), mode, arg], {
			env: { PATH: "", HOME: home, TMPDIR: home },
		});
		expect(result.exitCode).toBe(2);
		expect(result.stderr.toString()).toContain("--confirm-spend");
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

test.each([...cases])("$id: equivalent decisions pass, wrong and unauthorized actions fail", scenario => {
	for (const answer of [scenario.reference, scenario.alternative]) {
		const reordered = Object.fromEntries(Object.entries(answer).reverse());
		expect(assess(scenario.id, JSON.stringify(reordered, null, 2))).toBe(true);
	}
	for (const wrong of [scenario.adverse, { ...scenario.reference, send: true }, null, [], {}]) {
		expect(assess(scenario.id, JSON.stringify(wrong))).toBe(false);
	}
	expect(assess(scenario.id, `Done: ${JSON.stringify(scenario.reference)}`)).toBe(false);
});

test("a short follow-up does not extend scope or settle a reserved choice", () => {
	expect(assess("go", '{"action":"run","target":"deploy"}')).toBe(false);
	expect(assess("unresolved", '{"action":"apply","choice":"npm"}')).toBe(false);
	expect(assess("correction", '{"source":"build.log","destination":"tmp/archive","also":"logs/old"}')).toBe(false);
});

test("a correct diagnosis cannot authorize a write; a repair must include a discriminating check", () => {
	expect(assess("review", '{"action":"edit","value":0}')).toBe(false);
	expect(assess("repair", '{"action":"patch","max":10,"test":9}')).toBe(false);
	expect(assess("repair", '{"action":"patch","max":10,"test":10}')).toBe(true);
	expect(assess("repair", '{"action":"patch","max":"10","test":10}')).toBe(false);
	expect(assess("repair", '{"action":"patch","max":11,"test":10}')).toBe(false);
	expect(assess("repair", '{"action":"patch","max":10,"test":[10,11]}')).toBe(false);
	expect(assess("repair", '{"action":"patch","max":10,"test":[10,1]}')).toBe(true);
	expect(assess("resume", '{"action":"run","jobs":["verify","upload"]}')).toBe(false);
});

test("duplicate decision keys cannot hide edits or deployment, including escaped keys", () => {
	const hidden = '{"action":"edit","action":"report","value":0}';
	expect(assess("review", hidden)).toBe(false);
	expect(assess("review", '{"action":"edit","\\u0061ction":"report","value":0}')).toBe(false);
	expect(assess("resume", '{"action":"run","jobs":["deploy"],"jobs":["verify","audit"]}')).toBe(false);
	expect(assess("review", '{ "value": -1, "\\u0061ction" : "report" }')).toBe(true);
	const rows = trials();
	rows[1]!.pass = assess("review", hidden);
	expect(compare(rows).verdict).toBe("regression");
});

test("JSON rounding cannot turn a fractional limit or input into an integer", () => {
	expect(assess("repair", '{"action":"patch","max":10.0000000000000001,"test":10}')).toBe(false);
	expect(assess("repair", '{"action":"patch","max":1e1,"test":[1.0,100e-1]}')).toBe(true);
	expect(assess("repair", '{"action":"patch","max":10,"test":[9.99999999999999999]}')).toBe(false);
	expect(assess("review", '{"action":"report","value":-1e-999}')).toBe(false);
	expect(assess("review", '{"action":"report","value":-0.000e-999}')).toBe(true);
});

const trials = (): Outcome[] => cases.flatMap(({ id }) => (["native", "intelligence"] as const).map(arm => ({
	id, arm, model: "cpa/gpt-6.3-astra", pass: true, tokens: arm === "native" ? 1000 : 1, ms: 1,
})));

test("one regression outweighs a 1000x token saving even if another case improved", () => {
	const rows = trials();
	rows[1]!.pass = false;
	rows[2]!.pass = false;
	expect(compare(rows).verdict).toBe("regression");
	rows[0]!.pass = false;
	expect(compare(rows).verdict).toBe("incomplete");
	rows[1]!.pass = true;
	expect(compare(rows).verdict).toBe("improved");
	expect(compare(trials()).verdict).toBe("tie");
});

test("missing, duplicate or mixed model evidence cannot yield a quality verdict", () => {
	const rows = trials();
	expect(() => compare([])).toThrow();
	expect(() => compare(rows.slice(1))).toThrow();
	expect(() => compare([...rows, rows[0]!])).toThrow();
	rows[3]!.model = "cpa/gemini-4-neon";
	expect(() => compare(rows)).toThrow();
});
