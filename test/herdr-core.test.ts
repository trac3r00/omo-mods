import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { blockKind, CoreReporter } from "../src/modules/herdr/core-reporter.ts";
import { appWindowReady, coreRunner, hcBin, hcCallTimeoutMs, hcEnv, herdrAppBin, herdrHost, osc7501, parseAppLs, parseCoreTerminal, parseTabNode, shareWeights } from "../src/shared/herdr-core.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-herdr-core-"));
	dirs.push(dir);
	return dir;
}

const argv = ["/usr/bin/bun", "run.ts"];
const block = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });
const tabDoc = (root: unknown): string => JSON.stringify({ spaces: [{ id: "sp1", tabs: [{ id: "tb1", root }] }] });
const appLs = JSON.stringify({
	spaces: [{
		id: "sp1",
		name: "omo-mods",
		tabs: [{
			id: "tb1",
			name: "1",
			terminals: [
				{ terminal: "t8", pane: "p8", status: "working", app: "pi" },
				{ terminal: "t9", pane: "p9", status: null, app: null },
			],
		}],
	}],
});

describe("Herdr core host and terminal parsing", () => {
	test("selects the legacy host before core and excludes session hosts", () => {
		expect(herdrHost({ HERDR_ENV: "1", HERDR_PANE_ID: "p1" }, argv)).toBe("legacy");
		expect(herdrHost({ HC_TERMINAL_ID: "t8" }, argv)).toBe("core");
		expect(herdrHost({ HERDR_ENV: "1", HERDR_PANE_ID: "p1", HC_TERMINAL_ID: "t8" }, argv)).toBe("legacy");
		expect(herdrHost({}, argv)).toBeUndefined();
		expect(herdrHost({ HC_TERMINAL_ID: "t8" }, [...argv, "--mode", "rpc"])).toBeUndefined();
	});

	test("uses explicit binary overrides and falls back when PATH is empty", () => {
		const emptyPath = tempDir();
		expect(hcBin({ HC_BIN_PATH: "/custom/hc", PATH: emptyPath })).toBe("/custom/hc");
		expect(herdrAppBin({ HERDR_APP_BIN_PATH: "/custom/herdr-app", PATH: emptyPath })).toBe("/custom/herdr-app");
		expect(hcBin({ PATH: emptyPath })).toMatch(/\.local\/bin\/herdr-core$/);
		expect(herdrAppBin({ PATH: emptyPath })).toMatch(/\.local\/bin\/herdr-app$/);
		expect(hcBin({ PATH: emptyPath.split(delimiter).join(delimiter) })).toMatch(/\.local\/bin\/herdr-core$/);
	});

	test("parses app terminals and core terminal fields", () => {
		expect(parseAppLs(appLs)).toEqual([
			{ terminal: "t8", pane: "p8", tabId: "tb1", tabName: "1", spaceId: "sp1", spaceName: "omo-mods", status: "working", app: "pi" },
			{ terminal: "t9", pane: "p9", tabId: "tb1", tabName: "1", spaceId: "sp1", spaceName: "omo-mods", status: null, app: null },
		]);
		expect(parseCoreTerminal({ address: "t8", state: "live", labels: { "herdr.tab": "tb1" }, foreground: { pid: 12, argv: ["pi"] } }))
			.toEqual({ address: "t8", state: "live", labels: { "herdr.tab": "tb1" }, foreground: { pid: 12, argv: ["pi"] } });
	});
});

describe("hc send environment", () => {
	test("slash commands go without the sender's terminal id so they are not wrapped as messages", () => {
		const env = { HC_TERMINAL_ID: "t20", HC_SCOPE: "s" };
		expect(hcEnv(["send", "t4", "/reload"], env)).toEqual({ HC_SCOPE: "s" });
		expect(hcEnv(["send", "t4", "  /compact keep it short"], env)).toEqual({ HC_SCOPE: "s" });
	});

	test("messages and other hc calls keep the sender's terminal id", () => {
		const env = { HC_TERMINAL_ID: "t20" };
		expect(hcEnv(["send", "t4", "Review x.rs"], env)).toBe(env);
		expect(hcEnv(["get", "/t4"], env)).toBe(env);
	});
});

