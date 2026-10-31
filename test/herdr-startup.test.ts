import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RemotePaneArranger } from "../src/modules/herdr/arranger.ts";
import herdrModule from "../src/modules/herdr/index.ts";
import { isRecord, readJson } from "../src/modules/usage/util.ts";
import type { CoreExec } from "../src/shared/herdr-core.ts";
import { health } from "../src/shared/health.ts";

const saved = { ...process.env };
const keys = ["HERDR_ENV", "HERDR_PANE_ID", "HERDR_WORKSPACE_ID", "HERDR_SOCKET_PATH"] as const;
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
	for (const key of [...keys, "HC_TERMINAL_ID"]) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
});

async function fixture() {
	// Run inside Herdr.app, an inherited terminal id would send a test without a legacy pane to the real window.
	delete process.env.HC_TERMINAL_ID;
	const dir = mkdtempSync(join(tmpdir(), "herdr-start-"));
	const path = join(dir, "api.sock");
	const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
	const server = createServer((socket) => {
		let buffer = "";
		socket.on("data", (chunk) => {
			buffer += chunk.toString();
			if (!buffer.includes("\n")) return;
			const request = JSON.parse(buffer.slice(0, buffer.indexOf("\n")));
			calls.push({ method: request.method, params: request.params });
			socket.end(`${JSON.stringify({ id: request.id, result: { type: "ok" } })}\n`);
		});
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(path, resolve);
	});
	Object.assign(process.env, { HERDR_ENV: "1", HERDR_PANE_ID: "w9:p2", HERDR_WORKSPACE_ID: "w9", HERDR_SOCKET_PATH: path });
	const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
	const pi = { on: (name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) => handlers.set(name, handler), registerCommand: () => {} };
	herdrModule(pi as never, {} as never);
	let name: string | undefined;
	const ctx = { mode: "tui", cwd: "/projects/omo-mods", agentDir: dir, sessionManager: { getSessionName: () => name } };
	const emit = async (name: string, reason = "startup"): Promise<void> => {
		await handlers.get(name)?.({ type: name, reason }, ctx);
	};
	cleanups.push(async () => {
		await emit("session_shutdown");
		await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
		rmSync(dir, { recursive: true, force: true });
	});
	const title = async (value: string | undefined): Promise<void> => {
		name = value;
		await handlers.get("session_info_changed")?.({ type: "session_info_changed", name }, ctx);
	};
	return { calls, ctx, emit, path, title };
}

test("startup renames its explicit workspace once despite later lifecycle events", async () => {
	const { calls, ctx, emit } = await fixture();
	await emit("session_start");
	ctx.cwd = "/projects/another-project";
	for (const name of ["agent_start", "agent_end"]) await emit(name);
	for (const reason of ["reload", "resume", "fork", "startup"]) await emit("session_start", reason);
	await emit("session_shutdown");
	await emit("session_start");
	expect(calls).toEqual([{ method: "workspace.rename", params: { workspace_id: "w9", label: "omo-mods" } }]);
});

test("startup labels normalize whitespace and stay short", async () => {
	const { calls, ctx, emit } = await fixture();
	ctx.cwd = `/projects/  a\n${"long-project-".repeat(8)}  `;
	await emit("session_start");
	// The rename runs off the startup path; shutdown waits for it.
	await emit("session_shutdown");
	expect(calls[0]?.params.label).toBe(`a ${"long-project-".repeat(8)}`.slice(0, 32));
});

for (const reason of ["reload", "resume", "fork"]) {
	test(`${reason} does not rename when the module is freshly loaded`, async () => {
		const { calls, emit } = await fixture();
		await emit("session_start", reason);
		expect(calls).toEqual([]);
	});
}

for (const reason of ["reload", "resume", "fork"]) {
	test(`${reason} of a titled session renames its workspace to the title`, async () => {
		const { calls, emit, title } = await fixture();
		await title("Add cua-history");
		await emit("session_start", reason);
		await emit("session_shutdown");
		expect(calls).toEqual([{ method: "workspace.rename", params: { workspace_id: "w9", label: "Add cua-history" } }]);
	});
}

test("new sessions name their workspace from the task title", async () => {
	const { calls, emit, title } = await fixture();
	await title("Fix startup automation");
	await emit("session_start", "new");
	await emit("session_shutdown");
	expect(calls).toEqual([{ method: "workspace.rename", params: { workspace_id: "w9", label: "Fix startup automation" } }]);
});

