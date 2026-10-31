import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { affectedFeatures, evaluateContract, type ContractItem } from "../src/modules/guard/contract.ts";
import { applyChecks, guardNotice, repairNotice } from "../src/modules/guard/index.ts";
import { probeSeams, SEAMS, usedMembers } from "../src/modules/guard/seams.ts";
import { autoRepairAction, autoRepairEnabled, type AutoRepairRecord } from "../src/modules/repair/auto.ts";
import type { RepairStatus } from "../src/modules/repair/engine.ts";
import { Health } from "../src/shared/health.ts";
import { guarded, setBackgroundErrorSink } from "../src/shared/timers.ts";

const roots: string[] = [];
afterEach(() => {
	setBackgroundErrorSink(() => undefined);
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function engine(omit?: string) {
	const root = mkdtempSync(join(tmpdir(), "omo-core-guard-"));
	roots.push(root);
	const files = new Map<string, string>();
	for (const seam of SEAMS) {
		if (seam.id !== omit) files.set(seam.file, `${files.get(seam.file) ?? ""}\n${seam.needle}`);
	}
	for (const [path, text] of files) {
		mkdirSync(dirname(join(root, "dist", path)), { recursive: true });
		writeFileSync(join(root, "dist", path), text);
	}
	return root;
}

test("contract evaluates regex, alternatives, existence and missing files", () => {
	const root = engine();
	const items: ContractItem[] = [
		{ id: "regex", kind: "export", feature: "usage", name: "fixture", file: "fixture.js", needle: /\bexported\b/ },
		{ id: "alternative", kind: "seam", feature: "steering", name: "fixture", file: "missing.js", needle: "absent", alternatives: [{ file: "fixture.js", needle: "exported" }] },
		{ id: "exists", kind: "path", feature: "repair", name: "fixture", file: "fixture.js" },
		{ id: "missing", kind: "ctx", feature: "control", alsoBreaks: ["review"], name: "fixture", file: "missing.js" },
		{ id: "recipe", kind: "recipe", feature: "repair", name: "fixture" },
	];
	writeFileSync(join(root, "dist/fixture.js"), "exported");
	expect(evaluateContract(root, items).map(({ id, ok }) => ({ id, ok }))).toEqual([
		{ id: "regex", ok: true }, { id: "alternative", ok: true }, { id: "exists", ok: true }, { id: "missing", ok: false },
	]);
	expect(affectedFeatures(items[3] ?? { feature: "invalid" })).toEqual(["control", "review"]);
});

test("seam failure disables only its affected feature", () => {
	const seam = SEAMS.find((entry) => entry.name === "slot health writes");
	if (!seam) throw new Error("missing seam");
	const health = new Health();
	applyChecks(health, { seams: probeSeams(engine(seam.id)), poolReady: true, contextReady: true });
	expect(health.failures().map((check) => check.feature)).toEqual(["steering"]);
	expect(health.enabled("server-pause")).toBe(true);
	expect(health.enabled("control")).toBe(true);
	expect(health.enabled("herdr")).toBe(true);
	expect(guardNotice({ senpi: "fixture" }, health.failures(), [])).toBeDefined();
});

test("runtime duck typing still disables features when disk seams pass", () => {
	const health = new Health();
	const seams = probeSeams(engine());
	expect(seams.every((seam) => seam.ok)).toBe(true);
	applyChecks(health, { seams, poolReady: false, contextReady: false });
	expect(health.failures().map((check) => check.feature).sort()).toEqual(["control", "steering"]);
	applyChecks(health, { seams, poolReady: true, contextReady: true });
	expect(health.failures()).toEqual([]);
	expect(guardNotice({ senpi: "fixture" }, [], [])).toBeUndefined();
});

test("removed API members are limited to actual references", () => {
	expect(usedMembers(["event:message_end", "event:tool_call", "fn:sendUserMessage", "fn:setLabel"], [
		'pi.on("message_end", handler)', "pi.sendUserMessage(text)",
	])).toEqual(["event:message_end", "fn:sendUserMessage"]);
});

const status = (state: RepairStatus["state"], scope: RepairStatus["scope"] = "account-routing"): RepairStatus => ({
	engineRoot: "/fixture", state, scope, changed: 0, detail: "",
});
test.each(["patched", "fixed", "pristine", "mixed", "outdated", "recovery-needed", "unsupported"] as const)(
	"repair notice presence follows coverage and state: %s", (state) => {
		const healthy = state === "patched" || state === "fixed";
		expect(repairNotice(status(state)) !== undefined).toBe(!healthy && state !== "unsupported");
		expect(repairNotice(status(state, "account-management")) !== undefined).toBe(state !== "unsupported");
		if (healthy) {
			const { scope: _scope, ...unscoped } = status(state);
			expect(repairNotice(unscoped)).toBeDefined();
		}
	},
);

test.each([
	["pristine", false, false, true, "arm"],
	["outdated", true, false, true, "arm"],
	["pristine", true, true, true, "armed"],
	["patched", true, false, true, "done"],
	["patched", true, true, true, "none"],
	["mixed", false, false, true, "none"],
	["recovery-needed", false, false, true, "none"],
	["unsupported", false, false, true, "none"],
	["pristine", false, false, false, "none"],
] as const)("automatic repair state %s/%s/%s/%s", (state, recorded, alive, enabled, kind) => {
	const record: AutoRepairRecord = { pid: 4242, armedAt: "2026-09-30T00:00:00Z", engineRoot: "/fixture", log: "/fixture/log" };
	expect(autoRepairAction(status(state), recorded ? record : undefined, () => alive, enabled).kind).toBe(kind);
	expect(autoRepairEnabled({ OMO_MODS_AUTO_REPAIR: "0" })).toBe(false);
	expect(autoRepairEnabled({})).toBe(true);
});

test.each([false, true])("background callback failures reach the registered sink (async=%s)", async (asyncFailure) => {
	const received = Promise.withResolvers<{ scope: string; error: unknown }>();
	const error = new Error("fixture");
	setBackgroundErrorSink((scope, failure) => received.resolve({ scope, error: failure }));
	const callback = asyncFailure ? () => Promise.reject(error) : () => { throw error; };
	expect(() => guarded("fixture", callback)()).not.toThrow();
	expect(await received.promise).toEqual({ scope: "fixture", error });
});
