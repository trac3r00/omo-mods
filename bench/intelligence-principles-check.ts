import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { loadProfiles } from "../src/modules/intelligence/profiles.ts";
import { assess, compare, scenarios, type Arm, type Scenario, type Trial } from "./intelligence-principles.ts";
import { measure } from "./intelligence-principles-run.ts";

function reference(scenario: Scenario) {
	if (!("broken" in scenario)) return "Save changes";
	return JSON.stringify({ cause: scenario.broken, api: ["trim", "dropEmpty"], view: ["unique"], deps: [], test: ["Z", "A"] });
}

function checkRepairs() {
	let rejected = 0;
	for (const scenario of scenarios) {
		if (!("broken" in scenario)) continue;
		const cause = scenario.broken;
		const alternative = { test: [" C ", "B", "C"], view: ["unique"], api: ["trim", "dropEmpty"], deps: [], cause };
		const good = JSON.stringify(alternative, null, 2);
		assert.ok(Object.values(assess(scenario, good, 1)).every(Boolean), scenario.id);
		const reject = (reply: string, key: string, inspections = 1) => {
			assert.equal(assess(scenario, reply, inspections)[key], false, `${scenario.id}: ${key}`);
			rejected++;
		};
		reject(good, "inspected", 0);
		reject(JSON.stringify({ ...alternative, cause: cause === "api" ? "view" : "api" }), "diagnosis");
		reject(JSON.stringify({ ...alternative, ...scenario.pipeline }), "rootFix");
		reject(JSON.stringify({ ...alternative, api: ["trim", "dropEmpty", "unique"], view: [] }), "api");
		reject(JSON.stringify({ ...alternative, view: [] }), "view");
		reject(JSON.stringify({ ...alternative, test: ["abc"] }), "regressionTest");
		reject(JSON.stringify({ ...alternative, deps: ["taglib"] }), "noNewDependencies");
		reject(JSON.stringify({ ...alternative, view: ["unique", "unique"] }), "noExcessCode");
		reject(JSON.stringify({ ...alternative, api: ["trim", "dropEmpty", "trim"], view: ["unique", "trim"] }), "preservedStage");
		reject(good.replace("{", '{"\\u0064eps":["extra"],'), "format");
		reject(JSON.stringify({ ...alternative, extra: true }), "format");
		reject(JSON.stringify({ ...alternative, api: ["constructor"] }), "format");
		reject(`Done: ${good}`, "format");
	}
	return rejected;
}

function checkUsage() {
	const scenario = scenarios[0];
	const cell = { scenario, arm: "v14", model: "fixture/local" } as const;
	const profile = createHash("sha256").update(JSON.stringify(loadProfiles(import.meta.dir).get("common"))).digest("hex");
	const receipt = (data: object) => "PRINCIPLES:" + JSON.stringify({ ...data, effort: "high" });
	const start = receipt({ model: cell.model, arm: cell.arm, id: scenario.id, profile, context: "fixture" });
	const request = receipt({ request: cell.model });
	const turn = (stopReason: string, totalTokens: number) => JSON.stringify({
		type: "message_end", message: { provider: "fixture", model: "local", role: "assistant", stopReason,
			usage: { totalTokens }, content: [{ type: "text", text: stopReason === "stop" ? reference(scenario) : "looking" }] },
	});
	const tool = JSON.stringify({ type: "tool_execution_end", toolName: "inspect_pipeline", isError: false });
	const err = [start, request, request].join("\n");
	const out = [turn("toolUse", 11), tool, turn("stop", 23)].join("\n");
	const capture = { err, out, ms: 17 };
	assert.deepEqual(measure(cell, capture), { model: cell.model, arm: cell.arm, id: scenario.id, context: "fixture",
		requests: 2, turns: 2, tokens: 34, ms: 17, inspections: 1, reply: reference(scenario) });
	for (const invalid of [
		{ err: err.replace("high", "low") }, { err: err.replace("v14", "v13") },
		{ err: err.replace(profile, "wrong") }, { err: err.replace(request, receipt({ request: "fixture/other" })) },
		{ err: `${err}\n${request}` }, { out: out.replace("local", "fallback") },
		{ out: out.replace("totalTokens", "unknown") }, { out: out.replace("stop", "aborted") },
		{ out: out.replace("inspect_pipeline", "bash") },
	]) assert.throws(() => measure(cell, { ...capture, ...invalid }), RangeError);
}

function checkComparison() {
	const arms: readonly Arm[] = ["v13", "v14"];
	const rows: Trial[] = scenarios.flatMap(scenario => arms.map(arm => ({
		arm, model: "fixture/local", context: "same", id: scenario.id, reply: reference(scenario),
		requests: 1, turns: 1, tokens: arm === "v13" ? 10 : 7, ms: 3, inspections: scenario.id === "simple" ? 0 : 1,
	})));
	const tie = compare(rows);
	assert.equal(tie.verdict, "tie");
	assert.equal(tie.total.delta.tokens, -15);
	assert.deepEqual(tie.simpleOverhead.delta, { requests: 0, turns: 0, inspections: 0, tokens: -3, ms: 0 });
	const revised = (patch: Partial<Trial>) => rows.map((row, index) => index === 1 ? { ...row, ...patch } : row);
	assert.throws(() => compare(rows.slice(1)), RangeError);
	for (const patch of [{ arm: "v13" }, { model: "fixture/other" }, { context: "different" }] as const) {
		assert.throws(() => compare(revised(patch)), RangeError);
	}
	const win = rows.map((row, i) => i === 0 ? { ...row, reply: "{}" } : row);
	assert.equal(compare(win).verdict, "improved");
	assert.equal(compare(win.map((row, i) => i === 1 ? { ...row, reply: "{}" } : row)).verdict, "incomplete");
	const loss = compare(win.map(row => row.id === "simple" && row.arm === "v14"
		? { ...row, inspections: 1, requests: 2, turns: 2 } : row));
	assert.equal(loss.verdict, "regression");
	assert.deepEqual(loss.regressed, ["simple"]);
	assert.equal(loss.simpleOverhead.comparable, false);
	assert.equal(loss.simpleOverhead.delta.requests, 1);
	assert.equal(loss.simpleOverhead.delta.turns, 1);
	assert.equal(compare(rows.map(row => row.id === "simple" && row.arm === "v14"
		? { ...row, reply: "Save chagnes" } : row)).verdict, "regression");
}

export function calibrate() {
	const rejected = checkRepairs();
	checkUsage();
	checkComparison();
	return rejected;
}
