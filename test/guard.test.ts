import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applyChecks, guardNotice, repairNotice } from "../src/modules/guard/index.ts";
import type { RepairStatus } from "../src/modules/repair/engine.ts";
import { apiMembers, engineVersions, findEngineDir, probeSeams, SEAMS, usedMembers } from "../src/modules/guard/seams.ts";
import { Health } from "../src/shared/health.ts";
import { guarded, setBackgroundErrorSink } from "../src/shared/timers.ts";

const TYPES = `export interface ExtensionAPI {
    on(event: "session_start", handler: unknown): void;
    on(event: "message_end", handler: unknown): void;
    registerTool<T>(tool: T): void;
    sendUserMessage(content: string): void;
}`;

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fakeEngine(options: { omit?: string[]; types?: string } = {}): string {
	const root = mkdtempSync(join(tmpdir(), "omo-guard-"));
	roots.push(root);
	const omo = join(root, "node_modules", "omo-ai");
	const engine = join(omo, "node_modules", "@code-yeongyu", "senpi");
	mkdirSync(join(engine, "dist", "bundle"), { recursive: true });
	writeFileSync(join(omo, "package.json"), JSON.stringify({ name: "omo-ai", version: "5.0.0-0.beta.99" }));
	writeFileSync(join(engine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2026.9.30" }));
	writeFileSync(join(engine, "dist", "bundle", "cli.js"), "");
	const files = new Map<string, string>();
	for (const seam of SEAMS) {
		if (options.omit?.includes(seam.name)) continue;
		files.set(seam.file, `${files.get(seam.file) ?? ""}\n${seam.needle}`);
	}
	files.set("core/extensions/types.d.ts", `${files.get("core/extensions/types.d.ts") ?? ""}\n${options.types ?? TYPES}`);
	for (const [file, text] of files) {
		mkdirSync(dirname(join(engine, "dist", file)), { recursive: true });
		writeFileSync(join(engine, "dist", file), text);
	}
	return engine;
}

describe("seam probes", () => {
	test("every seam is present in a matching engine build", () => {
		expect(probeSeams(fakeEngine()).every((seam) => seam.ok)).toBe(true);
	});

	test("rotation slot listing survives the upstream module extraction", () => {
		const engine = fakeEngine({ omit: ["rotation slot listing"] });
		const path = join(engine, "dist", "core", "credential-pool", "rotation-slots.js");
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, "export async function listRotationSlots() {}");
		expect(probeSeams(engine).find((seam) => seam.name === "rotation slot listing")?.ok).toBe(true);
	});

	test("a removed engine internal is reported against its feature only", () => {
		const results = probeSeams(fakeEngine({ omit: ["engine skips retry for no-turn-retry errors"] }));
		expect(results.filter((seam) => !seam.ok).map((seam) => seam.feature)).toEqual(["server-pause"]);
	});

	test("finds the engine root from its running CLI entry and reads both versions", () => {
		const engine = fakeEngine();
		expect(findEngineDir(join(engine, "dist", "bundle", "cli.js"))).toBe(engine);
		expect(findEngineDir(join(tmpdir(), "elsewhere", "cli.js"))).toBeUndefined();
		expect(engineVersions(engine)).toEqual({ senpi: "2026.9.30", omo: "5.0.0-0.beta.99" });
	});

	test("reads the OmO version when npm hoists the engine next to omo-ai", () => {
		const root = mkdtempSync(join(tmpdir(), "omo-guard-hoisted-"));
		roots.push(root);
		const engine = join(root, "node_modules", "@code-yeongyu", "senpi");
		mkdirSync(engine, { recursive: true });
		mkdirSync(join(root, "node_modules", "omo-ai"), { recursive: true });
		writeFileSync(join(engine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "2026.9.30" }));
		writeFileSync(join(root, "node_modules", "omo-ai", "package.json"), JSON.stringify({ name: "omo-ai", version: "5.0.0-0.beta.99" }));
		expect(engineVersions(engine)).toEqual({ senpi: "2026.9.30", omo: "5.0.0-0.beta.99" });
	});

	test("API diff flags only removed members this package references", () => {
		const members = apiMembers(fakeEngine());
		expect(members).toEqual(["event:message_end", "event:session_start", "fn:on", "fn:registerTool", "fn:sendUserMessage"]);
		const sources = ['pi.on("message_end", handler)', "pi.sendUserMessage(text)"];
		expect(usedMembers(["event:message_end", "event:tool_call", "fn:sendUserMessage", "fn:setLabel"], sources)).toEqual(["event:message_end", "fn:sendUserMessage"]);
	});
});

