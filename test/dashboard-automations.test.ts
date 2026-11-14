import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import controlModule from "../src/modules/control/index.ts";
import { isDue, readTimer, timerPath, writeTimer } from "../src/modules/control/timer.ts";
import { addAutomation, automationIntent, automationItems, cancelAutomation, finishAutomation, parseAutomationRequest, publishAutomations, type AutomationScope } from "../src/modules/dashboard/automations.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function box(): string {
	const root = mkdtempSync(join(tmpdir(), "dashboard-automations-"));
	roots.push(root);
	return root;
}
const NOW = new Date(2026, 10, 2, 9, 0, 0).getTime();
function scope(): AutomationScope {
	const agentDir = box();
	return { agentDir, dataDir: join(agentDir, "omo-mods"), sessionId: "main", pane: "pane/unsafe" };
}

test.each([
	["please stop the session after 15 minutes", "stop", 15],
	["pause after 2 hours", "pause", 120],
	["handoff in 30 min", "handoff", 30],
	["15분 후에 세션 멈춰", "stop", 15],
	["2시간 뒤에 일시 정지해줘", "pause", 120],
	["10분 후 핸드오프 해줘", "handoff", 10],
] as const)("chat automation detects %s", (text, kind, minutes) => {
	expect(automationIntent(text, NOW)).toEqual({ kind, dueAt: NOW + minutes * 60_000 });
});

test("wall-clock automations use local time and roll past times to tomorrow", () => {
	expect(automationIntent("stop at 09:30", NOW)).toEqual({ kind: "stop", dueAt: new Date(2026, 10, 2, 9, 30).getTime() });
	expect(automationIntent("08:30에 세션 종료해줘", NOW)).toEqual({ kind: "stop", dueAt: new Date(2026, 10, 3, 8, 30).getTime() });
	expect(automationIntent("please provide a handoff", NOW)).toEqual({ kind: "handoff", dueAt: NOW });
});

test.each([
	"don't stop after 15 minutes", "do not pause in 2 hours", "15분 후에 멈추지 마",
	"How can I stop after 15 minutes?", "example: stop in 2 hours", "`stop after 15 min`",
	"stop at 25:00", "pause after 0 minutes", "stop after 999999999 hours", "the job has stopped",
	"Spawn a subagent, then reply ready and stop. Do not edit files.",
])("chat detector leaves non-actions untouched: %s", (text) => { expect(automationIntent(text, NOW)).toBeUndefined(); });

test("chat detector reads each sentence, so another sentence's negation or a relay wrapper does not hide a request", () => {
	const relayed = '<hc from="t22t">Please stop the session after 15 minutes. Also spawn one subagent. Do not edit files.</hc>';
	expect(automationIntent(relayed, NOW)).toEqual({ kind: "stop", dueAt: NOW + 15 * 60_000 });
	expect(automationIntent("15분 후에 세션 멈춰줘. 파일은 수정하지 마", NOW)).toEqual({ kind: "stop", dueAt: NOW + 15 * 60_000 });
});

test("automation queue reuses the control timer, fires once, cancels and preserves existing timers", async () => {
	const s = scope();
	const notices: string[] = [];
	writeTimer(timerPath(s.dataDir), { sessionId: s.sessionId, pid: process.pid, startedAt: NOW - 1, deadline: NOW + 180_000, action: "pause" });
	addAutomation(s, "stop", NOW + 60_000, "chat", "Stop session", NOW, (text) => notices.push(text));
	addAutomation(s, "handoff", NOW + 120_000, "panel", undefined, NOW + 1, (text) => notices.push(text));
	const timer = readTimer(timerPath(s.dataDir));
	if (!timer) throw new Error("Missing control timer");
	expect(timer.action).toBe("stop");
	expect(timer.deadline).toBe(NOW + 60_000);
	expect(isDue(timer, NOW + 59_999)).toBe(false);
	writeTimer(timerPath(s.dataDir), { ...timer, firedAt: NOW + 60_000 });
	finishAutomation(s, timer, NOW + 60_000);
	expect(automationItems(s).find((item) => item.id === timer.automationId)?.state).toBe("fired");
	expect(readTimer(timerPath(s.dataDir))?.action).toBe("handoff");
	const handoff = automationItems(s).find((item) => item.kind === "handoff");
	if (!handoff) throw new Error("Missing handoff");
	await cancelAutomation(s, handoff.id, async () => { throw new Error("Not a schedule"); }, NOW + 60_001);
	expect(readTimer(timerPath(s.dataDir))?.action).toBe("pause");
	expect(readTimer(timerPath(s.dataDir))?.deadline).toBe(NOW + 180_000);
	publishAutomations(s, NOW + 60_001);
	const snapshot = JSON.parse(readFileSync(join(s.dataDir, "dashboard/automations/pane_unsafe.json"), "utf8"));
	expect(snapshot).toMatchObject({ sessionId: "main", updatedAt: NOW + 60_001, items: [
		{ kind: "timer", source: "timer", state: "waiting" },
		{ kind: "stop", source: "chat", state: "fired" },
		{ kind: "handoff", source: "panel", state: "cancelled" },
	] });
	expect(notices).toHaveLength(2);
	await expect(cancelAutomation(s, timer.automationId ?? "", async () => {}, NOW)).rejects.toThrow("no longer waiting");
});

