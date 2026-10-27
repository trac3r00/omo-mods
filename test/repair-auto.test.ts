import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, watch } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { autoRepairNotice } from "../src/modules/guard/index.ts";
import { armAutoRepair, autoRepairAction, autoRepairEnabled, autoRepairPaths, type AutoRepairRecord } from "../src/modules/repair/auto.ts";
import type { RepairStatus } from "../src/modules/repair/engine.ts";

const status = (state: RepairStatus["state"]): RepairStatus => ({ engineRoot: "/engine", state, scope: "account-routing", changed: 0, detail: "" });
const record: AutoRepairRecord = { pid: 4242, armedAt: "2026-09-30T20:00:00.000Z", engineRoot: "/engine", log: "/data/repair/auto.log" };
const alive = () => true;
const dead = () => false;

test("an unrepaired engine a recipe covers is armed once; unsupported and mixed states are left to a person", () => {
	expect(autoRepairAction(status("pristine"), undefined, dead, true)).toEqual({ kind: "arm" });
	expect(autoRepairAction(status("outdated"), record, dead, true)).toEqual({ kind: "arm" });
	expect(autoRepairAction(status("pristine"), record, alive, true)).toEqual({ kind: "armed", record });
	for (const state of ["unsupported", "mixed", "recovery-needed"] as const) expect(autoRepairAction(status(state), undefined, dead, true).kind).toBe("none");
	expect(autoRepairAction(status("pristine"), undefined, dead, false).kind).toBe("none");
	expect(autoRepairEnabled({ OMO_MODS_AUTO_REPAIR: "0" })).toBe(false);
	expect(autoRepairEnabled({})).toBe(true);
});

test("a finished job is reported once the engine is patched, never while it still runs", () => {
	expect(autoRepairAction(status("patched"), record, dead, true)).toEqual({ kind: "done", record });
	expect(autoRepairAction(status("patched"), record, alive, true).kind).toBe("none");
	expect(autoRepairAction(status("patched"), undefined, dead, true).kind).toBe("none");
	expect(autoRepairNotice(status("patched"), { kind: "done", record })).toContain("re-applied automatically");
	expect(autoRepairNotice(status("pristine"), { kind: "armed", record })).toContain("nothing is closed for you");
});

test("arming starts one detached job with the engine pinned, and a live job is never armed twice", async () => {
	const dataDir = mkdtempSync(join(tmpdir(), "omo-auto-repair-"));
	try {
		const script = "require('fs').writeFileSync(process.argv[1], process.env.OMO_MODS_ENGINE_ROOT)";
		const marker = join(dataDir, "engine.txt");
		const written = new Promise<void>((resolve, reject) => {
			const watcher = watch(dataDir, (_event, name) => {
				if (name === "engine.txt" && existsSync(marker) && readFileSync(marker, "utf8")) {
					watcher.close();
					resolve();
				}
			});
			setTimeout(() => { watcher.close(); reject(new Error("the job never ran")); }, 5_000);
		});
		const armed = armAutoRepair({ dataDir, engineRoot: "/sandbox/senpi", command: process.execPath, args: ["-e", script, marker], alive: () => false });
		expect(armed?.pid).toBeGreaterThan(0);
		const paths = autoRepairPaths(dataDir);
		expect(JSON.parse(readFileSync(paths.record, "utf8"))).toEqual(armed);
		expect(armAutoRepair({ dataDir, engineRoot: "/sandbox/senpi", command: process.execPath, args: ["-e", "0"], alive: () => true })).toBeUndefined();
		await written;
		expect(readFileSync(marker, "utf8")).toBe("/sandbox/senpi");
	} finally {
		rmSync(dataDir, { recursive: true, force: true });
	}
});
