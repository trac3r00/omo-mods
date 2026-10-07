import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AutoSizer, SIZER_QUIET_MS } from "../src/modules/dashboard/autosize.ts";
import { readDashboardConfig as readBottomRowConfig, stripPaneSpec, writeDashboardConfig as writeBottomRowConfig, writeOwner, writeSlots, readSlots, slotsPath } from "../src/modules/dashboard/config.ts";
import { writeHud } from "../src/modules/dashboard/hud.ts";
import { applyEntry, emptyView, LOG_CHUNK_BYTES, SessionLogFollower } from "../src/modules/dashboard/log.ts";
import { ORPHAN_GRACE_MS, leaveWhenOwnerGone } from "../src/modules/dashboard/teardown.ts";
import { agentPaneRenderer, clockPaneRenderer, fileStamp, LIVENESS_MS, mtimeCache, paneAlive, PANE_ANIMATING_MS, PANE_IDLE_MS, rosterPaneRenderer, sessionPaneRenderer, Subagents } from "../src/modules/dashboard/watch.ts";
import { Herdr } from "../src/shared/herdr.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function box(): string {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-perf-"));
	dirs.push(dir);
	return dir;
}

const line = (value: unknown): string => `${JSON.stringify(value)}\n`;
const assistant = (model: string, input = 10): string =>
	line({ type: "message", message: { role: "assistant", model, content: [{ type: "text", text: "hello 안녕 🚀" }], usage: { input, cacheRead: 30, cacheWrite: 0, output: 4, cost: { total: 0.01 } } } });
const toolResult = (id: string, text: string): string => line({ type: "message", message: { role: "toolResult", toolCallId: id, toolName: "bash", isError: false, content: [{ type: "text", text }] } });
const todoState = (done: number): string => line({ type: "custom", customType: "senpi.todo-state", data: { schema: "v2", phases: [{ name: "P", tasks: [{ content: `t${done}`, status: "in_progress" }, { content: "u", status: "pending" }] }] } });

const QUOTA = { providers: [], api: [] };
const NOW = Date.parse("2026-09-27T12:00:00Z");

function fixture() {
	const root = box();
	const dataDir = join(root, "data");
	const taskDir = join(root, "tasks");
	const sessionsDir = join(root, "sessions");
	mkdirSync(taskDir, { recursive: true });
	mkdirSync(join(sessionsDir, "proj"), { recursive: true });
	let now = NOW;
	const record = (status: string): void => {
		writeFileSync(join(taskDir, "mine.json"), JSON.stringify({ task_id: "mine", name: "mine", task_summary: "do mine", status, updated_at: new Date(now).toISOString(), parent_session_id: "owner-session", root_session_id: "owner-session", child_session_id: "child-1" }));
		mkdirSync(join(root, "children", "mine", "sessions", "mine"), { recursive: true });
		writeFileSync(join(root, "children", "mine", "sessions", "mine", "2026_child-1.jsonl"), assistant("child-model"));
	};
	record("running");
	writeFileSync(join(sessionsDir, "proj", "2026_owner-session.jsonl"), todoState(1) + assistant("claude-opus-5-5"));
	writeOwner(dataDir, "w1:p1", { sessionId: "owner-session", pid: process.pid, updatedAt: now });
	const base = { dataDir, ownerPane: "w1:p1", sessionsDir, taskDir, quota: () => QUOTA, now: () => now, run: async () => "{}" };
	return { base, dataDir, taskDir, record, advance: (ms: number) => (now += ms), root };
}