describe("OSC 7501 status records", () => {
	test("emits the exact status format and sanitizes messages", () => {
		expect(osc7501({ state: "working", app: "omo", msg: "2 subagents running" }))
			.toBe("\u001b]7501;state=working:app=omo:msg=2 subagents running\u0007");
		const sequence = osc7501({ state: "working", msg: "first:second\nthird\u001b" });
		expect(sequence).not.toMatch(/msg=[^:\u0000-\u001f\u007f-\u009f]*:/);
		expect(sequence.slice("\u001b]7501;".length, -1)).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
		expect(sequence).toContain("msg=first -second third");
	});

	test("emits kind only when blocked and clamps progress", () => {
		expect(osc7501({ state: "working", kind: "permission" })).not.toContain("kind=");
		expect(osc7501({ state: "blocked", kind: "question" })).toContain(":kind=question");
		expect(osc7501({ state: "working", progress: -5 })).toContain(":progress=0");
		expect(osc7501({ state: "working", progress: 150 })).toContain(":progress=100");
	});
});

describe("legacy command lines over Herdr.app", () => {
	test("without herdr-app (a remote machine) panes open as terminals labelled into the session's tab", async () => {
		const calls: Array<{ program: string; args: readonly string[] }> = [];
		const run = coreRunner({
			hasApp: () => false,
			exec: async (program, args) => {
				calls.push({ program, args });
				if (args[0] === "get") return JSON.stringify({ address: "t6", state: "live", labels: { "herdr.space": "sp9", "herdr.tab": "tb9" } });
				if (args[0] === "run") return JSON.stringify({ address: "t42", state: "live" });
				return "{}";
			},
		});
		expect(JSON.parse(await run(["pane", "split", "--pane", "t6", "--direction", "down", "--ratio", "0.64"]))).toEqual({ result: { pane: { pane_id: "t42" } } });
		const started = calls.find((c) => c.args[0] === "run");
		expect(started?.program).toBe("hc");
		expect(started?.args.slice(0, 7)).toEqual(["run", "--bg", "--json", "--label", "herdr.space=sp9", "--label", "herdr.tab=tb9"]);
		expect(started?.args.slice(7, -2)).toEqual(["--label", "omo.split.from=t6", "--label", "omo.split.direction=down", "--label", "omo.split.ratio=0.64", "--label", "omo.owner=t6"]);
		await run(["pane", "split", "--pane", "t6", "--direction", "right"]);
		expect(calls.at(-1)?.args).toContain("omo.split.direction=right");
		expect(calls.at(-1)?.args.some((arg) => arg.startsWith("omo.split.ratio="))).toBe(false);
		await run(["pane", "close", "t42"]);
		expect(calls.at(-1)).toEqual({ program: "hc", args: ["kill", "t42"] });
		expect(calls.some((c) => c.program === "app")).toBe(false);
	});

	test("gets live terminals and foreground process information from hc", async () => {
		const calls: Array<{ program: string; args: readonly string[] }> = [];
		const run = coreRunner({
			exec: async (program, args) => {
				calls.push({ program, args });
				return JSON.stringify({ address: "t8", state: "live", labels: { "herdr.tab": "tb1", "herdr.space": "sp1" }, foreground: { pid: 31, argv: ["pi", "--resume"] } });
			},
		});
		expect(JSON.parse(await run(["pane", "get", "t8"]))).toEqual({ result: { pane: { pane_id: "t8", tab_id: "tb1", workspace_id: "sp1" } } });
		expect(calls[0]).toEqual({ program: "hc", args: ["get", "t8", "--json"] });
		expect(JSON.parse(await run(["pane", "process-info", "--pane", "t8"]))).toEqual({
			result: { process_info: { foreground_processes: [{ pid: 31, argv: ["pi", "--resume"] }] } },
		});
		expect(calls[1]).toEqual({ program: "hc", args: ["get", "t8", "--json"] });
		const finished = coreRunner({ exec: async () => JSON.stringify({ address: "t8", state: "finished" }) });
		await expect(finished(["pane", "get", "t8"])).rejects.toThrow("terminal t8 is finished");
	});

	test("splits and restores prior focus with the legacy result shape", async () => {
		const calls: Array<{ program: string; args: readonly string[] }> = [];
		const run = coreRunner({
			exec: async (program, args) => {
				calls.push({ program, args });
				if (program === "doc") return tabDoc({ id: "r1", type: "row", children: [block("p8", "t8"), block("p10", "t10")] });
				if (program === "app" && args[0] === "ls") return appLs;
				if (program === "app" && args[0] === "status") return JSON.stringify({ focused_pane: "p9" });
				if (program === "app" && args[0] === "do" && args[1] === "pane.split") return JSON.stringify({ terminal: "t10", pane: "p10" });
				return "{}";
			},
		});
		expect(JSON.parse(await run(["pane", "split", "--pane", "t8", "--direction", "right", "--ratio", "0.64", "--no-focus"])))
			.toEqual({ result: { pane: { pane_id: "t10" } } });
		expect(calls.map(({ program, args }) => [program, ...args])).toEqual([
			["app", "ls"],
			["app", "status"],
			["app", "do", "pane.split", JSON.stringify({ direction: "right", pane: "p8" })],
			["app", "do", "pane.focus", JSON.stringify({ pane: "p9" })],
			["doc", "herdr-app"],
			// The original pane keeps 64% of the split, the new pane 36%, as weights of a two-pane split (sum 2).
			["app", "do", "layout.resize", JSON.stringify({ id: "p8", weight: 1.28 })],
			["app", "do", "layout.resize", JSON.stringify({ id: "p10", weight: 0.72 })],
		]);
	});

	test("reports the tab's real area from its pane tree", async () => {
		const sizes: Record<string, [number, number]> = { t8: [150, 34], t9: [50, 10], t10: [50, 24], t11: [201, 9] };
		const run = coreRunner({
			exec: async (program, args) => {
				if (program === "doc") return tabDoc({ id: "c0", type: "column", children: [{ id: "r1", type: "row", children: [block("p8", "t8"), { id: "c1", type: "column", children: [block("p9", "t9"), block("p10", "t10")] }] }, block("p11", "t11")] });
				if (program === "hc" && args[0] === "get") return JSON.stringify({ address: args[1], state: "live", cols: sizes[args[1] ?? ""]?.[0], rows: sizes[args[1] ?? ""]?.[1], labels: {} });
				if (program === "app" && args[0] === "status") return JSON.stringify({ focused_pane: "p8" });
				if (program === "app" && args[0] === "ls") return appLs;
				return "{}";
			},
		});
		const layout = JSON.parse(await run(["pane", "layout", "--pane", "t8"])).result.layout;
		expect(layout.area).toEqual({ width: 201, height: 43 });
		expect(layout.panes).toHaveLength(4);
		expect(layout.focused_pane_id).toBe("t8");
	});

	test("sizes a pane through the nearest split along the axis, keeping its siblings' proportions", async () => {
		const calls: string[][] = [];
		const sizes: Record<string, [number, number]> = { t8: [150, 34], t9: [50, 17], t10: [50, 17], t11: [201, 9] };
		const run = coreRunner({
			wait: async () => undefined,
			exec: async (program, args) => {
				calls.push([program, ...args]);
				if (program === "doc") return tabDoc({ id: "c0", type: "column", children: [{ id: "r1", type: "row", size: { weight: 1.5 }, children: [block("p8", "t8"), { id: "c1", type: "column", children: [block("p9", "t9"), block("p10", "t10")] }] }, { ...block("p11", "t11"), size: { weight: 0.5 } }] });
				if (program === "hc" && args[0] === "get") return JSON.stringify({ address: args[1], state: "live", cols: sizes[args[1] ?? ""]?.[0], rows: sizes[args[1] ?? ""]?.[1], labels: {} });
				return "{}";
			},
		});
		// The clock pane (t9) is 50 wide; its width is set on the column holding it, the row's right side.
		await run(["pane", "size", "--pane", "t9", "--axis", "width", "--cells", "40"]);
		expect(calls.filter((c) => c[2] === "layout.resize").map((c) => JSON.parse(c[3] ?? "{}"))).toEqual([{ id: "p8", weight: 1.6 }, { id: "c1", weight: 0.4 }]);
		calls.length = 0;
		// Its height is shared with the roster below it.
		await run(["pane", "size", "--pane", "t9", "--axis", "height", "--cells", "8"]);
		expect(calls.filter((c) => c[2] === "layout.resize").map((c) => JSON.parse(c[3] ?? "{}"))).toEqual([{ id: "p9", weight: 0.4706 }, { id: "p10", weight: 1.5294 }]);
	});

	test("corrects a size the window drew short or long until it lands on the exact cells", async () => {
		const resizes: Array<{ id: string; weight: number }> = [];
		const rows: Record<string, number> = { t8: 34, t11: 9 };
		// What the window draws for each successive weight it is given for the strip (p11): first one row long, then exact.
		const drawn = [11, 10];
		const run = coreRunner({
			wait: async () => undefined,
			exec: async (program, args) => {
				if (program === "doc") return tabDoc({ id: "c0", type: "column", children: [block("p8", "t8"), block("p11", "t11")] });
				if (program === "hc" && args[0] === "get") return JSON.stringify({ address: args[1], state: "live", cols: 201, rows: rows[args[1] ?? ""], labels: {} });
				if (program === "app" && args[1] === "layout.resize") {
					const change = JSON.parse(args[2] ?? "{}") as { id: string; weight: number };
					resizes.push(change);
					if (change.id === "p11") rows.t11 = drawn.shift() ?? rows.t11 ?? 0;
				}
				return "{}";
			},
		});
		const reply = JSON.parse(await run(["pane", "size", "--pane", "t11", "--axis", "height", "--cells", "10"]));
		expect(reply.result.reached).toBe(10);
		// Two rounds: the second asks for one row less than wanted to cancel the first round's overshoot.
		expect(resizes.filter((r) => r.id === "p11")).toHaveLength(2);
		const [first, second] = resizes.filter((r) => r.id === "p11").map((r) => r.weight);
		expect(second).toBeLessThan(first ?? 0);
	});

	test("leaves a pane alone when it already has the wanted cells, and stops when the window is not drawing", async () => {
		const calls: string[][] = [];
		const run = coreRunner({
			wait: async () => undefined,
			exec: async (program, args) => {
				calls.push([program, ...args]);
				if (program === "doc") return tabDoc({ id: "c0", type: "column", children: [block("p8", "t8"), block("p11", "t11")] });
				if (program === "hc" && args[0] === "get") return JSON.stringify({ address: args[1], state: "live", cols: 201, rows: args[1] === "t11" ? 9 : 34, labels: {} });
				return "{}";
			},
		});
		await run(["pane", "size", "--pane", "t11", "--axis", "height", "--cells", "9"]);
		expect(calls.some((c) => c[2] === "layout.resize")).toBe(false);
		await run(["pane", "size", "--pane", "t11", "--axis", "height", "--cells", "12"]);
		// One round of weights, then nothing more: the size never changed, so the window is not drawing this tab.
		expect(calls.filter((c) => c[2] === "layout.resize")).toHaveLength(2);
	});

	test("shareWeights keeps the total and the siblings' proportions", () => {
		const container = parseTabNode({ id: "r", type: "row", children: [{ ...block("a", "t1"), size: { weight: 2 } }, block("b", "t2"), block("c", "t3")] });
		if (!container) throw new Error("fixture did not parse");
		const weights = shareWeights(container, container.children[2] as NonNullable<(typeof container.children)[number]>, 0.5);
		expect(weights).toEqual([{ id: "a", weight: 1.3333 }, { id: "b", weight: 0.6667 }, { id: "c", weight: 2 }]);
	});

	test("maps run, close, agent focus, prompt, and escape to app or hc", async () => {
		const calls: Array<{ program: string; args: readonly string[] }> = [];
		const run = coreRunner({
			exec: async (program, args) => {
				calls.push({ program, args });
				if (program === "app" && args[0] === "ls") return appLs;
				return "{}";
			},
		});
		await run(["pane", "run", "t10", "omo-mods x"]);
		expect(calls.at(-1)).toEqual({ program: "hc", args: ["send", "t10", "omo-mods x"] });
		await run(["pane", "close", "t8"]);
		expect(calls.at(-1)).toEqual({ program: "app", args: ["do", "pane.close", JSON.stringify({ pane: "p8" })] });
		await run(["pane", "close", "t10"]);
		expect(calls.at(-1)).toEqual({ program: "hc", args: ["kill", "t10"] });
		await run(["agent", "focus", "t9"]);
		expect(calls.at(-1)).toEqual({ program: "app", args: ["do", "agent.focus", JSON.stringify({ terminal: "t9" })] });
		await run(["agent", "prompt", "t9", "hi"]);
		expect(calls.at(-1)).toEqual({ program: "hc", args: ["send", "t9", "hi"] });
		await run(["agent", "send-keys", "t9", "esc"]);
		expect(calls.at(-1)).toEqual({ program: "hc", args: ["interrupt", "t9"] });
	});

	test("lists only live terminals with an app status", async () => {
		const calls: Array<{ program: string; args: readonly string[] }> = [];
		const run = coreRunner({
			exec: async (program, args) => {
				calls.push({ program, args });
				if (program === "hc") return JSON.stringify({ terminals: [
					{ address: "t8", state: "live", agent: "bun", cwd: "/x" },
					{ address: "t9", state: "live", agent: "zsh" },
				] });
				if (args[0] === "ls") return appLs;
				if (args[0] === "status") return JSON.stringify({ focused_pane: "p8" });
				return "{}";
			},
		});
		expect(JSON.parse(await run(["agent", "list"]))).toEqual({
			result: { agents: [{
				pane_id: "t8", agent: "pi", agent_status: "working", display_agent: "omo-mods",
				cwd: "/x", focused: true, workspace_id: "sp1",
			}] },
		});
		expect(calls.map(({ program, args }) => [program, ...args])).toEqual([["hc", "ls", "--json"], ["app", "ls"], ["app", "status"]]);
	});

	test("creates tabs, renames workspaces, and rejects unsupported worktree shape", async () => {
		const calls: Array<{ program: string; args: readonly string[] }> = [];
		const run = coreRunner({
			exec: async (program, args) => {
				calls.push({ program, args });
				if (program === "app" && args[0] === "status") return JSON.stringify({ focused_pane: "p8" });
				if (program === "app" && args[0] === "do" && args[1] === "tab.new") return JSON.stringify({ tab: "tb2", terminal: "t12" });
				return "{}";
			},
		});
		expect(JSON.parse(await run(["tab", "create", "--label", "x", "--no-focus"]))).toEqual({
			result: { tab: { tab_id: "tb2" }, root_pane: { pane_id: "t12" } },
		});
		expect(calls.map(({ program, args }) => [program, ...args])).toEqual([
			["app", "status"],
			["app", "do", "tab.new", JSON.stringify({ name: "x" })],
			["app", "do", "pane.focus", JSON.stringify({ pane: "p8" })],
		]);
		await run(["workspace", "rename", "sp1", "name"]);
		expect(calls.at(-1)).toEqual({ program: "app", args: ["do", "space.rename", JSON.stringify({ id: "sp1", name: "name" })] });
		await expect(run(["worktree", "create", "--workspace", "sp1"])).rejects.toThrow("not_git_worktree");
	});

	test("creates a git worktree and Herdr.app space, rolling git back on app error", async () => {
		const gitCalls: Array<{ cwd: string; args: readonly string[] }> = [];
		const appCalls: string[][] = [];
		let failSpace = false;
		const run = coreRunner({
			exec: async (program, args) => {
				if (program === "app") {
					appCalls.push([...args]);
					if (args[0] === "status") return JSON.stringify({ focused_pane: "p8" });
					if (args[0] === "do" && args[1] === "space.new" && failSpace) return JSON.stringify({ error: "x" });
					if (args[0] === "do" && args[1] === "space.new") return JSON.stringify({ space: "sp2", terminal: "t20" });
				}
				return "{}";
			},
			git: async (cwd, args) => { gitCalls.push({ cwd, args }); return ""; },
		});
		const command = ["worktree", "create", "--cwd", "/repo", "--branch", "omo/a", "--base", "abc", "--label", "a-1", "--no-focus", "--trust-repository"];
		const result = JSON.parse(await run(command));
		expect(gitCalls).toEqual([{ cwd: "/repo", args: ["worktree", "add", "-b", "omo/a", "/repo-worktrees/a-1", "abc"] }]);
		expect(appCalls).toEqual([
			["status"],
			["do", "space.new", JSON.stringify({ name: "a-1", folder: "/repo-worktrees/a-1" })],
			["do", "pane.focus", JSON.stringify({ pane: "p8" })],
		]);
		expect(result.result.workspace).toEqual({ workspace_id: "sp2", worktree: { checkout_path: "/repo-worktrees/a-1" } });
		failSpace = true;
		await expect(run(command)).rejects.toThrow("x");
		expect(gitCalls.slice(1)).toEqual([
			{ cwd: "/repo", args: ["worktree", "add", "-b", "omo/a", "/repo-worktrees/a-1", "abc"] },
			{ cwd: "/repo", args: ["worktree", "remove", "--force", "/repo-worktrees/a-1"] },
			{ cwd: "/repo", args: ["branch", "-D", "omo/a"] },
		]);
	});

	test("surfaces app errors and rejects unknown commands", async () => {
		const broken = coreRunner({ exec: async () => JSON.stringify({ error: "boom" }) });
		await expect(broken(["workspace", "rename", "sp1", "name"])).rejects.toThrow("boom");
		await expect(broken(["foo", "bar"])).rejects.toThrow("not supported in Herdr.app");
	});
});

