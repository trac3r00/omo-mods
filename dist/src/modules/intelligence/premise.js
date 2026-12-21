import { createHash } from "node:crypto";
import { isRecord } from "../../shared/data.js";
function failure(event) {
    if (event.structuredContent !== undefined)
        return;
    const details = event.toolName === "eval" && isRecord(event.details) ? event.details : undefined;
    if (!event.isError && details?.isError !== true)
        return;
    if (Array.isArray(details?.cells) && details.cells.some(cell => isRecord(cell) && cell.status === "cancelled"))
        return;
    const text = event.content.map(part => part.type === "text" ? part.text : "").join("\n").trim();
    if (text)
        return createHash("sha256").update(text).digest("hex");
}
export function registerPremiseCheck(pi) {
    const runs = new Map();
    pi.on("session_shutdown", (_, ctx) => { runs.delete(ctx.sessionManager.getSessionId()); });
    pi.on("agent_end", (event, ctx) => {
        if (!event.willRetry || event.aborted)
            runs.delete(ctx.sessionManager.getSessionId());
    });
    pi.on("tool_result", (event, ctx) => {
        const id = ctx.sessionManager.getSessionId();
        const tools = runs.get(id);
        const digest = ctx.signal?.aborted ? undefined : failure(event);
        if (!digest) {
            tools?.delete(event.toolName);
            return;
        }
        const last = tools?.get(event.toolName);
        if (last?.digest !== digest) {
            const streaks = tools ?? new Map();
            streaks.set(event.toolName, { digest, call: event.toolCallId, advised: false });
            if (!tools)
                runs.set(id, streaks);
            return;
        }
        if (last.advised || last.call === event.toolCallId)
            return;
        last.advised = true;
        const text = "\n\nSame error twice. Before retrying, check what changed and test a competing cause with the smallest safe observation. Respect denials and scope.";
        return { content: [...event.content, { type: "text", text }] };
    });
}
