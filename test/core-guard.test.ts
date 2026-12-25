import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { affectedFeatures, CONTRACT, evaluateContract, type ContractItem } from "../src/modules/guard/contract.ts";
import { applyChecks, autoRepairNotice, guardNotice, repairNotice } from "../src/modules/guard/index.ts";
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
/** Engine text a pattern seam matches; a string needle is its own sample. */
const PATTERN_SAMPLES: Readonly<Record<string, string>> = {
	"seam:input-source": 'export type InputSource = "interactive" | "rpc" | "extension";',
	"seam:session-branch": "    getBranch(fromId?: string, options?: ReadOptions): Promise<SessionEntry[]>;",
};
function sample(seam: { id: string; needle?: string | RegExp }): string {
	if (typeof seam.needle !== "object") return String(seam.needle);
	const text = PATTERN_SAMPLES[seam.id];
	if (text === undefined) throw new Error(`add a PATTERN_SAMPLES entry for ${seam.id}`);
	return text;
}

function engine(omit?: string) {
	const root = mkdtempSync(join(tmpdir(), "omo-core-guard-"));
	roots.push(root);
	const files = new Map<string, string>();
	for (const seam of SEAMS) {
		if (seam.id !== omit) files.set(seam.file, `${files.get(seam.file) ?? ""}\n${sample(seam)}`);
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

test("bundled engines are checked in the session worker with definition-level needles", () => {
	const root = mkdtempSync(join(tmpdir(), "omo-core-guard-"));
	roots.push(root);
	const workerFile = "bundle/chunks/session-worker.js";
	const worker = join(root, "dist", workerFile);
	mkdirSync(dirname(worker), { recursive: true });
	const bundled = CONTRACT.filter((item) => item.alternatives?.some((location) => location.file === workerFile));
	expect(bundled.map((item) => item.id).sort()).toEqual([
		"event:herdr:blocked", "event:terminal_monitor_state", "event:wake_source_state", "registry:getAuth", "registry:prepareRequest",
		"seam:auth-modify", "seam:auth-read", "seam:credential-pool-loader", "seam:fallback-chains", "seam:message-end-replace",
		"seam:no-turn-retry", "seam:rotation-slot-listing", "seam:slot-health-writes",
	]);
	const needles = bundled.flatMap((item) => (item.alternatives ?? []).filter((location) => location.file === workerFile).map((location) => String(location.needle)));
	writeFileSync(worker, needles.join("\n"));
	expect(evaluateContract(root, bundled).filter((result) => !result.ok).map((result) => result.id)).toEqual([]);
	// Bare calls elsewhere in the bundle (SDK clients have their own prepareRequest) must not stand in for the runtime's definitions.
	writeFileSync(worker, "client.getAuth(model); await this.prepareRequest(req, {url}); runner.emitMessageEnd(event); repo.mutateSlotState(a)");
	expect(evaluateContract(root, bundled).filter((result) => result.ok).map((result) => result.id)).toEqual([]);
});

test("worker probes preserve UTF-8 and regular expressions alongside ASCII definitions", () => {
	const root = engine();
	const file = "bundle/chunks/session-worker.js";
	mkdirSync(dirname(join(root, "dist", file)), { recursive: true });
	writeFileSync(join(root, "dist", file), "한글 🌲 async getAuth(");
	const items = ["async getAuth(", "한글", /🌲\s+async/u, "없는", "í•œ"].map((needle): ContractItem => ({
		id: String(needle), name: "worker", kind: "seam", feature: "steering", file, needle,
	}));
	expect(evaluateContract(root, items).map((item) => item.ok)).toEqual([true, true, true, false, false]);
});

test("input source accepts both supported engines but not an unknown channel", () => {
	const root = engine("seam:input-source");
	const file = join(root, "dist/core/extensions/types.d.ts");
	const item = CONTRACT.filter((entry) => entry.id === "seam:input-source");
	const ok = (suffix: string) => {
		writeFileSync(file, `export type InputSource = "interactive" | "rpc" | "extension"${suffix};`);
		return evaluateContract(root, item)[0]?.ok;
	};
	expect(ok("")).toBe(true);
	expect(ok(' | "session_control"')).toBe(true);
	expect(ok(' | "new_channel"')).toBe(false);
	expect(ok(' | "session_control" | "unknown"')).toBe(false);
});

test("session branch reads pass for the shapes the modules await, and fail when the return shape changes", () => {
	const root = mkdtempSync(join(tmpdir(), "omo-core-guard-"));
	roots.push(root);
	const file = join(root, "dist", "core", "session-manager.d.ts");
	mkdirSync(dirname(file), { recursive: true });
	const item = CONTRACT.filter((entry) => entry.id === "seam:session-branch");
	const ok = (declaration: string): boolean => {
		writeFileSync(file, `export declare class SessionManager {\n    ${declaration}\n}\n`);
		return evaluateContract(root, item)[0]?.ok ?? false;
	};
	expect(ok("getBranch(fromId?: string): SessionEntry[];")).toBe(true);
	expect(ok("getBranch(fromId?: string, options?: ReadOptions): Promise<SessionEntry[]>;")).toBe(true);
	expect(ok("getBranch(fromId?: string): AsyncIterable<SessionEntry>;")).toBe(false);
	expect(ok('type ReadonlySessionManager = Pick<SessionManager, "getBranch">;')).toBe(false);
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

test("a missing event that redaction needs is named at startup", () => {
	const item = CONTRACT.find((check) => check.id === "event:message_end");
	if (!item) throw new Error("missing contract item");
	const health = new Health();
	applyChecks(health, { seams: [{ ...item, ok: false, detail: "gone" }], poolReady: true, contextReady: true });
	expect(health.enabled("redaction")).toBe(false);
	expect(guardNotice({ senpi: "fixture" }, health.failures(), [])).toContain("redaction");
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

test.each(["patched", "fixed", "pristine", "outdated", "mixed", "recovery-needed"] as const)(
	"where OmO orders accounts itself, an account-management recipe warns only when it is broken: %s", (state) => {
		const broken = state === "mixed" || state === "recovery-needed";
		const notice = repairNotice(status(state, "account-management"), true);
		expect(notice !== undefined).toBe(broken);
		if (notice) expect(notice).not.toContain("not covered");
		for (const action of [{ kind: "arm" }, { kind: "armed", record: {} }] as never[]) expect(autoRepairNotice(status(state, "account-management"), action, true)).toBeUndefined();
		expect(autoRepairNotice(status(state, "account-management"), { kind: "done", record: {} } as never, true)).not.toContain("unavailable");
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
