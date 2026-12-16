import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { health } from "../../shared/health.ts";
import { isRecord } from "../../shared/data.ts";
import { fixTodoInput, latestTodos } from "./resolve.ts";

const TARGETED_OPS = new Set(["start", "done", "drop", "rm", "append"]);

/**
 * Keeps todo checks from failing on near-miss text. OmO's todo tool only accepts an exact (or
 * case/space-normalised) task or phase and otherwise errors with "not found … Did you mean";
 * the check is then lost for the turn. Before the tool runs, an unambiguous near-miss is
 * rewritten to the exact text on the list; anything uncertain still reaches OmO unchanged.
 */
export default function todoModule(pi: ExtensionAPI, _hub: Hub): void {
	pi.on("tool_call", async (event, ctx) => {
		if (event.toolName !== "todo" || !isRecord(event.input)) return undefined;
		const op = event.input.op;
		if (typeof op === "string" && !TARGETED_OPS.has(op)) return undefined;
		try {
			const fixes = fixTodoInput(event.input, latestTodos(await ctx.sessionManager.getBranch()));
			if (fixes.length > 0 && process.env.OMO_MODS_DEBUG === "1") ctx.ui.notify(`todo: matched ${fixes.map((f) => `"${f.from}" → "${f.to}"`).join(", ")}`, "info");
		} catch (error) {
			health.recordError("todo reference fix", error);
		}
		return undefined;
	});
}