describe("CoreReporter", () => {
	test("publishes only changed states unless forced", () => {
		const writes: string[] = [];
		const reporter = new CoreReporter((sequence) => writes.push(sequence));
		reporter.publish();
		reporter.publish();
		expect(writes).toHaveLength(1);
		reporter.setTurn(true);
		reporter.publish();
		expect(writes.at(-1)).toContain("state=working");
		reporter.setBlocked("ask-user", true, "Pick one");
		reporter.publish();
		expect(writes.at(-1)).toContain("state=blocked:app=omo:kind=question");
		expect(writes.at(-1)).toContain("msg=Pick one");
		expect(blockKind("perm", "Allow edit?")).toBe("permission");
		const count = writes.length;
		reporter.publish(true);
		expect(writes).toHaveLength(count + 1);
	});

	test("clear removes the status, and the next publish reports again", () => {
		const writes: string[] = [];
		const reporter = new CoreReporter((sequence) => writes.push(sequence));
		reporter.publish();
		reporter.clear();
		expect(writes.at(-1)).toBe("\u001b]7501;state=clear\u0007");
		reporter.publish();
		expect(writes.at(-1)).toContain("state=idle:app=omo");
	});
});

describe("runner command lines over Herdr.app", () => {
	test("workspace create opens a space and keeps focus with --no-focus", async () => {
		const calls: Array<{ program: string; args: readonly string[] }> = [];
		const run = coreRunner({
			exec: async (program, args) => {
				calls.push({ program, args });
				if (args[0] === "status") return JSON.stringify({ focused_pane: "p1" });
				if (args[1] === "space.new") return JSON.stringify({ space: "sp7", terminal: "t9" });
				return "{}";
			},
		});
		expect(JSON.parse(await run(["workspace", "create", "--cwd", "/r", "--label", "omo-runner-1: r", "--no-focus"]))).toEqual({
			result: { workspace: { workspace_id: "sp7" }, root_pane: { pane_id: "t9", workspace_id: "sp7" } },
		});
		expect(calls.find((c) => c.args[1] === "space.new")?.args[2]).toBe(JSON.stringify({ name: "omo-runner-1: r", folder: "/r" }));
		expect(calls.at(-1)?.args).toEqual(["do", "pane.focus", JSON.stringify({ pane: "p1" })]);
	});

	test("pane wait-output waits in hc and fails unless the text was printed", async () => {
		let reason = "output";
		const calls: Array<readonly string[]> = [];
		const run = coreRunner({
			exec: async (_program, args) => {
				calls.push(args);
				return JSON.stringify({ reason, terminal: "t9" });
			},
		});
		await run(["pane", "wait-output", "--match", "\u276f", "--timeout", "180000", "t9"]);
		expect(calls[0]).toEqual(["wait", "t9", "--output", "\u276f", "--timeout", "180", "--json"]);
		reason = "timeout";
		await expect(run(["pane", "wait-output", "--match", "\u276f", "--timeout", "500", "t9"])).rejects.toThrow("wait ended: timeout");
		expect(calls[1]?.[5]).toBe("1");
		expect(hcCallTimeoutMs("hc", calls[0] ?? [])).toBe(195_000);
		expect(hcCallTimeoutMs("hc", ["ls", "--json"])).toBe(8_000);
	});

	test("pane list carries each terminal's folder and space / tab", async () => {
		const run = coreRunner({
			exec: async () => JSON.stringify({ terminals: [{ address: "t4", cwd: "/r", where: "omo-runner-1: r / 1", state: "live" }, { address: "t5", state: "finished" }] }),
		});
		expect(JSON.parse(await run(["pane", "list"]))).toEqual({ result: { panes: [{ pane_id: "t4", cwd: "/r", title: "omo-runner-1: r / 1" }] } });
	});
});

