import { describe, expect, test } from "bun:test";
import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { onBeforeAgentStart } from "../src/shared/preview.ts";

describe("before_agent_start previews", () => {
	test("handlers register as preview-safe and do nothing in a preview", async () => {
		const registrations: { event: string; options: unknown }[] = [];
		const pi = {
			on(this: unknown, event: string, _handler: unknown, options?: unknown) {
				expect(this).toBe(pi);
				registrations.push({ event, options });
			},
		};
		const calls: string[] = [];
		const handler = onBeforeAgentStart(pi as unknown as ExtensionAPI, () => {
			calls.push("ran");
		});
		const ctx = {} as ExtensionContext;
		await handler({ type: "before_agent_start", preview: true }, ctx);
		await handler({ type: "before_agent_start" }, ctx);
		expect(registrations).toEqual([{ event: "before_agent_start", options: { previewSafe: true } }]);
		expect(calls).toEqual(["ran"]);
	});
});