test("a task title replaces the initial project label without duplicate writes", async () => {
	const { calls, emit, title } = await fixture();
	await emit("session_start");
	await title("Fix startup automation");
	await title("Fix startup automation");
	expect(calls.map((call) => call.params.label)).toEqual(["omo-mods", "Fix startup automation"]);
});

for (const missing of keys) {
	test(`startup without ${missing} never targets a focused workspace`, async () => {
		const { calls, emit } = await fixture();
		delete process.env[missing];
		await emit("session_start");
		expect(calls).toEqual([]);
	});
}

test("non-TUI startup leaves the workspace unchanged", async () => {
	const { calls, ctx, emit } = await fixture();
	ctx.mode = "rpc";
	await emit("session_start");
	expect(calls).toEqual([]);
});

test("an unavailable socket does not fail startup or cause a later retry", async () => {
	const { calls, emit, path } = await fixture();
	process.env.HERDR_SOCKET_PATH = `${path}.missing`;
	await emit("session_start");
	process.env.HERDR_SOCKET_PATH = path;
	await emit("session_start");
	expect(calls).toEqual([]);
});

for (const available of [true, false]) {
	test(`shared-host TUI startup ${available ? "runs" : "skips"} the window arranger ${available ? "despite unrelated Herdr health failures" : "without herdr-app"}`, async () => {
		const { ctx, emit, path } = await fixture();
		for (const key of keys) delete process.env[key];
		const argv = process.argv;
		const app = process.env.HERDR_APP_BIN_PATH;
		process.argv = [...argv, "--mode", "rpc", "--multi-session"];
		process.env.HERDR_APP_BIN_PATH = available ? path : `${path}.missing`;
		const enabled = spyOn(health, "enabled").mockReturnValue(false);
		const tick = spyOn(RemotePaneArranger.prototype, "tick").mockResolvedValue();
		const interval = spyOn(globalThis, "setInterval");
		const clear = spyOn(globalThis, "clearInterval");
		try {
			// Given a TUI served by the RPC host, with neither a terminal id nor healthy engine seams.
			ctx.mode = "tui";
			// When startup is delivered again (as on reload), only one arranger should run.
			await emit("session_start", "reload");
			await emit("session_start", "reload");
			// Then its real guarded timer calls the arranger without consulting terminal-only health.
			expect(interval).toHaveBeenCalledTimes(available ? 1 : 0);
			if (available) {
				const call = interval.mock.calls[0];
				expect(call?.[1]).toBe(3_000);
				if (typeof call?.[0] !== "function") throw new Error("Missing arranger callback");
				call[0]();
				expect(tick).toHaveBeenCalledTimes(1);
			}
			await emit("session_shutdown");
			expect(clear).toHaveBeenCalledTimes(available ? 1 : 0);
		} finally {
			await emit("session_shutdown");
			interval.mockRestore();
			clear.mockRestore();
			tick.mockRestore();
			enabled.mockRestore();
			process.argv = argv;
			if (app === undefined) delete process.env.HERDR_APP_BIN_PATH;
			else process.env.HERDR_APP_BIN_PATH = app;
		}
	});
}

