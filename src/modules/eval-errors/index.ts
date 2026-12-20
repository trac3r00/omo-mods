import type { ExtensionAPI, ToolResultEvent, ToolResultEventResult } from "@code-yeongyu/senpi";
import { isRecord } from "../../shared/data.ts";

function rejectedWatch(calls: unknown, output: string, failed: boolean): boolean {
	if (!Array.isArray(calls) || calls.length !== 1) return false;
	const call = calls[0];
	if (!isRecord(call) || call.name !== "monitor" || call.ok !== false || typeof call.error !== "string") return false;
	if (!output.startsWith("Invalid monitor filter regex: ") && !output.startsWith('Validation failed for tool "monitor":')) return false;
	return call.error === output || (failed && call.error.length === 513 && call.error.endsWith("…") && output.startsWith(call.error.slice(0, -1)));
}

function reportsKernelStateLoss(details: Record<string, unknown>, text: string): boolean {
	const kernel = details.kernel;
	if (details.kernelState === "restarted" || details.kernelState === "lost") return true;
	if (isRecord(kernel) && (kernel.restarted === true || (Array.isArray(kernel.lostGlobals) && kernel.lostGlobals.length > 0))) return true;
	return /\b(?:kernel|worker) (?:was |is |has been )?(?:restarted|reset|new)\b|\b(?:variables|globals?) from earlier cells (?:are|were|is|was) (?:lost|gone)\b|\b(?:every )?globals? (?:is|are|was|were) (?:lost|gone)\b|\bkernel state may have been lost\b|\blost (?:\d+ )?globals?\b/i.test(text);
}

type EvalResult = Pick<ToolResultEvent, "toolName" | "input" | "details" | "isError"> & Partial<Pick<ToolResultEvent, "content">>;

export function evalErrorFlag(event: EvalResult): ToolResultEventResult | undefined {
	if (event.toolName !== "eval" || !isRecord(event.details)) return undefined;
	const action = event.input.action;
	if (action !== undefined && action !== "run") return undefined;
	const details = event.details;
	const cells = details.cells;
	if (Array.isArray(cells) && cells.some((cell) => isRecord(cell) && cell.status === "cancelled")) return undefined;
	const first = event.content?.[0];
	const output = first?.type === "text" ? first.text : "";
	let hint: string | undefined;
	const failed = event.isError || details.isError === true;
	if (rejectedWatch(details.toolCalls, output, failed)) {
		hint = /(?:^|\n)\s*(?:-\s*)?timeout_ms\s*:/.test(output)
			? "No watch started. timeout_ms was rejected: inspect the live monitor schema for its current maximum (it varies by build, such as 1h or 24h), then retry within it. For longer work, run a background job and watch it instead."
			: output.startsWith("Invalid monitor filter regex:")
			? "No watch started. Check the filter with new RegExp(pattern) or omit it before retrying."
			: "No watch started. Check the current monitor schema. To stop an existing watch use kill_bash with its bash_id.";
	} else if (failed && event.content?.some(part => part.type === "text" && reportsKernelStateLoss(details, part.text))) {
		hint = "Kernel state may have changed. Restore only the missing state you need, verify side effects before retrying, and never replay it automatically.";
	} else if (failed && /^(?:ReferenceError:\s*|NameError:\s*name )?['"]?[\w$]+['"]? is not defined\b/.test(output)) {
		hint = "Check the spelling and the current language's scope. If a binding is missing, restore only that binding from saved inputs. Check prior effects before retrying.";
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
