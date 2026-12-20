import { expect, test } from "bun:test";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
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
