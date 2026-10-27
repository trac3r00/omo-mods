import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CONTRACT } from "../src/modules/guard/contract.ts";
import { locateRepairEngine, omoPackageRoot, tuiPathBase } from "../src/modules/repair/engine.ts";
import type { RepairRecipe } from "../src/modules/repair/types.ts";
import { formatReport, runPreflight, treeVersions } from "../scripts/preflight.ts";

const PREFLIGHT = join(import.meta.dir, "..", "scripts", "preflight.ts");

function installedEngine(): string | undefined {
	try {
		return locateRepairEngine();
	} catch {
		return undefined;
	}
}

const real = installedEngine();
const realOmo = real ? omoPackageRoot(real) : undefined;
const realTui = real ? tuiPathBase(real) : undefined;
const usable = real !== undefined && realOmo !== undefined && realTui !== undefined;

const roots: string[] = [];
afterAll(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A tree holding only the files the contract reads, copied from the installed OmO. */
function fakeTree(): string {
	if (!real || !realOmo || !realTui) throw new Error("no installed OmO");
	const root = mkdtempSync(join(tmpdir(), "omo-preflight-test-"));
	roots.push(root);
	const modules = join(root, "node_modules");
	const engine = join(modules, "@code-yeongyu", "senpi");
	const omo = join(modules, "omo-ai");
	const tui = join(modules, "@earendil-works", "pi-tui");
	const copy = (from: string, to: string): void => {
		mkdirSync(dirname(to), { recursive: true });
		cpSync(from, to);
	};
	copy(join(real, "package.json"), join(engine, "package.json"));
	copy(join(realOmo, "package.json"), join(omo, "package.json"));
	copy(join(realTui, "node_modules/@earendil-works/pi-tui/package.json"), join(tui, "package.json"));
	for (const item of CONTRACT) {
		if (!item.file) continue;
		const locations = [{ base: item.base, file: item.file }, ...(item.alternatives ?? []).map((alt) => ({ base: alt.base ?? item.base, file: alt.file }))];
		for (const { base, file } of locations) {
			if (base === "omo") copy(join(realOmo, file), join(omo, file));
			else if (base === "tui") copy(join(realTui, "node_modules/@earendil-works/pi-tui", file), join(tui, file));
			else if (existsSync(join(real, "dist", file))) copy(join(real, "dist", file), join(engine, "dist", file));
		}
	}
	return engine;
}

function matching(engine: string): RepairRecipe {
	const versions = treeVersions(engine);
	return { scope: "account-routing", engineVersion: versions.senpi, aiVersion: versions.ai ?? "", ...(versions.omo ? { omoVersion: versions.omo } : {}), ...(versions.tui ? { tuiVersion: versions.tui } : {}), files: [] };
}

function cli(...args: string[]): { status: number | null; stdout: string } {
	const result = Bun.spawnSync([process.execPath, PREFLIGHT, ...args], { stdout: "pipe", stderr: "pipe" });
	return { status: result.exitCode, stdout: result.stdout.toString() };
}

describe.skipIf(!usable)("preflight against a copy of the installed engine", () => {
	test("every contract item passes, and a missing recipe is only a warning", () => {
		const engine = fakeTree();
		const report = runPreflight(engine, { recipes: [] });
		expect(report.rows.filter((row) => row.status === "FAIL")).toEqual([]);
		expect(report.rows.filter((row) => row.status === "WARN").map((row) => row.id)).toEqual(["recipe:repair"]);
		expect(report.rows.length).toBe(CONTRACT.length);
		expect(runPreflight(engine, { recipes: [matching(engine)] }).warn).toBe(0);
	});

	test("removing a seam needle and an event string fails those items and names the right features", () => {
		const engine = fakeTree();
		const state = join(engine, "dist/core/credential-pool/state-store.js");
		writeFileSync(state, readFileSync(state, "utf8").replaceAll("mutateSlotState(", "mutateSlot_State("));
		const types = join(engine, "dist/core/extensions/types.d.ts");
		writeFileSync(types, readFileSync(types, "utf8").replaceAll('"agent_settled"', '"agent_settl3d"'));
		const report = runPreflight(engine, { recipes: [matching(engine)] });
		const failed = report.rows.filter((row) => row.status === "FAIL");
		expect(failed.map((row) => row.id).sort()).toEqual(["event:agent_settled", "seam:slot-health-writes"]);
		expect(Object.fromEntries(failed.map((row) => [row.id, row.feature]))).toEqual({ "event:agent_settled": "control", "seam:slot-health-writes": "steering" });
		const text = formatReport(report);
		expect(text).toContain("FAIL  control");
		expect(text).toContain("FAIL  steering");
		expect(text).toContain("FAIL event:agent_settled");
		expect(text).toContain("FAIL seam:slot-health-writes");
	});

	test("the CLI takes an engine folder, prints JSON, and exits 1 only on a FAIL", () => {
		const engine = fakeTree();
		const ok = cli(engine, "--json");
		expect(ok.status).toBe(0);
		expect((JSON.parse(ok.stdout) as { fail: number }).fail).toBe(0);
		const types = join(engine, "dist/core/extensions/types.d.ts");
		writeFileSync(types, readFileSync(types, "utf8").replaceAll('"turn_start"', '"turn_st4rt"'));
		const broken = cli(engine, "--json");
		expect(broken.status).toBe(1);
		expect((JSON.parse(broken.stdout) as { rows: { id: string; status: string }[] }).rows.filter((row) => row.status === "FAIL").map((row) => row.id)).toEqual(["event:turn_start"]);
	});
});

describe("preflight arguments", () => {
	test("a folder that is not an engine root is a usage error, not a FAIL report", () => {
		const empty = mkdtempSync(join(tmpdir(), "omo-preflight-empty-"));
		roots.push(empty);
		expect(cli(empty).status).toBe(2);
	});
});
