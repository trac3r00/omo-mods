import { afterEach, expect, mock, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";

mock.module("@earendil-works/pi-tui", () => ({ matchesKey: () => false }));
const { default: usageModule } = await import("../src/modules/usage/index.ts");

type Handler = (event: unknown, ctx: unknown) => Promise<unknown>;

const dirs: string[] = [];
const realSet = globalThis.setInterval;
const realClear = globalThis.clearInterval;
afterEach(() => {
	globalThis.setInterval = realSet;
	globalThis.clearInterval = realClear;
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("polling survives one of two sessions shutting down and stops with the last", async () => {
	const agentDir = mkdtempSync(join(tmpdir(), "omo-mods-poll-"));
	dirs.push(agentDir);
	const live = new Set<unknown>();
	globalThis.setInterval = ((fn: () => void, ms: number) => {
		const timer = realSet(fn, ms);
		if (ms === 60_000) live.add(timer);
		return timer;
	}) as typeof setInterval;
	globalThis.clearInterval = ((timer: Parameters<typeof clearInterval>[0]) => {
		live.delete(timer);
		realClear(timer);
	}) as typeof clearInterval;

	const handlers = new Map<string, Handler>();
	const pi = { on: (name: string, fn: Handler) => handlers.set(name, fn), registerCommand: () => undefined };
	usageModule(pi as never, new Hub(0));
	const ctx = { agentDir, cwd: agentDir, mode: "rpc", hasUI: false, modelRegistry: {}, sessionManager: { getSessionId: () => "s1", getSessionDir: () => agentDir, getSessionFile: () => undefined, getSessionName: () => undefined }, ui: { notify: () => undefined, setStatus: () => undefined } };
	const start = handlers.get("session_start");
	const stop = handlers.get("session_shutdown");
	if (!start || !stop) throw new Error("handlers missing");

	await start({}, ctx);
	await start({}, ctx);
	expect(live.size).toBe(1);
	await stop({ reason: "quit" }, ctx);
	expect(live.size).toBe(1);
	await stop({ reason: "quit" }, ctx);
	expect(live.size).toBe(0);
});
