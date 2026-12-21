import { expect, test } from "bun:test";
import type { ExtensionAPI, ToolResultEventResult } from "@code-yeongyu/senpi";
import type { Hub } from "../src/hub/hub.ts";
import { MODULE_LOADERS } from "../src/modules/registry.ts";

async function harness() {
	type Handler = (event: object, ctx: object) => unknown;
	const hooks = new Map<string, Handler[]>();
	const pi = { on(name: string, hook: Handler) {
		hooks.set(name, [...(hooks.get(name) ?? []), hook]);
	} } as unknown as ExtensionAPI;
	const load = MODULE_LOADERS.intelligence;
	if (!load) throw new Error("Intelligence loader missing");
	const mod = await load(new Set(["intelligence"]));
	await mod.default(pi, {} as Hub);
	let call = 0;
	return async (id: string, overrides: object = {}, name = "tool_result") => {
		const ctx = { sessionManager: { getSessionId: () => id } };
		const event = {
			toolCallId: String(++call), toolName: "bash", input: {}, isError: true,
			content: [{ type: "text", text: "fixture failure" }], ...overrides,
		};
		for (const handler of hooks.get(name) ?? []) {
			const result = await handler(event, ctx);
			if (result) return result as ToolResultEventResult;
		}
	};
}

test("only a second independent failure adds advice; no echo, retry or success override", async () => {
	const send = await harness();
	expect(await send("a", { toolCallId: "same" })).toBeUndefined();
	expect(await send("a", { toolCallId: "same" })).toBeUndefined();
	expect(await send("b")).toBeUndefined();
	expect(await send("a", { toolName: "read", isError: false })).toBeUndefined();
	const result = await send("a");
	expect(result?.content).toEqual([{ type: "text", text: "fixture failure" }, { type: "text", text: expect.any(String) }]);
	expect(JSON.stringify(result?.content?.[1])).not.toContain("fixture failure");
	expect(result?.isError).not.toBe(false);
	expect(await send("a")).toBeUndefined();
	expect(await send("b")).toBeDefined();
});

test("each streak gets its own hint, even after success or another error", async () => {
	const send = await harness();
	for (const reset of [{ isError: false }, { content: [] }, { structuredContent: { ok: false } }]) {
		expect(await send("a")).toBeUndefined();
		expect(await send("a")).toBeDefined();
		expect(await send("a", reset)).toBeUndefined();
	}
	const other = { content: [{ type: "text", text: "other" }] };
	expect(await send("a")).toBeUndefined();
	expect(await send("a", other)).toBeUndefined();
	expect(await send("a", other)).toBeDefined();
});

test("abort and shutdown clear pending failures", async () => {
	const send = await harness();
	for (const event of ["agent_end", "session_shutdown"]) {
		expect(await send("a")).toBeUndefined();
		await send("a", { aborted: true }, event);
	}
	expect(await send("a")).toBeUndefined();
	expect(await send("a")).toBeDefined();
});

test("failed eval details count but cancelled cells do not", async () => {
	const send = await harness();
	const failed = { toolName: "eval", isError: false, details: { isError: true } };
	expect(await send("a", failed)).toBeUndefined();
	expect(await send("a", { ...failed, details: { isError: true, cells: [{ status: "cancelled" }] } })).toBeUndefined();
	expect(await send("a", failed)).toBeUndefined();
	expect(await send("a", failed)).toBeDefined();
	expect(await send("a", failed)).toBeUndefined();
});

test("an edit and provider retry leave a failed check pending; final settlement clears it", async () => {
	const send = await harness();
	expect(await send("a")).toBeUndefined();
	await send("a", { toolName: "edit", isError: false });
	await send("a", { willRetry: true }, "agent_end");
	expect(await send("a")).toBeDefined();
	await send("a", { willRetry: false }, "agent_end");
	expect(await send("a")).toBeUndefined();
	expect(await send("a")).toBeDefined();
});
