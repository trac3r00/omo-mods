import { afterEach, expect, jest, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { windowRefreshDelay, WINDOW_QUICK_MS, WINDOW_SETTLE_MS, WINDOW_STEADY_MS } from "../src/modules/dashboard/window.ts";

const saved = { ...process.env };
afterEach(() => {
	jest.useRealTimers();
	for (const key of ["HERDR_ENV", "HERDR_PANE_ID", "HERDR_SOCKET_PATH"]) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
});

test("the window layout is checked quickly only around a change, then at the steady pace", () => {
	const now = 100_000;
	expect(windowRefreshDelay(now - 1_000, now, true)).toBe(WINDOW_QUICK_MS);
	expect(windowRefreshDelay(now - WINDOW_SETTLE_MS - 1, now, true)).toBe(WINDOW_STEADY_MS);
	expect(WINDOW_STEADY_MS / WINDOW_QUICK_MS).toBe(4);
});

/** A stand-in Herdr API socket that counts requests by method and reports when every connection has closed. */
function fakeHerdr(path: string): { server: Server; counts: Map<string, number>; open: () => number; next: (method: string, count: number) => Promise<void>; idle: () => Promise<void> } {
	const counts = new Map<string, number>();
	const sockets = new Set<Socket>();
	const waiters: Array<() => void> = [];
	const wake = (): void => { for (const w of waiters.splice(0)) w(); };
	const server = createServer((socket) => {
		sockets.add(socket);
		socket.on("close", () => { sockets.delete(socket); wake(); });
		let buffer = "";
		socket.on("data", (chunk) => {
			buffer += chunk.toString("utf8");
			const newline = buffer.indexOf("\n");
			if (newline === -1) return;
			const request = JSON.parse(buffer.slice(0, newline)) as { id: string; method: string };
			counts.set(request.method, (counts.get(request.method) ?? 0) + 1);
			const result = request.method === "agent.get" ? { agent: { agent: "omo", agent_status: "idle" } } : {};
			socket.end(`${JSON.stringify({ id: request.id, result })}\n`);
			wake();
		});
	});
	server.listen(path);
	// No own timeout: fake timers freeze setTimeout, so the test runner's timeout bounds the wait.
	const until = (done: () => boolean): Promise<void> => new Promise((resolve) => {
		const check = (): void => { if (done()) resolve(); else waiters.push(check); };
		check();
	});
	return {
		server, counts, open: () => sockets.size,
		next: (method, count) => until(() => (counts.get(method) ?? 0) >= count),
		idle: () => until(() => sockets.size === 0),
	};
}

test("the reporter asks Herdr for the pane's agent every 20 s, not on every 4 s tick", async () => {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-herdr-cadence-"));
	const herdr = fakeHerdr(join(dir, "herdr.sock"));
	try {
		Object.assign(process.env, { HERDR_ENV: "1", HERDR_PANE_ID: "w9:p9", HERDR_SOCKET_PATH: join(dir, "herdr.sock") });
		const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
		const pi = { on: (name: string, fn: (event: unknown, ctx: unknown) => Promise<void>) => handlers.set(name, fn), events: { on: () => () => {} } };
		const ctx = { mode: "tui", cwd: dir, isIdle: () => true, sessionManager: { getSessionFile: () => join(dir, "s.jsonl"), getSessionId: () => "s1", getSessionName: () => "name" } };
		const { default: reporter } = await import("../src/herdr-omo-reporter.ts");
		reporter(pi as never);
		jest.useFakeTimers();
		await handlers.get("session_start")?.({ reason: "startup" }, ctx);
		await herdr.next("pane.report_agent", 1);
		await herdr.idle();
		const before = herdr.counts.get("agent.get") ?? 0;
		jest.advanceTimersByTime(40_000);
		await herdr.next("agent.get", before + 2);
		await herdr.idle();
		expect((herdr.counts.get("agent.get") ?? 0) - before).toBe(2);
		await handlers.get("session_shutdown")?.({}, ctx);
	} finally {
		herdr.server.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