function arrangerFixture(options: { deferred?: boolean; ratio?: string; focus?: string; fallback?: boolean } = {}) {
	const dir = mkdtempSync(join(tmpdir(), "herdr-arranger-"));
	cleanups.push(async () => { rmSync(dir, { recursive: true, force: true }); });
	const calls: Array<{ program: string; args: readonly string[] }> = [];
	const panes = new Map([["t1", "p1"], ["bob-mini/t6", "bob-mini/p6"], ["bob-mini/t10", "bob-mini/p10"]]);
	const finished = new Set<string>();
	const labels = new Map<string, Record<string, string>>([
		["t1", {}],
		["bob-mini/t6", { "herdr.space": "sp1", "herdr.tab": "tb1" }],
		["bob-mini/t10", { "herdr.space": "sp1", "herdr.tab": "tb1", "omo.split.from": "t6", "omo.split.direction": "down", "omo.owner": "t6",
			...(options.ratio ? { "omo.split.ratio": options.ratio } : {}) }],
	]);
	let focus = options.focus ?? "p1";
	let failedKeep = false;
	const completePark = (terminal = "bob-mini/t10") => {
		panes.delete(terminal);
		Object.assign(labels.get(terminal) ?? {}, { "herdr.space": "", "herdr.tab": "" });
	};
	const completeKeep = (terminal = "bob-mini/t10") => {
		panes.set(terminal, `${terminal}-new-pane`);
		Object.assign(labels.get(terminal) ?? {}, { "herdr.space": "sp1", "herdr.tab": "tb1" });
		focus = `${terminal}-new-pane`;
	};
	const exec: CoreExec = async (program, args) => {
		calls.push({ program, args });
		if (program === "hc" && args[0] === "get") return JSON.stringify({ address: args[1], state: finished.has(args[1] ?? "") ? "finished" : "live", labels: labels.get(args[1] ?? "") ?? {} });
		if (program === "doc") return JSON.stringify({ spaces: [{ tabs: [{ root: {
			id: "column", type: "column", children: [...panes].filter(([t]) => t.startsWith("bob-mini/")).map(([terminal, id]) => ({
				id: id.slice("bob-mini/".length), type: "block", content: { terminal: terminal.slice("bob-mini/".length) },
			})),
		} }] }] });
		if (program === "app" && args[0] === "ls") {
			return JSON.stringify({ spaces: ["local", "bob-mini"].map((machine) => ({
				id: `${machine}/sp1`, tabs: [{ id: `${machine}/tb1`, terminals: [...panes]
					.filter(([t]) => t.includes("/") === (machine === "bob-mini")).map(([terminal, pane]) => ({ terminal, pane })) }],
			})) });
		}
		if (program === "app" && args[0] === "status") return JSON.stringify({ focused_pane: focus });
		if (program !== "app" || args[0] !== "do") throw new Error(`Unexpected command ${program} ${args.join(" ")}`);
		const params: unknown = JSON.parse(args[2] ?? "{}");
		if (!isRecord(params)) throw new Error("Invalid command params");
		switch (args[1]) {
			case "space.select":
				focus = "bob-mini/space";
				return "{}";
			case "pane.focus":
				if (typeof params.pane !== "string" || ![...panes.values()].includes(params.pane)) throw new Error("No such pane");
				focus = params.pane;
				return "{}";
			case "terminal.park":
				if (typeof params.terminal !== "string") throw new Error("No terminal to park");
				if (!options.deferred) completePark(params.terminal);
				return '{"pending":true}';
			case "terminal.keep":
				if (failedKeep) { failedKeep = false; return '{"error":"machine temporarily unavailable"}'; }
				if (panes.has(String(params.terminal))) throw new Error("Already owns a pane");
				if (!focus.startsWith("bob-mini/")) throw new Error("Wrong machine focused");
				if (typeof params.terminal !== "string") throw new Error("No terminal to keep");
				if (!options.deferred || (options.fallback && params.place === "tab")) completeKeep(params.terminal);
				return '{"pending":true}';
			case "layout.resize":
			case "space.rename":
				return "{}";
			default:
				throw new Error(`Unexpected mutation ${args[1]}`);
		}
	};
	const make = (extra: { hasApp?: () => boolean; lease?: () => boolean } = {}) => new RemotePaneArranger(dir, { exec, hasApp: () => true, lease: () => true, ...extra });
	const mutations = () => calls.filter((c) => c.program === "app" && c.args[0] === "do").map((c) => [c.args[1], JSON.parse(c.args[2] ?? "{}")]);
	return { dir, calls, panes, labels, finished, make, mutations, completePark, completeKeep, failKeep: () => { failedKeep = true; } };
}

test("remote arranger parks and keeps beside its anchor, sizes the split and restores focus", async () => {
	const f = arrangerFixture({ ratio: "0.64" });
	await f.make().tick();
	expect(f.mutations()).toEqual([
		["pane.focus", { pane: "bob-mini/p6" }],
		["terminal.park", { terminal: "bob-mini/t10" }],
		["pane.focus", { pane: "bob-mini/p6" }],
		["terminal.keep", { terminal: "bob-mini/t10", place: "down" }],
		["layout.resize", { id: "bob-mini/p6", weight: 1.28 }],
		["layout.resize", { id: "bob-mini/t10-new-pane", weight: 0.72 }],
		["pane.focus", { pane: "p1" }],
	]);
	expect(f.labels.get("bob-mini/t10")?.["herdr.tab"]).toBe("tb1");
	expect(f.calls.find((c) => c.program === "doc")?.args).toEqual(["herdr-app", "bob-mini"]);
	expect(f.panes.has("bob-mini/t10")).toBe(true);
	expect(readJson(join(f.dir, "herdr", "arranged.json"), {})).toEqual({ arranged: ["bob-mini/t10"] });
});

