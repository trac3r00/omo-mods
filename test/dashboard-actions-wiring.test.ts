import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { actionsPaneSpec, actionsPaneStatePath, dashboardDir, readDashboardConfig, writeDashboardConfig } from "../src/modules/dashboard/config.ts";
import { closeSessionPanes, isSessionPaneView, restartSessionPanes, startFromElapsed } from "../src/modules/dashboard/teardown.ts";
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

	test("#given panes of several sessions #when this session runs /omo-mods reload #then only its own views on older code are stopped and run again in place", async () => {
		const view = (name: string, owner: string): string[] => ["/bin/bun", "/x/omo-mods/bin/omo-mods.ts", "dashboard", name, "--owner", owner, "--agent-dir", "/a"];
		const panes = new Map<string, { pid: number; argv: string[] } | undefined>([
			["w1:p1", { pid: 10, argv: ["omo"] }],
			["w1:p50", { pid: 50, argv: view("clock", "w1:p1") }],
			["w3:p7", { pid: 70, argv: view("agent", "w1:p1") }],
			["w2:p50", { pid: 51, argv: view("clock", "w2:p1") }],
			["w1:p60", { pid: 60, argv: ["vim", "--owner", "w1:p1"] }],
		]);
		const killed: number[] = [];
		const runs: string[][] = [];
		let nextPid = 100;
		const run = async (args: string[]): Promise<string> => {
			const [group, verb] = args;
			if (group === "pane" && verb === "list") return JSON.stringify({ result: { panes: [...panes.keys()].map((pane_id) => ({ pane_id })) } });
			if (group === "pane" && verb === "process-info") {
				const current = panes.get(args[3] ?? "");
				return JSON.stringify({ result: { process_info: { foreground_processes: current ? [current] : [] } } });
			}
			if (group === "pane" && verb === "run") {
				runs.push(args.slice(2));
				const before = [...panes.entries()].find(([id]) => id === args[2]);
				if (before) panes.set(args[2] ?? "", { pid: nextPid++, argv: view(args[3]?.includes("agent") ? "agent" : "clock", "w1:p1") });
			}
			return "{}";
		};
		const result = await restartSessionPanes(new Herdr(run, "w1:p1"), {
			kill: (pid) => {
				killed.push(pid);
				for (const [id, p] of panes) if (p?.pid === pid) panes.set(id, undefined);
			},
			alive: (pid) => [...panes.values()].some((p) => p?.pid === pid),
			wait: async () => undefined,
			// Code last changed at 10 000; the clock view (pid 50) started before it, the agent view (pid 70) after.
			codeChangedAt: () => 10_000,
			startedAt: (pid) => (pid === 70 ? 20_000 : 5_000),
		});
		expect(result).toEqual({ restarted: 1, current: 1, errors: [] });
		expect(killed).toEqual([50]);
		expect(runs.map(([pane]) => pane)).toEqual(["w1:p50"]);
		expect(runs.find(([pane]) => pane === "w1:p50")?.[1]).toBe("/bin/bun /x/omo-mods/bin/omo-mods.ts dashboard clock --owner w1:p1 --agent-dir /a");
		expect(isSessionPaneView(view("roster", "w1:p1"), "w1:p1")).toBe(true);
		expect(isSessionPaneView(["node", "/x/dist/bin/omo-mods.js", "timer", "--watch", "--owner", "w1:p1"], "w1:p1")).toBe(true);
		expect(isSessionPaneView(view("roster", "w1:p12"), "w1:p1")).toBe(false);
	});

	test("#given a pane view that ignores SIGTERM #when restarting #then it is reported and left running", async () => {
		const argv = ["/bin/bun", "/x/bin/omo-mods.ts", "dashboard", "clock", "--owner", "w1:p1"];
		const run = async (args: string[]): Promise<string> => {
			if (args[1] === "list") return JSON.stringify({ result: { panes: [{ pane_id: "w1:p50" }] } });
			if (args[1] === "process-info") return JSON.stringify({ result: { process_info: { foreground_processes: [{ pid: 50, argv }] } } });
			if (args[1] === "run") throw new Error("must not run over a live view");
			return "{}";
		};
		const result = await restartSessionPanes(new Herdr(run, "w1:p1"), { kill: () => undefined, alive: () => true, wait: async () => undefined, startedAt: () => undefined, codeChangedAt: () => 10_000 });
		expect(result.restarted).toBe(0);
		expect(String(result.errors[0])).toContain("did not stop");
	});

	test("#given ps elapsed times #when reading a view's start #then minutes, hours and days all count", () => {
		expect(startFromElapsed("01:05", 100_000)).toBe(35_000);
		expect(startFromElapsed(" 2:00:00\n", 10_000_000)).toBe(2_800_000);
		expect(startFromElapsed("1-00:00:00", 100_000_000)).toBe(13_600_000);
		expect(startFromElapsed("garbage", 1)).toBeUndefined();
	});
});
