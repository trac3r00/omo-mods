import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import controlModule from "../src/modules/control/index.ts";
import { formatRemaining, formatWallClock, parseDuration } from "../src/modules/control/duration.ts";
import { PauseGate, RESUME_NUDGE } from "../src/modules/control/pause-gate.ts";
import { isDue, readTimer, renderTimer, timerPath, writeTimer } from "../src/modules/control/timer.ts";

describe("parseDuration", () => {
	test.each<[string, number]>([
		["90s", 90_000],
		["25m", 1_500_000],
		["25", 1_500_000],
		["1h30m", 5_400_000],
		["2 hours", 7_200_000],
		["1d 4h", 100_800_000],
		["3w", 1_814_400_000],
		["1.5h", 5_400_000],
	])("%s", (input, ms) => {
		expect(parseDuration(input)).toBe(ms);
	});

	test.each<[string, string]>([
		["soon", "can't read"],
		["5x", "unknown unit"],
		["0s", "too short"],
		["9w", "too long"],
		["10m later", "can't read"],
	])("rejects %s with a clear message", (input, message) => {
		expect(() => parseDuration(input)).toThrow(message);
	});

	test("names the day when the stop time is not today", () => {
		const now = new Date(2026, 8, 23, 23, 0).getTime();
		expect(formatWallClock(now + 30 * 60_000, now)).not.toMatch(/[A-Z][a-z]{2}/);
		expect(formatWallClock(now + 2 * 3_600_000, now)).toMatch(/[A-Z][a-z]{2}/);
	});

	test("formats the remaining time as a clock", () => {
		expect(formatRemaining(3_723_000)).toBe("01:02:03");
		expect(formatRemaining(90_061_000)).toBe("1d 01:01:01");
		expect(formatRemaining(-5)).toBe("00:00:00");
	});
});

describe("PauseGate", () => {
	test("pause holds automated inputs and replays them on resume", () => {
		const gate = new PauseGate();
		gate.pause(true);
		expect(gate.decide("extension", { text: "goal: continue" })).toEqual({ kind: "hold" });
		expect(gate.heldCount).toBe(1);
		expect(gate.blockAgentStart()).toBe(true);
		expect(gate.resume()).toEqual([{ text: "goal: continue" }]);
		expect(gate.mode).toBe("running");
	});

	test("an interrupted run with nothing held gets a continue nudge; an idle pause does not", () => {
		const busy = new PauseGate();
		busy.pause(true);
		expect(busy.resume()).toEqual([{ text: RESUME_NUDGE }]);
		const idle = new PauseGate();
		idle.pause(false);
		expect(idle.resume()).toEqual([]);
	});

	test("a run blocked while paused counts as interrupted, so resume nudges it", () => {
		const gate = new PauseGate();
		gate.pause(false);
		expect(gate.blockAgentStart()).toBe(true);
		expect(gate.resume()).toEqual([{ text: RESUME_NUDGE }]);
		expect(gate.blockAgentStart()).toBe(false);
	});

	test("stop drops automated inputs and replays nothing", () => {
		const gate = new PauseGate();
		gate.stop();
		expect(gate.decide("extension", { text: "loop" })).toEqual({ kind: "drop" });
		expect(gate.resume()).toEqual([]);
	});

	test("typing resumes; slash commands pass without resuming", () => {
		const gate = new PauseGate();
		gate.pause(false);
		expect(gate.decide("interactive", { text: "/timer 5m" })).toEqual({ kind: "pass" });
		expect(gate.mode).toBe("paused");
		expect(gate.decide("interactive", { text: "carry on" })).toEqual({ kind: "resume-then-pass" });
	});
});

