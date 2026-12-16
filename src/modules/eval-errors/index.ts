import type { ExtensionAPI, ToolResultEvent, ToolResultEventResult } from "@code-yeongyu/senpi";
import { isRecord } from "../../shared/data.ts";

// Codemode reports a failed run in details. Nested tool failures can be handled by the cell.
export function evalErrorFlag(event: Pick<ToolResultEvent, "toolName" | "input" | "details" | "isError">): ToolResultEventResult | undefined {
	if (event.toolName !== "eval" || event.isError || !isRecord(event.details) || event.details.isError !== true) return undefined;
	const action = event.input.action;
	if (action !== undefined && action !== "run") return undefined;
	const cells = event.details.cells;
	if (Array.isArray(cells) && cells.some((cell) => isRecord(cell) && cell.status === "cancelled")) return undefined;
	return { isError: true };
}

export default function evalErrorsModule(pi: ExtensionAPI): void {
	pi.on("tool_result", evalErrorFlag);
}