describe("update guard", () => {
	test("scoped or unknown coverage keeps a notice even when maintenance is patched", () => {
		for (const state of ["patched", "fixed"] as const) {
			const status = { engineRoot: "/fixture", state, changed: 0, detail: "" };
			expect(repairNotice({ ...status, scope: "account-management" })).toBeDefined();
			expect(repairNotice(status)).toBeDefined();
			expect(repairNotice({ ...status, scope: "account-routing" })).toBeUndefined();
		}
	});
	const allGood = { poolReady: true, contextReady: true };

	test("switches off only the feature whose seam broke; unchecked features stay on", () => {
		const health = new Health();
		applyChecks(health, { ...allGood, seams: probeSeams(fakeEngine({ omit: ["slot health writes"] })) });
		expect(health.enabled("steering")).toBe(false);
		expect(health.enabled("server-pause")).toBe(true);
		expect(health.enabled("control")).toBe(true);
		expect(health.enabled("herdr")).toBe(true);
		expect(health.failures().map((check) => check.feature)).toEqual(["steering"]);
	});

	test("live duck-typing failures switch features off even when files look right", () => {
		const health = new Health();
		applyChecks(health, { seams: probeSeams(fakeEngine()), poolReady: false, contextReady: false });
		expect(health.failures().map((check) => check.feature).sort()).toEqual(["control", "steering"]);
	});

	test("notice only when something is off, and it flags untested engine builds", () => {
		const health = new Health();
		applyChecks(health, { ...allGood, seams: probeSeams(fakeEngine()) });
		expect(guardNotice({ senpi: "2026.9.30" }, health.failures(), [])).toBeUndefined();
		applyChecks(health, { ...allGood, poolReady: false, seams: [] });
		expect(guardNotice({ senpi: "2026.9.30" }, health.failures(), [])).toContain("not yet tested");
		expect(guardNotice({ senpi: "2026.9.30" }, health.failures(), ["2026.9.30"])).not.toContain("not yet tested");
	});

	test("warns about repairs whenever the repaired account code is not the code running", () => {
		const status = (state: RepairStatus["state"]): RepairStatus => ({ engineRoot: "/engine", state, scope: "account-routing", changed: 0, detail: "detail" });
		expect(repairNotice(status("patched"))).toBeUndefined();
		expect(repairNotice(status("fixed"))).toBeUndefined();
		for (const state of ["pristine", "mixed", "outdated", "recovery-needed"] as const) {
			expect(repairNotice(status(state))).toBeString();
		}
		const { scope: _scope, ...unscoped } = status("unsupported");
		expect(repairNotice(unscoped)).toBeUndefined();
		expect(repairNotice(status("unsupported"))).toBeUndefined();
		expect(repairNotice({ ...status("unsupported"), scope: "account-management" })).toBeUndefined();
	});
});

describe("guarded background callbacks", () => {
	afterEach(() => setBackgroundErrorSink(() => undefined));

	test("a synchronous throw is reported instead of escaping", () => {
		const seen: string[] = [];
		setBackgroundErrorSink((scope, error) => seen.push(`${scope}: ${(error as Error).message}`));
		expect(() => guarded("tick", () => {
			throw new Error("boom");
		})()).not.toThrow();
		expect(seen).toEqual(["tick: boom"]);
	});

	test("a rejected promise is reported to the sink", async () => {
		const reported = new Promise<string>((resolve) => setBackgroundErrorSink((scope) => resolve(scope)));
		guarded("poll", async () => {
			throw new Error("network down");
		})();
		expect(await reported).toBe("poll");
	});
});