test("automation snapshots include only this session's native schedules and cancellation uses the native tool boundary", async () => {
	const s = scope();
	mkdirSync(join(s.agentDir, "schedule/pending"), { recursive: true });
	for (const sessionId of ["main", "foreign"]) writeFileSync(join(s.agentDir, `schedule/pending/sch_${sessionId}.json`), JSON.stringify({ id: `sch_${sessionId}`, sessionId, createdAt: NOW, dueAt: NOW + 10, prompt: "credential-secret" }));
	publishAutomations(s, NOW);
	expect(automationItems(s)).toEqual([{ id: "sch_main", kind: "schedule", label: "Scheduled prompt", source: "schedule", createdAt: NOW, dueAt: NOW + 10, state: "waiting" }]);
	const cancelled: string[] = [];
	await cancelAutomation(s, "sch_main", async (id) => { cancelled.push(id); }, NOW + 1);
	expect(cancelled).toEqual(["sch_main"]);
	expect(automationItems(s)[0]?.state).toBe("cancelled");
	expect(readFileSync(join(s.dataDir, "dashboard/automations/pane_unsafe.json"), "utf8")).not.toContain("credential-secret");
});

test.each([
	{ op: "add", kind: "kill", minutes: 1 }, { op: "add", kind: "stop", minutes: 0 },
	{ op: "add", kind: "pause", minutes: Number.NaN }, { op: "add", kind: "stop", minutes: Infinity },
	{ op: "add", kind: "handoff", minutes: 1, label: 2 }, { op: "cancel", id: "../other" },
])("automation boundary rejects invalid request %#", (raw) => { expect(() => parseAutomationRequest(raw)).toThrow(); });

test.each([
	["stop", "please stop the session after 15 minutes"],
	["pause", "15분 후에 세션 일시 정지해줘"],
	["handoff", "please handoff in 15 minutes"],
] as const)("control input registers %s, fires at the due boundary and shutdown cancels the subscription", async (kind, text) => {
	const s = scope();
	const saved = new Map(["HC_TERMINAL_ID", "HERDR_ENV", "HERDR_PANE_ID"].map((key) => [key, process.env[key]]));
	const handlers = new Map<string, Array<(event: unknown, ctx: ExtensionContext) => unknown>>();
	let tick: () => Promise<void> = async () => { throw new Error("No ticker registered"); };
	let cleared = 0;
	let now = NOW;
	const aborts: string[] = [];
	const notices: string[] = [];
	const sends: string[] = [];
	const ctx = { agentDir: s.agentDir, cwd: s.agentDir, mode: "tui", hasUI: true, isIdle: () => false,
		sessionManager: { getSessionId: () => s.sessionId },
		abort: (source: string) => { aborts.push(source); },
		ui: { notify: (text: string) => { notices.push(text); }, setStatus: () => {} },
	} as unknown as ExtensionContext;
	const pi = {
		on: (name: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => { handlers.set(name, [...handlers.get(name) ?? [], handler]); },
		registerCommand: () => {},
		sendUserMessage: (text: string) => { sends.push(text); },
	} as unknown as ExtensionAPI;
	const invoke = async (name: string, event: unknown = {}) => { let result: unknown; for (const fn of handlers.get(name) ?? []) result = await fn(event, ctx); return result; };
	try {
		for (const key of saved.keys()) delete process.env[key];
		controlModule(pi, new Hub(0), { now: () => now, interval: (fn) => { tick = fn; return () => { cleared++; }; }, power: async () => undefined });
		await invoke("session_start");
		await invoke("input", { source: "interactive", text });
		expect(readTimer(timerPath(s.dataDir))?.deadline).toBe(NOW + 900_000);
		expect(automationItems(s)).toMatchObject([{ source: "chat", state: "waiting", kind }]);
		now = NOW + 899_999;
		await tick();
		expect(aborts).toEqual([]);
		now++;
		await tick();
		await tick();
		expect(aborts).toEqual(kind === "handoff" ? [] : ["user"]);
		expect(automationItems(s)).toMatchObject([{ state: "fired" }]);
		expect(notices.some((text) => text.startsWith("Automation registered:"))).toBe(true);
		expect(notices.some((text) => text.startsWith("Automation fired"))).toBe(true);
		expect(await invoke("input", { source: "extension", text: "automatic continuation" })).toEqual({ action: kind === "handoff" ? "continue" : "handled" });
		expect(sends).toHaveLength(kind === "handoff" ? 1 : 0);
	} finally {
		await invoke("session_shutdown", { reason: "reload" });
		for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
	}
	expect(cleared).toBe(1);
});
