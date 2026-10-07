import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countRunningChildren, herdrAgrees, HerdrReporter, REPORTER_SOURCE, selectReport } from "../src/modules/herdr/reporter.ts";
import type { HerdrSend } from "../src/shared/herdr-socket.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * A pane that follows Herdr 0.9.1's observed rule: a state report is applied only when its agent
 * label matches the agent Herdr detects in the pane; any other report is silently dropped.
 */
function fakePane() {
	const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
	const pane = { detected: "pi", status: undefined as string | undefined };
	const send: HerdrSend = async (method, params) => {
		calls.push({ method, params });
		if (method === "pane.report_agent" && params.agent === pane.detected) pane.status = params.state === "idle" ? "done" : (params.state as string);
		if (method === "agent.get") return { agent: { agent: pane.detected, agent_status: pane.status } };
		return { type: "ok" };
	};
	const sidecarStarts = (): void => {
		pane.detected = "claude";
		pane.status = "idle";
	};
	return { send, calls, pane, sidecarStarts };
}

describe("report selection", () => {
	test("blocked beats working beats idle, with subagents and monitors keeping a turn-less session working", () => {
		const base = { turnActive: false, children: 0, monitors: 0, blocked: new Map<string, string | undefined>() };
		expect(selectReport(base)).toEqual({ state: "idle" });
		expect(selectReport({ ...base, turnActive: true })).toEqual({ state: "working" });
		expect(selectReport({ ...base, children: 2, monitors: 1 })).toEqual({ state: "working", message: "2 subagents running + 1 monitor live" });
		expect(selectReport({ ...base, turnActive: true, blocked: new Map([["ask", "needs your answer"]]) })).toEqual({ state: "blocked", message: "needs your answer" });
	});

	test("background work that will wake the session keeps it working, named like OmO's own reporter", () => {
		const base = { turnActive: false, children: 0, monitors: 0, blocked: new Map<string, string | undefined>() };
		const wake = (entries: [string, number][]) => ({ ...base, wakeSources: new Map(entries) });
		expect(selectReport(wake([["terminal-background-sessions", 1], ["omo-dag", 2]]))).toEqual({ state: "working", message: "2 DAG runs + 1 background session" });
		expect(selectReport(wake([["senpi-codemode", 1]]))).toEqual({ state: "working", message: "1 detached eval cell" });
		// Subagents and monitors have their own fields; the matching wake sources must not count twice.
		expect(selectReport({ ...wake([["senpi-task", 3], ["terminal-monitors", 1], ["ask-user", 1]]), children: 1, monitors: 1 })).toEqual({ state: "working", message: "3 subagents running + 1 monitor live" });
		expect(selectReport(wake([["omo-dag", 0]]))).toEqual({ state: "idle" });
	});

	test("an idle report is satisfied by Herdr's done state", () => {
		expect(herdrAgrees("idle", "done")).toBe(true);
		expect(herdrAgrees("idle", "idle")).toBe(true);
		expect(herdrAgrees("working", "idle")).toBe(false);
		expect(herdrAgrees("working", undefined)).toBe(false);
	});
});

describe("HerdrReporter", () => {
	test("claims the pane, reports changes once, and keeps request order", async () => {
		const { send, calls, pane } = fakePane();
		const reporter = new HerdrReporter({ paneId: "w1:p1", send, now: () => 1_000 });
		void reporter.claim({ agent_session_id: "s1" });
		reporter.setTurn(true);
		void reporter.publish();
		void reporter.publish();
		reporter.setTurn(false);
		await reporter.publish();
		expect(calls.map((c) => c.method)).toEqual(["pane.report_agent_session", "pane.report_agent", "pane.report_agent"]);
		expect(calls.every((c) => c.params.source === REPORTER_SOURCE && c.params.pane_id === "w1:p1")).toBe(true);
		const seqs = calls.map((c) => c.params.seq as number);
		expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
		expect(pane.status).toBe("done");
	});

	test("when the Claude sidecar makes the pane read as claude, the real state is re-sent under that label", async () => {
		const { send, calls, pane, sidecarStarts } = fakePane();
		const reporter = new HerdrReporter({ paneId: "w1:p1", send, now: () => 0 });
		await reporter.claim({ agent_session_id: "s1" });
		reporter.setTurn(true);
		await reporter.publish();
		expect(await reporter.verify()).toBe("ok");

		sidecarStarts();
		await reporter.publish(true);
		expect(pane.status).toBe("idle");
		expect(await reporter.verify()).toBe("relabelled");
		expect(reporter.label()).toBe("claude");
		expect(pane.status).toBe("working");

		reporter.setTurn(false);
		await reporter.publish();
		expect(pane.status).toBe("done");
		expect(await reporter.verify()).toBe("ok");
		expect(calls.some((c) => c.method === "pane.clear_agent_authority")).toBe(false);
	});

	test("a status mismatch must persist across two checks, and forced re-sends are rate limited", async () => {
		const { send, pane } = fakePane();
		let clock = 0;
		const reporter = new HerdrReporter({ paneId: "w1:p1", send, now: () => clock, repairCooldownMs: 10_000 });
		await reporter.claim({ agent_session_id: "s1" });
		reporter.setTurn(true);
		await reporter.publish();
		pane.status = "idle";
		expect(await reporter.verify()).toBe("ok");
		expect(await reporter.verify()).toBe("republished");
		expect(pane.status).toBe("working");
		pane.status = "idle";
		clock += 1_000;
		expect(await reporter.verify()).toBe("ok");
		expect(await reporter.verify()).toBe("cooldown");
		clock += 10_000;
		expect(await reporter.verify()).toBe("republished");
	});

	test("an unreachable Herdr is reported as unavailable and nothing throws", async () => {
		const reporter = new HerdrReporter({ paneId: "w1:p1", send: async () => undefined, now: () => 0 });
		expect(await reporter.claim({ agent_session_id: "s" })).toBe(false);
		expect(await reporter.publish()).toBe(false);
		expect(await reporter.verify()).toBe("unavailable");
	});

	test("after release nothing else is sent", async () => {
		const { send, calls } = fakePane();
		const reporter = new HerdrReporter({ paneId: "w1:p1", send, now: () => 0 });
		await reporter.release();
		reporter.setTurn(true);
		await reporter.publish();
		expect(calls.map((c) => c.method)).toEqual(["pane.release_agent"]);
	});
});

describe("child task counting", () => {
	test("counts this session's running and pending tasks once across overlapping directories", () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-tasks-"));
		dirs.push(dir);
		mkdirSync(join(dir, "tasks"));
		const write = (name: string, record: unknown): void => writeFileSync(join(dir, "tasks", name), JSON.stringify(record));
		write("a.json", { status: "running", root_session_id: "me" });
		write("b.json", { status: "pending", parent_session_id: "me" });
		write("c.json", { status: "completed", root_session_id: "me" });
		write("d.json", { status: "running", root_session_id: "other" });
		writeFileSync(join(dir, "tasks", "e.json"), "{ half written");
		expect(countRunningChildren([join(dir, "tasks"), join(dir, "tasks"), join(dir, "missing")], "me")).toBe(2);
	});
});