describe("frame intervals by view", () => {
	test("todo, stats, quota, strip and clock views wait a second between frames", () => {
		const { base } = fixture();
		for (const part of ["strip", "todo", "stats", "quota"] as const) {
			const pane = sessionPaneRenderer({ ...base, rows: () => 12 }, part);
			pane.render(80, 0);
			expect(pane.intervalMs?.()).toBe(PANE_IDLE_MS);
		}
		const clock = clockPaneRenderer({ ...base, rows: () => 3 });
		clock.render(60, 0);
		expect(clock.intervalMs?.()).toBe(PANE_IDLE_MS);
		expect(PANE_IDLE_MS).toBe(1_000);
	});

	test("the roster is quick only while a running agent's spinner is on screen", () => {
		const { base, record, advance } = fixture();
		const roster = rosterPaneRenderer({ ...base, rows: () => 12 });
		roster.render(80, 0);
		expect(roster.intervalMs?.()).toBe(PANE_ANIMATING_MS);
		record("completed");
		advance(2_000);
		roster.render(80, 1);
		expect(roster.intervalMs?.()).toBe(PANE_IDLE_MS);
	});

	test("a subagent's pane is quick only while its task runs", () => {
		const { base, dataDir, record, advance } = fixture();
		writeSlots(dataDir, "w1:p1", [{ paneId: "w1:p9", assignedAt: 0, taskId: "mine" }]);
		const pane = agentPaneRenderer({ ...base, rows: () => 12, selfPane: "w1:p9" });
		pane.render(80, 0);
		expect(pane.intervalMs?.()).toBe(PANE_ANIMATING_MS);
		record("completed");
		advance(2_000);
		pane.render(80, 1);
		expect(pane.intervalMs?.()).toBe(PANE_IDLE_MS);
	});
});

describe("mtime caches", () => {
	test("a file is read once until its stamp moves, and a missing file is a stable stamp", () => {
		const path = join(box(), "doc.json");
		let reads = 0;
		const cached = mtimeCache((file) => {
			reads++;
			return readFileSync(file, "utf8");
		});
		expect(fileStamp(path)).toBe("missing");
		writeFileSync(path, "one");
		expect(cached(path)).toBe("one");
		expect(cached(path)).toBe("one");
		expect(reads).toBe(1);
		writeFileSync(path, "three");
		expect(cached(path)).toBe("three");
		expect(reads).toBe(2);
	});

	test("agent slots written atomically are picked up by the cached reader and not re-read otherwise", () => {
		const dataDir = box();
		let reads = 0;
		const cached = mtimeCache(() => {
			reads++;
			return readSlots(dataDir, "w1:p1");
		});
		const path = slotsPath(dataDir, "w1:p1");
		expect(cached(path)).toEqual([]);
		writeSlots(dataDir, "w1:p1", [{ paneId: "w1:p5", assignedAt: 1, taskId: "a" }]);
		expect(cached(path).map((slot) => slot.taskId)).toEqual(["a"]);
		expect(cached(path).map((slot) => slot.taskId)).toEqual(["a"]);
		expect(reads).toBe(2);
		writeSlots(dataDir, "w1:p1", [{ paneId: "w1:p5", assignedAt: 1, taskId: "b" }]);
		expect(cached(path).map((slot) => slot.taskId)).toEqual(["b"]);
		expect(reads).toBe(3);
	});
});

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe("Herdr call back-off", () => {
	test("pane liveness asks Herdr once per liveness interval", async () => {
		const dir = box();
		const statePath = join(dir, "pane.json");
		writeFileSync(statePath, JSON.stringify({ owners: { "w1:p1": { paneId: "w1:p5", openedAt: 0 } } }));
		let asked = 0;
		const run = async (args: string[]): Promise<string> => {
			if (args[0] === "pane" && args[1] === "get") asked++;
			return JSON.stringify({ result: { pane: { pane_id: "w1:p5" } } });
		};
		let now = 0;
		const alive = paneAlive({ dataDir: dir, ownerPane: "w1:p1", sessionsDir: dir, quota: () => QUOTA, run }, statePath, () => now);
		expect(alive()).toBe(false);
		await flush();
		expect(alive()).toBe(true);
		now = LIVENESS_MS - 1;
		alive();
		await flush();
		expect(asked).toBe(1);
		now = LIVENESS_MS;
		alive();
		await flush();
		expect(asked).toBe(2);
	});

	function layoutHerdr() {
		const widths = new Map<string, number>([["w1:p1", 200], ["w1:p5", 80]]);
		let layouts = 0;
		const run = async (args: string[]): Promise<string> => {
			if (args[0] === "pane" && args[1] === "layout") {
				layouts++;
				return JSON.stringify({ result: { layout: { area: { width: 200, height: 40 }, panes: [...widths].map(([pane_id, width]) => ({ pane_id, rect: { width, height: 40 } })) } } });
			}
			if (args[0] === "pane" && args[1] === "resize") {
				const amount = Number(args[args.indexOf("--amount") + 1]);
				widths.set("w1:p5", (widths.get("w1:p5") ?? 0) + (args.includes("right") ? -1 : 1) * Math.round(amount * 200));
			}
			return "{}";
		};
		return { herdr: new Herdr(run, "w1:p5"), layouts: () => layouts };
	}

	test("the sizer stops asking after two identical results until a resize, a new wanted size or the quiet period", async () => {
		const fake = layoutHerdr();
		const sizer = new AutoSizer(fake.herdr, "w1:p5", "width", 3_000);
		const want = (): number => 60;
		await sizer.tick(0, want);
		await sizer.tick(3_000, want);
		await sizer.tick(6_000, want);
		const settled = fake.layouts();
		for (const at of [9_000, 12_000, 20_000, 35_999]) await sizer.tick(at, want);
		expect(fake.layouts()).toBe(settled);
		await sizer.tick(6_000 + SIZER_QUIET_MS, want);
		expect(fake.layouts()).toBe(settled + 1);
		await sizer.tick(60_000, want);
		expect(fake.layouts()).toBe(settled + 1);
		sizer.wake();
		await sizer.tick(63_000, want);
		expect(fake.layouts()).toBe(settled + 2);
		await sizer.tick(66_000, () => 50);
		expect(fake.layouts()).toBeGreaterThan(settled + 2);
	});
});

