import type { ExtensionAPI, ToolResultEvent, ToolResultEventResult } from "@code-yeongyu/senpi";
import { isRecord } from "../../shared/data.ts";

// A nested failure can be handled. Only recognize a registration rejection
// returned verbatim as the entire response, never a log or a retried watch.
function rejectedWatch(calls: unknown, output: string): boolean {
	if (!Array.isArray(calls) || calls.length !== 1) return false;
	const call = calls[0];
	return isRecord(call) && call.name === "monitor" && call.ok === false && call.error === output &&
		(output.startsWith("Invalid monitor filter regex: ") || output.startsWith('Validation failed for tool "monitor":'));
}

type EvalResult = Pick<ToolResultEvent, "toolName" | "input" | "details" | "isError"> & Partial<Pick<ToolResultEvent, "content">>;

export function evalErrorFlag(event: EvalResult): ToolResultEventResult | undefined {
	if (event.toolName !== "eval" || !isRecord(event.details)) return undefined;
	const action = event.input.action;
	if (action !== undefined && action !== "run") return undefined;
	const cells = event.details.cells;
	if (Array.isArray(cells) && cells.some((cell) => isRecord(cell) && cell.status === "cancelled")) return undefined;
	// OmO can append a separate workspace-scan notice after the cell's output.
	const first = event.content?.[0];
	const output = first?.type === "text" ? first.text : "";
	let hint: string | undefined;
	if (rejectedWatch(event.details.toolCalls, output)) {
		hint = output.startsWith("Invalid monitor filter regex:")
			? "No watch started. Check the filter with new RegExp(pattern) or omit it before retrying."
			: "No watch started. Check the current monitor schema. To stop an existing watch use kill_bash with its bash_id.";
	} else if (event.details.isError === true && event.input.language === "py" && typeof event.input.code === "string" &&
		event.input.code.includes("tool.") && output.includes("'dict' object has no attribute 'text'")) {
		hint = 'Python tool results are dictionaries. Read result["text"] instead of result.text. Check for side effects before retrying.';
	}
	if (hint && event.content) return { isError: true, content: [...event.content, { type: "text", text: `\n\n${hint}` }] };
	return !event.isError && event.details.isError === true ? { isError: true } : undefined;
}

export default function evalErrorsModule(pi: ExtensionAPI): void {
	pi.on("tool_result", evalErrorFlag);
}