test("remote arranger names a space from its remote session's label once, then leaves hand renames alone", async () => {
	const f = arrangerFixture();
	Object.assign(f.labels.get("bob-mini/t6") ?? {}, { "omo.space.name": "Verify PRs 320 and 318" });
	await f.make().tick();
	expect(f.mutations().filter(([name]) => name === "space.rename")).toEqual([["space.rename", { id: "bob-mini/sp1", name: "Verify PRs 320 and 318" }]]);
	f.calls.length = 0;
	await f.make().tick();
	expect(f.mutations().some(([name]) => name === "space.rename")).toBe(false);
	expect(readJson<Record<string, { name?: string }>>(join(f.dir, "herdr", "space-names.json"), {})["bob-mini/t6"]?.name).toBe("Verify PRs 320 and 318");
});

test("remote arranger issues no mutations on a second tick or after recreation", async () => {
	const f = arrangerFixture();
	const arranger = f.make();
	await arranger.tick();
	f.calls.length = 0;
	await arranger.tick();
	await f.make().tick();
	expect(f.mutations()).toEqual([]);
	expect(f.calls.some((c) => c.args[0] === "get" && c.args[1] === "bob-mini/t10")).toBe(false);
});

test("remote arranger waits for observed park and keep completion across reloads", async () => {
	const f = arrangerFixture({ deferred: true, focus: "bob-mini/p10" });
	await f.make().tick();
	expect(f.mutations().filter(([name]) => name === "terminal.keep")).toEqual([]);
	f.calls.length = 0;
	await f.make().tick();
	expect(f.mutations().some(([name]) => name === "terminal.park" || name === "terminal.keep")).toBe(false);
	f.completePark();
	await f.make().tick();
	expect(f.mutations().filter(([name]) => name === "terminal.keep")).toHaveLength(1);
	expect(readJson<{ arranged?: string[] }>(join(f.dir, "herdr", "arranged.json"), {}).arranged).toEqual([]);
	f.completeKeep();
	f.calls.length = 0;
	await f.make().tick();
	expect(f.mutations()).toEqual([["pane.focus", { pane: "bob-mini/t10-new-pane" }]]);
	expect(readJson(join(f.dir, "herdr", "arranged.json"), {})).toEqual({ arranged: ["bob-mini/t10"] });
});

test("remote arranger leaves unlabeled terminals and anchors in other tabs alone", async () => {
	const f = arrangerFixture();
	f.labels.set("bob-mini/t10", {});
	await f.make().tick();
	expect(f.mutations()).toEqual([]);
	f.labels.set("bob-mini/t10", { "omo.split.from": "missing", "omo.split.direction": "right", "omo.owner": "missing" });
	await f.make().tick();
	expect(f.mutations()).toEqual([]);
	f.labels.set("bob-mini/t10", { "omo.split.from": "t1", "omo.split.direction": "right", "omo.owner": "t1" });
	await f.make().tick();
	expect(f.mutations()).toEqual([]);
});

test("remote arranger recovers an unconfirmed keep in a tab across reloads", async () => {
	const f = arrangerFixture({ deferred: true, fallback: true });
	// Given a parked terminal whose split keep never completes.
	await f.make().tick();
	f.completePark();
	await f.make().tick();
	// When the persisted move exhausts its five-tick budget, even across reloads.
	for (let i = 0; i < 4; i++) await f.make().tick();
	// Then a tab keep restores the terminal and releases the pending move.
	expect(f.mutations().filter(([name]) => name === "terminal.keep")).toEqual([
		["terminal.keep", { terminal: "bob-mini/t10", place: "down" }],
		["terminal.keep", { terminal: "bob-mini/t10", place: "tab" }],
	]);
	expect(f.panes.has("bob-mini/t10")).toBe(true);
	expect(readJson(join(f.dir, "herdr", "arranged.json"), {})).toEqual({ arranged: ["bob-mini/t10"] });
	expect(f.mutations().at(-1)).toEqual(["pane.focus", { pane: "p1" }]);
});

test("remote arranger recovers a parked terminal when its anchor disappears", async () => {
	const f = arrangerFixture({ deferred: true, fallback: true });
	// Given a completed park whose original anchor then closes.
	await f.make().tick();
	f.completePark();
	f.panes.delete("bob-mini/t6");
	// When the next tick cannot find that anchor.
	await f.make().tick();
	// Then the original remote space gets a tab, without depending on a surviving pane.
	expect(f.mutations()).toContainEqual(["space.select", { id: "bob-mini/sp1" }]);
	expect(f.mutations()).toContainEqual(["terminal.keep", { terminal: "bob-mini/t10", place: "tab" }]);
	expect(f.panes.has("bob-mini/t10")).toBe(true);
	expect(readJson(join(f.dir, "herdr", "arranged.json"), {})).toEqual({ arranged: ["bob-mini/t10"] });
});

