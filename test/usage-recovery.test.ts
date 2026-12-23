import { expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { TURN_RETRY_SUPPRESSION_PREFIX } from "../src/modules/usage/classify.ts";
import * as herdr from "../src/shared/herdr.ts";
import { registerServerErrorPause } from "../src/modules/usage/server-pause.ts";
import type { UsageRuntime } from "../src/modules/usage/runtime.ts";
import type { UsageEvent } from "../src/modules/usage/store.ts";

test.each([
	["Request timed out.", true, "retry", "info"],
	["Connection error.", false, "error", "warning"],
	["Request timed out.", undefined, "error", "warning"],
	["Provider stream stalled", false, "error", "warning"],
] as const)("native recovery for %s with willRetry=%s", async (errorMessage, willRetry, kind, level) => {
	const events: UsageEvent[] = [];
	const notices: string[] = [];
	const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
	const store = { config: () => ({ pauseOnServerError: true }), appendEvent: (event: UsageEvent) => events.push(event) };
	registerServerErrorPause({
		on: (key: string, handler: (event: unknown, ctx: unknown) => unknown) => handlers.set(key, handler),
	} as unknown as ExtensionAPI, { init: () => ({ parts: { store } }) } as unknown as UsageRuntime);
	const ctx = { hasUI: true, ui: { notify: (_: string, severity: string) => notices.push(severity) } };
	const message = { role: "assistant", provider: "audit-provider", stopReason: "error", errorMessage };
	expect(await handlers.get("message_end")!({ message }, ctx)).toBeUndefined();
	expect(notices).toEqual([]);
	await handlers.get("agent_end")!({ messages: [message], willRetry }, ctx);
	expect(events.map(event => event.kind)).toEqual([kind]);
	expect(notices).toEqual([level]);
	await handlers.get("agent_end")!({ messages: [message], willRetry: false, aborted: true }, ctx);
	expect(events).toHaveLength(1);
});

test.each([
	["a declared incident", () => Response.json({ status: { indicator: "major", description: "Major outage" }, incidents: [] }), "pause"],
	["no incident", () => Response.json({ status: { indicator: "none", description: "ok" }, incidents: [] }), "error"],
	["an unreachable status page", () => { throw new Error("offline"); }, "error"],
] as const)("a server error with %s", async (_name, respond, kind) => {
	const dir = mkdtempSync(join(tmpdir(), "server-pause-"));
	const terminal = spyOn(herdr, "inHerdr").mockReturnValue(false);
	const request = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => respond(), { preconnect: globalThis.fetch.preconnect }));
	try {
		const events: UsageEvent[] = [];
		const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
		const store = {
			config: () => ({ pauseOnServerError: true, autoResumeAfterIncident: true, errorPatterns: { server: [], account: [] } }),
			appendEvent: (event: UsageEvent) => events.push(event), path: (name: string) => join(dir, name),
		};
		const parts = { store };
		registerServerErrorPause({
			on: (key: string, handler: (event: unknown, ctx: unknown) => unknown) => handlers.set(key, handler),
		} as unknown as ExtensionAPI, { init: () => ({ parts }), ready: () => parts } as unknown as UsageRuntime);
		const message = { role: "assistant", provider: "anthropic-subscription", stopReason: "error", errorMessage: "503 Service Unavailable" };
		const send = () => handlers.get("message_end")!({ message }, { hasUI: false }) as Promise<{ message: { errorMessage: string } } | undefined>;
		const paused = (await send())?.message.errorMessage.startsWith(TURN_RETRY_SUPPRESSION_PREFIX) ?? false;
		await send();
		expect({ paused, kinds: events.map(event => event.kind), lookups: request.mock.calls.length }).toEqual({ paused: kind === "pause", kinds: [kind, kind], lookups: 1 });
	} finally {
		request.mockRestore();
		terminal.mockRestore();
		rmSync(dir, { recursive: true, force: true });
	}
});
