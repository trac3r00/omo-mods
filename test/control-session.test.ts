import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { Hub } from "../src/hub/hub.ts";
import controlModule from "../src/modules/control/index.ts";
import * as laptop from "../src/modules/control/laptop.ts";
import * as timers from "../src/shared/timers.ts";
import { readTimer, timerPath, writeTimer } from "../src/modules/control/timer.ts";
import * as herdr from "../src/shared/herdr.ts";
import * as data from "../src/shared/data.ts";
import { publishAutomations } from "../src/modules/dashboard/automations.ts";
import { join } from "node:path";
import { extensionDataDir } from "../src/shared/paths.ts";
import { useTempDir } from "./tmp.ts";

const box = useTempDir("control-session-");
afterEach(() => mock.restore());

async function fixture() {
	spyOn(herdr, "inHerdr").mockReturnValue(false);
	spyOn(herdr, "ownPaneId").mockReturnValue(undefined);
	const agentDir = box();
	const dataDir = extensionDataDir(agentDir);
	let now = Date.now();
	spyOn(Date, "now").mockImplementation(() => now);
	let tick: () => Promise<void> = async () => { throw new Error("No ticker"); };
	const sent: string[] = [];
	const notices: string[] = [];
	const ctx = {
		agentDir, cwd: agentDir, mode: "tui", hasUI: true, isIdle: () => true, abort: () => {},
		sessionManager: { getSessionId: () => "B" },
		ui: { notify: (text: string) => notices.push(text), setStatus: () => {} },
	} as unknown as ExtensionContext;
	type Handler = (event: unknown, ctx: ExtensionContext) => unknown;
	const handlers = new Map<string, Handler[]>();
	const pi = {
		on: (name: string, fn: Handler) => handlers.set(name, [...handlers.get(name) ?? [], fn]),
		registerCommand: (name: string, command: { handler: Handler }) => handlers.set(name, [command.handler]),
		sendUserMessage: (text: string) => sent.push(text),
	} as unknown as ExtensionAPI;
	controlModule(pi, new Hub(0), {
		now: () => now, interval: (fn) => { tick = fn; return () => {}; }, power: async () => undefined,
	});
	const emit = async (name: string, event: unknown = {}) => {
		for (const fn of handlers.get(name) ?? []) await fn(event, ctx);
	};
	await emit("session_start");
	return { dataDir, sent, notices, emit, advance: async (ms: number) => { now += ms; await tick(); } };
}

test.each(["off", "cancel", "2m"])("/timer %s preserves another session's timer", async (args) => {
	const f = await fixture();
	const path = timerPath(f.dataDir);
	const timer = { sessionId: "A", startedAt: 10, deadline: 500, pid: 42, action: "pause" as const };
	writeTimer(path, timer);
	const heartbeat = join(f.dataDir, "control/watchdog/A.json");
	data.writeJsonAtomic(heartbeat, { minutes: 5, updatedAt: Date.now() });
	await f.emit("timer", args);
	expect(readTimer(path)).toEqual(timer);
	expect(f.notices.at(-1)).toContain("another session");
	await f.advance(61_000);
	await f.emit("timer", args);
	expect(readTimer(path)?.sessionId).toBe(args === "2m" ? "B" : undefined);
});

test("aborted recovery does not retry DNS", async () => {
	const session = new AbortController();
	let probes = 0;
	const probe = async () => {
		if (++probes === 1) throw new Error("offline");
	};
	const ready = await laptop.waitForNetwork(120_000, probe, async () => session.abort(), session.signal);
	expect({ probes, ready }).toEqual({ probes: 1, ready: false });
});

test("idle tick writes one watchdog heartbeat and no unchanged ledger", async () => {
	const f = await fixture();
	const writes = spyOn(data, "writeJsonAtomic");
	await f.advance(5_000);
	expect(writes.mock.calls.map(([path]) => path.slice(f.dataDir.length))).toEqual([join("/", "control", "watchdog", "B.json")]);
	await f.emit("timer", "2m");
	const ledger = join(f.dataDir, "control/automations/B.json");
	expect(data.readJson(ledger, [])).toMatchObject([{ kind: "timer", state: "waiting" }]);
});

test("unchanged panel snapshot still renews its heartbeat", () => {
	const agentDir = box();
	const scope = { agentDir, dataDir: extensionDataDir(agentDir), sessionId: "B", pane: "p1" };
	const path = join(scope.dataDir, "dashboard/automations/p1.json");
	publishAutomations(scope, 1);
	publishAutomations(scope, 5_001);
	expect(data.readJson(path, {})).toMatchObject({ updatedAt: 1 });
	publishAutomations(scope, 30_001);
	expect(data.readJson(path, {})).toMatchObject({ updatedAt: 30_001 });
});

test.each(["wake", "replay", "stall"])("reload cancels queued %s and blocks late delivery", async (kind) => {
	const f = await fixture();
	const ready = Promise.withResolvers<boolean>();
	spyOn(laptop, "waitForNetwork").mockReturnValue(ready.promise);
	const pending = new Map<string, () => unknown>();
	const handle = { unref() {} } as unknown as ReturnType<typeof setTimeout>;
	spyOn(timers, "safeTimeout").mockImplementation((name, fn) => { pending.set(name, fn); return handle; });
	const clear = spyOn(globalThis, "clearTimeout").mockImplementation(() => {});
	if (kind === "replay") {
		await f.emit("pause", "");
		await f.emit("input", { source: "extension", text: "held" });
		await f.emit("input", { source: "interactive", text: "resume" });
	} else {
		if (kind === "stall") {
			await f.emit("watchdog", "1m retry");
			await f.emit("agent_start");
		}
		await f.advance(61_000);
		if (kind === "wake") await f.emit("message_end", { message: { role: "assistant", stopReason: "error", errorMessage: "network error" } });
		await f.emit("agent_end");
	}
	const run = pending.get(kind === "wake" ? "wake recovery" : kind === "stall" ? "stall retry" : "replay held input");
	if (!run) throw new Error("Missing queued callback");
	const started = kind === "wake" ? run() : undefined;
	await f.emit("session_shutdown", { reason: "reload" });
	await f.emit("session_start");
	ready.resolve(true);
	if (kind === "wake") await started;
	else await run();
	expect(f.sent).toEqual([]);
	if (kind !== "wake") expect(clear).toHaveBeenCalledWith(handle);
});