test("remote arranger waits for a late park before confirming tab recovery", async () => {
	const f = arrangerFixture({ deferred: true, fallback: true });
	// Given a park reply that outlives the normal split budget.
	for (let i = 0; i < 6; i++) await f.make().tick();
	expect(readJson<{ pending?: { phase: string } }>(join(f.dir, "herdr", "arranged.json"), {}).pending?.phase).toBe("recover");
	expect(f.mutations().filter(([name]) => name === "terminal.keep")).toEqual([]);
	// When that delayed park finally removes the original pane.
	f.completePark();
	await f.make().tick();
	// Then recovery still runs, rather than leaving the late-parked terminal hidden.
	expect(f.mutations()).toContainEqual(["terminal.keep", { terminal: "bob-mini/t10", place: "tab" }]);
	expect(readJson(join(f.dir, "herdr", "arranged.json"), {})).toEqual({ arranged: ["bob-mini/t10"] });
});

test("remote arranger releases a pending move when its terminal finishes", async () => {
	const f = arrangerFixture({ deferred: true });
	// Given a terminal that finishes after being parked.
	await f.make().tick();
	f.completePark();
	f.finished.add("bob-mini/t10");
	f.calls.length = 0;
	// When a fresh arranger resumes that persisted move.
	await f.make().tick();
	// Then it neither keeps a dead terminal nor blocks subsequent moves.
	expect(f.mutations()).toEqual([]);
	expect(readJson(join(f.dir, "herdr", "arranged.json"), {})).toEqual({ arranged: [] });
});

test("remote arranger rejects malformed intent and foreign machine anchors", async () => {
	const f = arrangerFixture();
	for (const labels of [
		{ "omo.split.from": "t6", "omo.split.direction": "left", "omo.owner": "t6" },
		{ "omo.split.from": "t6", "omo.split.direction": "down", "omo.owner": "t7" },
		{ "omo.split.from": "other/t6", "omo.split.direction": "down", "omo.owner": "other/t6" },
	]) {
		f.labels.set("bob-mini/t10", labels);
		await f.make().tick();
	}
	expect(f.mutations()).toEqual([]);
});

test("remote arranger handles right splits and arranges anchors before descendants", async () => {
	const f = arrangerFixture();
	f.panes.delete("bob-mini/t10");
	f.panes.set("bob-mini/t11", "bob-mini/p11");
	f.panes.set("bob-mini/t10", "bob-mini/p10");
	f.labels.set("bob-mini/t11", { "omo.split.from": "t10", "omo.split.direction": "down", "omo.owner": "t10" });
	f.labels.set("bob-mini/t10", { "omo.split.from": "bob-mini/t6", "omo.split.direction": "right", "omo.owner": "bob-mini/t6" });
	const arranger = f.make();
	await arranger.tick();
	await arranger.tick();
	expect(f.mutations().filter(([name]) => name === "terminal.keep")).toEqual([
		["terminal.keep", { terminal: "bob-mini/t10", place: "right" }],
		["terminal.keep", { terminal: "bob-mini/t11", place: "down" }],
	]);
});

test("remote arranger restores focus on keep errors and resumes the parked terminal", async () => {
	const f = arrangerFixture();
	f.failKeep();
	await expect(f.make().tick()).rejects.toThrow("machine temporarily unavailable");
	expect(f.mutations().at(-1)).toEqual(["pane.focus", { pane: "p1" }]);
	expect(f.panes.has("bob-mini/t10")).toBe(false);
	f.calls.length = 0;
	await f.make().tick();
	expect(f.mutations().filter(([name]) => name === "terminal.park")).toEqual([]);
	expect(f.panes.has("bob-mini/t10")).toBe(true);
});

test("remote arranger does nothing without the app or when another process owns the lease", async () => {
	const f = arrangerFixture();
	await f.make({ hasApp: () => false }).tick();
	await f.make({ lease: () => false }).tick();
	expect(f.calls).toEqual([]);
});

test("remote arranger serializes overlapping ticks", async () => {
	const f = arrangerFixture();
	const arranger = f.make();
	const first = arranger.tick();
	const second = arranger.tick();
	expect(first).toBe(second);
	await first;
	expect(f.mutations().filter(([name]) => name === "terminal.park")).toHaveLength(1);
});