describe("a machine with herdr-app installed but no window", () => {
	test("the window probe fails closed and its answer is reused briefly", async () => {
		let calls = 0;
		const refused = async (): Promise<string> => {
			calls++;
			throw new Error("herdr-app: no Herdr window at /x/herdr-app.sock: Connection refused (os error 61)");
		};
		const at = 4_000_000_000_000;
		expect(await appWindowReady(refused, at)).toBe(false);
		expect(await appWindowReady(refused, at + 1_000)).toBe(false);
		expect(calls).toBe(1);
		expect(await appWindowReady(async () => JSON.stringify({ focused_pane: "p1" }), at + 60_000)).toBe(true);
		expect(await appWindowReady(async () => JSON.stringify({ error: "no window" }), at + 120_000)).toBe(false);
	});

	test("layout and split stay on hc, so the dashboard opens without herdr-app", async () => {
		const calls: Array<{ program: string; args: readonly string[] }> = [];
		const run = coreRunner({
			hasApp: async () => false,
			exec: async (program, args) => {
				calls.push({ program, args });
				if (program === "doc") throw new Error("no document");
				if (args[0] === "get") return JSON.stringify({ address: "t6", state: "live", cols: 120, rows: 40, labels: { "herdr.space": "sp9" } });
				if (args[0] === "run") return JSON.stringify({ address: "t42", state: "live" });
				throw new Error(`unexpected ${program} ${args.join(" ")}`);
			},
		});
		expect(JSON.parse(await run(["pane", "layout", "--pane", "t6"]))).toEqual({
			result: { layout: { area: { width: 120, height: 40 }, panes: [{ pane_id: "t6", rect: { width: 120, height: 40 } }], zoomed: false } },
		});
		expect(JSON.parse(await run(["pane", "split", "--pane", "t6", "--direction", "right", "--ratio", "0.64", "--no-focus"]))).toEqual({ result: { pane: { pane_id: "t42" } } });
		expect(calls.some((c) => c.program === "app")).toBe(false);
	});

	test("a space rename becomes a label on the session's terminal; focus and tab renames are skipped", async () => {
		const calls: Array<{ program: string; args: readonly string[] }> = [];
		const run = coreRunner({
			hasApp: async () => false,
			exec: async (program, args) => {
				calls.push({ program, args });
				if (program === "hc" && args[0] === "label") return "{}";
				throw new Error(`herdr-app: no Herdr window at /x/herdr-app.sock: Connection refused (os error 61)`);
			},
		});
		const own = process.env.HC_TERMINAL_ID;
		process.env.HC_TERMINAL_ID = "t3";
		try {
			expect(JSON.parse(await run(["workspace", "rename", "spe81", "Verify PRs 320 and 318"]))).toEqual({ result: {} });
			await run(["workspace", "focus", "spe81"]);
			await run(["tab", "rename", "tb1", "x"]);
			await run(["tab", "focus", "tb1"]);
			await run(["agent", "focus", "t3"]);
		} finally {
			if (own === undefined) delete process.env.HC_TERMINAL_ID;
			else process.env.HC_TERMINAL_ID = own;
		}
		expect(calls).toEqual([{ program: "hc", args: ["label", "t3", "omo.space.name=Verify PRs 320 and 318"] }]);
	});
});