describe("timer", () => {
	test("is due once, after its deadline", () => {
		const state = { sessionId: "s", pid: 1, startedAt: 0, deadline: 1_000, action: "stop" as const };
		expect(isDue(state, 999)).toBe(false);
		expect(isDue(state, 1_000)).toBe(true);
		expect(isDue({ ...state, firedAt: 1_000 }, 5_000)).toBe(false);
	});

	test("renders within the pane width and says what happens when it ends", () => {
		const lines = renderTimer({ sessionId: "s", pid: 1, startedAt: 0, deadline: 600_000, action: "pause" }, 300_000, 40).map((l) => l.replace(/\x1b\[[0-9;]*m/g, ""));
		expect(lines.join("\n")).toContain("00:05:00");
		expect(lines.join("\n")).toContain("OmO pauses at");
		expect(lines.every((l) => [...l].length <= 60)).toBe(true);
	});
});

type Handler = (event: unknown, ctx: unknown) => Promise<unknown>;
type Command = { handler: (args: string, ctx: unknown) => Promise<void> };

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function harness(mode = "print") {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-ext-control-"));
	dirs.push(agentDir);
	const handlers = new Map<string, Handler>();
	const commands = new Map<string, Command>();
	const sent: Array<{ text: string; deliverAs?: string }> = [];
	let onSend: (() => void) | undefined;
	const nextSend = (): Promise<void> =>
		new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error("no message was sent within 1s")), 1_000);
			onSend = () => {
				clearTimeout(timer);
				resolve();
			};
		});
	const pi = {
		on: (name: string, fn: Handler) => handlers.set(name, fn),
		registerCommand: (name: string, command: Command) => commands.set(name, command),
		sendUserMessage: (text: string, options?: { deliverAs?: string }) => {
			sent.push({ text, ...(options?.deliverAs ? { deliverAs: options.deliverAs } : {}) });
			onSend?.();
		},
	};
	const env = process.env.HERDR_ENV;
	delete process.env.HERDR_ENV;
	controlModule(pi as never, new Hub(0));
	let idle = false;
	const aborts: string[] = [];
	const notices: string[] = [];
	const ctx = {
		agentDir,
		mode,
		hasUI: true,
		isIdle: () => idle,
		abort: (source: string) => aborts.push(source),
		sessionManager: { getSessionId: () => "session-1" },
		ui: { notify: (m: string) => notices.push(m), setStatus: () => undefined },
	};
	const restore = () => (env === undefined ? delete process.env.HERDR_ENV : (process.env.HERDR_ENV = env));
	return {
		agentDir,
		sent,
		nextSend,
		aborts,
		notices,
		setIdle: (value: boolean) => (idle = value),
		command: async (name: string, args = "") => {
			await commands.get(name)?.handler(args, ctx);
		},
		input: (source: string, text: string) => handlers.get("input")?.({ type: "input", source, text }, ctx),
		start: () => handlers.get("session_start")?.({ type: "session_start" }, ctx),
		agentStart: () => handlers.get("before_agent_start")?.({}, ctx),
		turnStart: () => handlers.get("turn_start")?.({}, ctx),
		shutdown: () => handlers.get("session_shutdown")?.({}, ctx),
		restore,
	};
}

describe("control commands", () => {

	test("/pause aborts, holds automation, blocks new runs; /pause again replays", async () => {
		const h = harness();
		await h.start();
		await h.command("pause");
		expect(h.aborts).toEqual(["user"]);
		expect(await h.input("extension", "goal continuation")).toEqual({ action: "handled" });
		await h.agentStart();
		await h.turnStart();
		expect(h.aborts).toEqual(["user", "system", "system"]);
		h.setIdle(true);
		await h.command("pause");
		expect(h.sent).toEqual([{ text: "goal continuation" }]);
		h.restore();
	});


	test("typing while paused resumes and replays held automation after the typed message", async () => {
		const h = harness();
		await h.start();
		await h.command("pause");
		await h.input("extension", "goal continuation");
		const replayed = h.nextSend();
		expect(await h.input("interactive", "actually, do this first")).toEqual({ action: "continue" });
		await replayed;
		expect(h.sent).toEqual([{ text: "goal continuation", deliverAs: "followUp" }]);
		h.restore();
	});

	test("/timer writes a deadline this session owns, and a due timer stops the session on start-up check", async () => {
		const h = harness("tui");
		await h.start();
		await h.command("timer", "25m");
		const path = timerPath(join(h.agentDir, "omo-extension"));
		const timer = readTimer(path);
		expect(timer?.action).toBe("stop");
		expect((timer?.deadline ?? 0) - (timer?.startedAt ?? 0)).toBe(1_500_000);
		await h.command("timer", "nonsense");
		expect(h.notices.at(-1)).toContain("can't read");

		await h.shutdown();
		if (!timer) throw new Error("timer missing");
		writeTimer(path, { ...timer, deadline: Date.now() - 1 });
		await h.start();
		expect(readTimer(path)?.firedAt).toBeNumber();
		expect(h.notices.at(-1)).toContain("Timer finished");
		expect(await h.input("extension", "auto")).toEqual({ action: "handled" });
		await h.command("timer", "off");
		expect(readTimer(path)).toBeUndefined();
		await h.shutdown();
		h.restore();
	});
});
