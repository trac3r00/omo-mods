import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../src/hub/hub.ts";
import { CONTRACT, evaluateContract } from "../src/modules/guard/contract.ts";
import guardModule from "../src/modules/guard/index.ts";
import { health } from "../src/shared/health.ts";
import { setBackgroundErrorSink } from "../src/shared/timers.ts";

const SRC = join(import.meta.dir, "..", "src");
const SUBSCRIPTION = /\b(?:pi\.events|pi|events)\.on\(\s*"([^"]+)"/g;

function sourceFiles(dir: string): string[] {
	return readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name.endsWith(".ts") && !entry.parentPath.includes(join("repair", "recipes")))
		.map((entry) => join(entry.parentPath, entry.name));
}

describe("engine contract", () => {
	test("every pi.on / pi.events.on subscription in src is listed as an event item", () => {
		const listed = new Set(CONTRACT.filter((item) => item.kind === "event").map((item) => item.id));
		const used = new Set<string>();
		for (const file of sourceFiles(SRC)) for (const match of readFileSync(file, "utf8").matchAll(SUBSCRIPTION)) used.add(`event:${match[1]}`);
		expect(used.size).toBeGreaterThan(20);
		expect([...used].filter((id) => !listed.has(id)).sort()).toEqual([]);
	});

	test("item ids are unique and only the recipe item has no location", () => {
		const ids = CONTRACT.map((item) => item.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect(CONTRACT.filter((item) => item.file === undefined).map((item) => item.kind)).toEqual(["recipe"]);
	});

	test("an engine directory with nothing in it fails every file-checked item", () => {
		const empty = mkdtempSync(join(tmpdir(), "omo-contract-empty-"));
		try {
			const results = evaluateContract(empty);
			expect(results.length).toBe(CONTRACT.length - 1);
			expect(results.every((result) => !result.ok)).toBe(true);
		} finally {
			rmSync(empty, { recursive: true, force: true });
		}
	});
});

describe("guard session_start", () => {
	const dirs: string[] = [];
	const savedAuto = process.env.OMO_MODS_AUTO_REPAIR;
	beforeEach(() => {
		health.reset();
		process.env.OMO_MODS_AUTO_REPAIR = "0";
	});
	afterEach(() => {
		health.reset();
		setBackgroundErrorSink(() => undefined);
		if (savedAuto === undefined) delete process.env.OMO_MODS_AUTO_REPAIR;
		else process.env.OMO_MODS_AUTO_REPAIR = savedAuto;
		for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	});

	async function startSession(deps: Parameters<typeof guardModule>[2]): Promise<void> {
		const agentDir = mkdtempSync(join(tmpdir(), "omo-guard-session-"));
		dirs.push(agentDir);
		const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
		const pi = { on: (event: string, handler: (event: unknown, ctx: unknown) => Promise<void>) => handlers.set(event, handler) } as unknown as ExtensionAPI;
		guardModule(pi, {} as Hub, deps);
		const ctx = { agentDir, hasUI: false, modelRegistry: {}, abort: () => undefined, isIdle: () => true };
		await handlers.get("session_start")?.({}, ctx);
	}

	test("a missing engine is reported instead of silently passing", async () => {
		await startSession({ findEngine: () => undefined });
		expect(health.recentErrors().map((error) => error.message)).toContain("engine not found: dependency checks skipped");
	});

	test("a probe that throws is recorded and never escapes session_start", async () => {
		const engine = mkdtempSync(join(tmpdir(), "omo-guard-engine-"));
		dirs.push(engine);
		mkdirSync(join(engine, "dist"), { recursive: true });
		writeFileSync(join(engine, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: "0.0.0" }));
		await startSession({
			findEngine: () => engine,
			probe: () => {
				throw new Error("probe exploded");
			},
		});
		expect(health.recentErrors().map((error) => `${error.scope}: ${error.message}`)).toContain("engine contract: probe exploded");
	});
});
