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

test.each(["Invalid monitor filter regex: [ERR_", 'Validation failed for tool "monitor":\n  - action: invalid'])("a rejected registration cannot look like a started watch: %s", (error) => {
	const call = { name: "monitor", ok: false, error, args: { command: "private-command", filter: "[ERR_" } };
	const event = evalResult({ language: "js" }, details("complete", { toolCalls: [call] }));
	event.content = [{ type: "text", text: error }, { type: "text", text: "workspace scan notice" }];
	const result = evalErrorFlag(event);
	expect(result?.isError).toBe(true);
	expect(result?.content?.slice(0, 2)).toEqual(event.content);
	expect(JSON.stringify(result?.content)).not.toContain("private-command");
	const recovered = evalResult({}, details("complete", { toolCalls: [call, { name: "monitor", ok: true }] }));
	recovered.content = event.content;
	expect(evalErrorFlag(recovered)).toBeUndefined();
	event.content = [{ type: "text", text: "Handled invalid filter locally" }];
	expect(evalErrorFlag(event)).toBeUndefined();
});

test("a rejected monitor timeout_ms points at the live schema maximum and a background job instead", () => {
	const error = 'Validation failed for tool "monitor":\n  - timeout_ms: must be <= 3600000';
	const call = { name: "monitor", ok: false, error, args: { command: "private-command", timeout_ms: 86400000 } };
	const event = evalResult({ language: "js" }, details("complete", { toolCalls: [call] }));
	event.content = [{ type: "text", text: error }, { type: "text", text: "workspace scan notice" }];
	const result = evalErrorFlag(event);
	const hint = result?.content?.[2]?.type === "text" ? result.content[2].text : "";
	expect(result?.isError).toBe(true);
	expect(result?.content?.slice(0, 2)).toEqual(event.content);
	expect(hint).toMatch(/live monitor schema/);
	expect(hint).toMatch(/maximum/);
	expect(hint).toMatch(/1h or 24h/);
	expect(hint).toMatch(/background job/);
	expect(hint).toMatch(/watch/);
	expect(JSON.stringify(result)).not.toContain("private-command");
	expect(JSON.stringify(result)).not.toContain("86400000");

	const other = 'Validation failed for tool "monitor":\n  - action: invalid';
	const otherEvent = evalResult({ language: "js" }, details("complete", { toolCalls: [{ name: "monitor", ok: false, error: other }] }));
	otherEvent.content = [{ type: "text", text: other }];
	const otherHint = evalErrorFlag(otherEvent)?.content?.[1];
	expect(otherHint?.type === "text" ? otherHint.text : "").not.toContain("timeout_ms");
});

test("a failed eval that reports a restarted or reset kernel gets recovery guidance without replaying it", () => {
	const secret = "private-command --token secret";
	const failed = evalResult({ language: "js", code: secret }, details("error", { isError: true, kernel: { restarted: true, lostGlobals: ["helper"] }, kernelState: "restarted" }));
	failed.content = [
		{ type: "text", text: "ReferenceError: helper is not defined" },
		{ type: "text", text: "[js kernel was restarted after it exited; every global is lost. Lost: helper]" },
	];
	const result = evalErrorFlag(failed);
	const hint = result?.content?.[2]?.type === "text" ? result.content[2].text : "";
	expect(result?.isError).toBe(true);
	expect(result?.content?.slice(0, 2)).toEqual(failed.content);
	expect(hint).toMatch(/Restore only the missing state/);
	expect(hint).toMatch(/side effects before retrying/);
	expect(hint).toMatch(/never replay it automatically/);
	expect(JSON.stringify(result)).not.toContain(secret);

	const textOnly = evalResult({ language: "js", code: "run()" }, details("error", { isError: true }), true);
	textOnly.content = [{ type: "text", text: "TimeoutError: cell timed out. The kernel was restarted; variables from earlier cells are lost." }];
	const textHint = evalErrorFlag(textOnly)?.content?.[1];
	expect(textHint?.type === "text" ? textHint.text : "").toMatch(/Restore only the missing state/);

	const lostGlobals = evalResult({ language: "py", code: "state()" }, details("error", { isError: true, kernel: { restarted: false, lostGlobals: ["state"] } }, "py"), true);
	lostGlobals.content = [{ type: "text", text: "NameError: state" }];
	expect(evalErrorFlag(lostGlobals)?.content?.[1]).toMatchObject({ type: "text", text: expect.stringContaining("Restore only the missing state") });
});

