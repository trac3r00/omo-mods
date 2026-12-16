import { expect, test } from "bun:test";
import type { ExtensionAPI, ToolResultEvent, ToolResultEventResult } from "@code-yeongyu/senpi";
import evalErrorsModule, { evalErrorFlag } from "../src/modules/eval-errors/index.ts";

// Shapes recorded from OmO 5.1.130 (senpi 2026.12.15-5) eval results.
const cell = (status: string, language = "js") => ({ index: 0, language, code: "", output: "", status, durationMs: 0 });
const details = (status: string, extra: Record<string, unknown> = {}, language = "js") => ({
	language, languages: [language], durationMs: 0, wallDurationMs: 5, toolCallCount: 0, toolCalls: [], truncated: false,
	...extra, cells: [cell(status, language)],
});
const evalResult = (input: Record<string, unknown>, detail: Record<string, unknown>, isError = false) => ({
	type: "tool_result", toolName: "eval", toolCallId: "call-1", input, content: [{ type: "text", text: "QA_EXPECTED_JS_THROW" }], details: detail, isError,
}) as unknown as ToolResultEvent;

test("a JavaScript throw or Python raise marks the eval result as an error", () => {
	expect(evalErrorFlag(evalResult({ language: "js", code: "throw Error('x')" }, details("error", { isError: true })))).toEqual({ isError: true });
	expect(evalErrorFlag(evalResult({ language: "py", code: "raise ValueError('x')" }, details("error", { isError: true }, "py"), false))).toEqual({ isError: true });
	expect(evalErrorFlag(evalResult({ action: "run", language: "js", code: "x(" }, details("error", { isError: true })))).toEqual({ isError: true });
});

test("a cell that handled a failed nested call stays a success", () => {
	const handled = details("complete", { toolCallCount: 1, toolCalls: [{ name: "bash", error: "QA_EXPECTED_STDERR Command exited with code 23" }] });
	expect(evalErrorFlag(evalResult({ language: "js", code: "await tool.bash({ command: 'exit 23' })" }, handled))).toBeUndefined();
});

test("control calls, cancelled cells, other tools and existing errors keep OmO's flag", () => {
	const failed = details("error", { isError: true });
	for (const action of ["peek", "stop", "list"]) expect(evalErrorFlag(evalResult({ action, cell_id: "c1" }, failed))).toBeUndefined();
	expect(evalErrorFlag(evalResult({ language: "js", code: "" }, details("cancelled", { isError: true })))).toBeUndefined();
	expect(evalErrorFlag({ ...evalResult({ language: "js", code: "" }, failed), toolName: "bash" } as unknown as ToolResultEvent)).toBeUndefined();
	expect(evalErrorFlag(evalResult({ language: "js", code: "" }, failed, true))).toBeUndefined();
	expect(evalErrorFlag(evalResult({ language: "js", code: "" }, details("complete")))).toBeUndefined();
});

test("the module answers OmO's tool_result event with the corrected flag", async () => {
	const handlers = new Map<string, (event: ToolResultEvent) => ToolResultEventResult | undefined>();
	evalErrorsModule({ on: (event: string, handler: (event: ToolResultEvent) => ToolResultEventResult | undefined) => void handlers.set(event, handler) } as unknown as ExtensionAPI);
	expect([...handlers.keys()]).toEqual(["tool_result"]);
	expect(await handlers.get("tool_result")?.(evalResult({ language: "js", code: "throw 1" }, details("error", { isError: true })))).toEqual({ isError: true });
});
