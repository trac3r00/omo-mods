import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { actionsPaneSpec, actionsPaneStatePath, dashboardDir, readDashboardConfig, writeDashboardConfig } from "../src/modules/dashboard/config.ts";
import { closeSessionPanes } from "../src/modules/dashboard/teardown.ts";
import { Herdr } from "../src/shared/herdr.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function box(): string {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-actions-"));
	dirs.push(dir);
	return dir;
}

describe("actions pane wiring", () => {
	test("#given a roster pane #when building the actions spec #then it splits down from the roster running the actions view", () => {
		const spec = actionsPaneSpec("w1:p1", "w1:p7");
		expect(spec.title).toBe("OmO Actions");
		expect(spec.direction).toBe("down");
		expect(spec.from).toBe("w1:p7");
		expect(spec.command).toContain("actions");
		expect(spec.command).toContain("--owner");
		expect(spec.command[spec.command.indexOf("--owner") + 1]).toBe("w1:p1");
	});

	test("#given a data dir #when asking for the state path #then it lives in the dashboard dir", () => {
		const dataDir = box();
		expect(actionsPaneStatePath(dataDir)).toBe(join(dashboardDir(dataDir), "actions-pane.json"));
	});

	test("#given no config #when reading and writing actionsPane #then it defaults off and round trips", () => {
		const dataDir = box();
		expect(readDashboardConfig(dataDir).actionsPane).toBe(false);
		expect(writeDashboardConfig(dataDir, { actionsPane: true }).actionsPane).toBe(true);
		expect(readDashboardConfig(dataDir).actionsPane).toBe(true);
		expect(writeDashboardConfig(dataDir, { actionsPane: false }).actionsPane).toBe(false);
		expect(readDashboardConfig(dataDir).actionsPane).toBe(false);
	});

	test("#given an open actions pane #when closing the session panes #then it is closed with the others left alone", async () => {
		const dataDir = box();
		const alive = new Set<string>(["w1:p1", "w1:p50", "w2:p50"]);
		const closed: string[] = [];
		const state = actionsPaneStatePath(dataDir);
		mkdirSync(dirname(state), { recursive: true });
		writeFileSync(state, JSON.stringify({ owners: { "w1:p1": { paneId: "w1:p50", openedAt: 1 }, "w2:p1": { paneId: "w2:p50", openedAt: 1 } } }));
		const run = async (args: string[]): Promise<string> => {
			const [group, verb, id = ""] = args;
			if (group === "pane" && verb === "get") return JSON.stringify({ result: { pane: alive.has(id) ? { pane_id: id, tab_id: "w1:t1", workspace_id: "w1" } : null } });
			if (group === "pane" && verb === "close") {
				alive.delete(id);
				closed.push(id);
			}
			return "{}";
		};
		const result = await closeSessionPanes(new Herdr(run, "w1:p1"), dataDir);
		expect(result.errors).toEqual([]);
		expect(closed).toEqual(["w1:p50"]);
		expect(alive.has("w2:p50")).toBe(true);
		expect(alive.has("w1:p1")).toBe(true);
	});
});