describe("chunked session log follower", () => {
	function synthetic(): string {
		let text = "";
		for (let i = 0; i < 60; i++) {
			text += todoState(i) + assistant(i % 2 ? "claude-opus-5-5" : "other-model", 10 + i) + toolResult(`t${i}`, `결과 🚀 ${"é".repeat(i)}`) + "not json\n";
		}
		return text;
	}
	const expected = (text: string) => {
		const view = emptyView();
		for (const row of text.split("\n")) {
			if (!row.trim()) continue;
			try {
				applyEntry(view, JSON.parse(row));
			} catch {
				// torn or non-JSON rows are skipped, as the follower does
			}
		}
		return view;
	};

	test("any chunk size, including ones that split multi-byte characters, folds the same state", () => {
		const path = join(box(), "s.jsonl");
		const text = synthetic();
		writeFileSync(path, text);
		const whole = expected(text);
		for (const chunk of [1, 7, 4096, LOG_CHUNK_BYTES]) expect(new SessionLogFollower(path, chunk).refresh()).toEqual(whole);
		const follower = new SessionLogFollower(path, 13);
		follower.refresh();
		const more = todoState(99) + assistant("late-model", 5);
		appendFileSync(path, more.slice(0, 20));
		follower.refresh();
		appendFileSync(path, more.slice(20));
		expect(follower.refresh()).toEqual(expected(text + more));
	});

	test("a 50 MB log folds identically while reading at most one 4 MB chunk at a time", () => {
		const path = join(box(), "big.jsonl");
		const block = Array.from({ length: 250 }, (_, i) => toolResult(`b${i}`, "x".repeat(4_000))).join("");
		const heads = todoState(7) + assistant("claude-opus-5-5", 42);
		writeFileSync(path, heads);
		while (readFileSync(path).length < 50 * 1024 * 1024) appendFileSync(path, block + assistant("claude-opus-5-5", 5));
		appendFileSync(path, todoState(8));
		const allocated: number[] = [];
		const unsafe = Buffer.allocUnsafe.bind(Buffer);
		const alloc = Buffer.alloc.bind(Buffer);
		const spies = [
			spyOn(Buffer, "allocUnsafe").mockImplementation((size: number) => (allocated.push(size), unsafe(size))),
			spyOn(Buffer, "alloc").mockImplementation(((size: number, ...rest: unknown[]) => (allocated.push(size), (alloc as (...args: unknown[]) => Buffer)(size, ...rest))) as typeof Buffer.alloc),
		];
		let view;
		try {
			view = new SessionLogFollower(path).refresh();
		} finally {
			for (const spy of spies) spy.mockRestore();
		}
		expect(Math.max(...allocated)).toBeLessThanOrEqual(LOG_CHUNK_BYTES);
		expect(view).toEqual(expected(readFileSync(path, "utf8")));
		expect(view.todos[0]?.tasks[0]?.content).toBe("t8");
	});
});