test("a truncated monitor record must match the full validation failure, not handled output", () => {
	const text = 'Validation failed for tool "monitor":\n  - timeout_ms: must be <= 86400000\n\nExpected parameters:\n' + "parameters ".repeat(100);
	const call = { name: "monitor", ok: false, error: text.slice(0, 512) + "…" };
	const event = evalResult({ language: "js" }, details("error", { isError: true, toolCalls: [call] }), true);
	event.content = [{ type: "text", text }];
	const result = evalErrorFlag(event);
	expect(result?.content?.[0]).toEqual(event.content[0]);
	expect(result?.content).toHaveLength(2);
	expect(result?.isError).toBe(true);
	event.content = [{ type: "text", text: text.replace("86400000", "3600000") }];
	expect(evalErrorFlag(event)).toBeUndefined();
	const handled = evalResult({ language: "js" }, details("complete", { toolCalls: [call] }));
	handled.content = [{ type: "text", text: `${text}\nHandled locally.` }];
	expect(evalErrorFlag(handled)).toBeUndefined();
});

test("missing bindings after explicit reset need a scope check, not a claim of a crash", () => {
	const event = evalResult({ language: "js" }, details("error", { isError: true }), true);
	event.content = [{ type: "text", text: "checkpoint is not defined" }];
	expect(evalErrorFlag(event)?.content).toHaveLength(2);
	event.content = [{ type: "text", text: "TypeError: checkpoint is not a function" }];
	expect(evalErrorFlag(event)).toBeUndefined();
});

test("kernel recovery guidance stays absent for successful, retained, handled and cancelled evals", () => {
	const restartedNotice = { type: "text" as const, text: "[js kernel was restarted after it exited; every global is lost]" };
	const success = evalResult({ language: "js", code: "ok()" }, details("complete", { kernel: { restarted: true, lostGlobals: ["helper"] }, kernelState: "restarted" }));
	success.content = [{ type: "text", text: "ok" }, restartedNotice];
	expect(evalErrorFlag(success)).toBeUndefined();

	const retained = evalResult({ language: "js", code: "x()" }, details("error", { isError: true, kernelState: "preserved" }), true);
	retained.content = [{ type: "text", text: "Error: The kernel was not restarted; variables from earlier cells are kept." }];
	expect(evalErrorFlag(retained)).toBeUndefined();

	const handled = evalResult({ language: "js", code: "try { x() } catch {}" }, details("complete", { kernelState: "restarted" }));
	handled.content = [{ type: "text", text: "handled" }, restartedNotice];
	expect(evalErrorFlag(handled)).toBeUndefined();

	const cancelled = evalResult({ language: "js", code: "while (true) {}" }, details("cancelled", { isError: true, kernelState: "restarted" }), true);
	cancelled.content = [{ type: "text", text: "The JavaScript worker was restarted; variables from earlier cells are lost." }];
	expect(evalErrorFlag(cancelled)).toBeUndefined();
});

test("Python tool result access failures retain the diagnostic and give a usable dictionary lookup", () => {
	const error = "'dict' object has no attribute 'text'";
	const py = evalResult({ language: "py", code: "print(tool.bash(command='private-command').text)" }, details("error", { isError: true }, "py"), true);
	py.content = [{ type: "text", text: error }];
	const result = evalErrorFlag(py);
	expect(result?.content?.[0]).toEqual(py.content[0]);
	expect(result?.content?.[1]).toMatchObject({ type: "text", text: expect.stringContaining('["text"]') });
	expect(JSON.stringify(result)).not.toContain("private-command");
	const unrelated = evalResult({ language: "py", code: "print({}.text)" }, py.details as Record<string, unknown>, true);
	unrelated.content = py.content;
	expect(evalErrorFlag(unrelated)).toBeUndefined();
});