describe("orphaned pane exit", () => {
	test("a pane whose owner pointer stays missing leaves after the grace period, and a pointer that appears resets it", async () => {
		const dataDir = box();
		const calls: string[][] = [];
		const herdr = new Herdr(async (args) => (calls.push(args), "{}"), "w1:p1");
		let now = 0;
		const leave = leaveWhenOwnerGone({ dataDir, ownerPane: "w1:p1", selfPane: "w1:p7", herdr, now: () => now, alive: (pid) => pid === 222 });
		expect(await leave()).toBe(false);
		now = 2_000;
		expect(await leave()).toBe(false);
		now = ORPHAN_GRACE_MS - 1_000;
		expect(await leave()).toBe(false);
		writeOwner(dataDir, "w1:p1", { sessionId: "s", pid: 222, updatedAt: now });
		now = ORPHAN_GRACE_MS;
		expect(await leave()).toBe(false);
		rmSync(join(dataDir, "dashboard"), { recursive: true, force: true });
		now = ORPHAN_GRACE_MS + 1_000;
		expect(await leave()).toBe(false);
		now = ORPHAN_GRACE_MS * 2 + 1_000;
		expect(await leave()).toBe(true);
		expect(calls.some((call) => call[1] === "close" && call.includes("w1:p7"))).toBe(true);
	});
});

describe("clock model source", () => {
	test("the HUD's model is shown without following the session log; the log is the fallback", () => {
		const { base, dataDir } = fixture();
		const clock = (): string => clockPaneRenderer({ ...base, rows: () => 5 }).render(60, 0).join("\n");
		expect(clock()).toContain("claude-opus-5-5");
		writeHud(dataDir, "w1:p1", { statuses: {}, updatedAt: NOW, model: "hud-model" });
		const text = clock();
		expect(text).toContain("hud-model");
		expect(text).not.toContain("claude-opus-5-5");
	});
});

describe("subagent followers", () => {
	test("a task that is no longer listed stops being followed", () => {
		const { base, taskDir } = fixture();
		const subagents = new Subagents(base);
		expect(subagents.of("owner-session", NOW).map((task) => task.id)).toEqual(["mine"]);
		expect(subagents.following).toBe(1);
		rmSync(join(taskDir, "mine.json"));
		expect(subagents.of("owner-session", NOW)).toEqual([]);
		expect(subagents.following).toBe(0);
	});
});

test("the bottom row is one pane by default and three on request", () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-bottom-row-"));
	try {
		expect(readBottomRowConfig(dir).bottomRow).toBe("one");
		expect(writeBottomRowConfig(dir, { bottomRow: "three" }).bottomRow).toBe("three");
		expect(readBottomRowConfig(dir).bottomRow).toBe("three");
		expect(stripPaneSpec("w1:p1", 12).command).toContain("session");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a credit bar is drawn only when the provider reports spend against it", async () => {
	const { creditShare } = await import("../src/modules/dashboard/render.ts");
	expect(creditShare({ kind: "api-balance", enabled: true, usable: true, balance: 9.55, currency: "USD" })).toBeUndefined();
	expect(creditShare({ kind: "api-balance", enabled: true, usable: true, balance: 5, used: 0, currency: "USD" })?.percent).toBe(0);
	expect(Math.round(creditShare({ kind: "api-balance", enabled: true, usable: true, balance: 16.69, used: 263.31, limit: 280, currency: "USD" })?.percent ?? 0)).toBe(94);
});
