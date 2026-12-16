import { stripVTControlCharacters } from "node:util";
import { readGoalHud } from "../dashboard/hud.js";
import { applyEntry, emptyView, hitRate, toolFailed } from "../dashboard/log.js";
import { isRecord } from "../../shared/data.js";
const EDITS = new Set(["apply_patch", "edit", "write"]);
const CHECK = /^(?:(?:bun|npm|pnpm|yarn) (?:run )?(?:test|check|typecheck|lint)|cargo (?:test|check)|go test|(?:python3? -m )?pytest|node --test|tsc --noEmit)(?= |$)/;
function label(text, limit = 96) {
    const line = stripVTControlCharacters(text).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
    return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}
function checkName(command) {
    if (typeof command !== "string")
        return;
    const direct = command.trim();
    const name = CHECK.exec(direct)?.[0];
    if (!name)
        return;
    const args = direct.slice(name.length);
    if (!/^(?: +(?:[\p{L}\p{N}_./@:=+-]+|(["'])[\p{L}\p{N} _./@:=+-]+\1))*$/u.test(args))
        return;
    if (/ ["']?(?:--help|-h|--version|--dry-run|--list|--collect-only|--co)(?:[ "'=]|$)/.test(args))
        return;
    return name;
}
function receipt(check, result, id, edit) {
    const details = result.role === "bashExecution" ? result : isRecord(result.details) ? result.details : {};
    const code = details.exitCode;
    const confirmed = Number.isSafeInteger(code) && !details.cancelled && !details.background && !(result.isError && code === 0);
    const status = confirmed ? `exit ${code}` : "unconfirmed";
    const ref = typeof id === "string" ? ` · entry #${label(id, 40)}` : "";
    return `${check.name} · ${status}${ref}${check.start < edit ? " · edits since start; rerun" : ""}`;
}
export async function workcheck(ctx) {
    const manager = ctx.sessionManager;
    const session = manager.getSessionId();
    const leaf = manager.getLeafId?.();
    const full = typeof manager.getFullBranch === "function";
    const entries = full ? await manager.getFullBranch() : await manager.getBranch();
    if (session !== manager.getSessionId() || leaf !== manager.getLeafId?.())
        throw new Error("Session changed");
    const goal = readGoalHud(manager.getSessionDir(), session);
    const view = emptyView();
    const calls = new Map();
    let lastEdit = -1;
    let last;
    let measured = 0;
    let missing = 0;
    for (const [index, entry] of entries.entries()) {
        if (!isRecord(entry))
            continue;
        if (entry.type !== "message" || !isRecord(entry.message)) {
            if (entry.type === "custom")
                applyEntry(view, entry);
            continue;
        }
        const msg = entry.message;
        if (msg.role === "assistant") {
            const usage = msg.usage;
            const valid = isRecord(usage) && [usage.input, usage.output, usage.cacheRead, usage.cacheWrite]
                .every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0);
            if (valid)
                measured++;
            else
                missing++;
            const questions = [];
            for (const part of Array.isArray(msg.content) ? msg.content : []) {
                if (!isRecord(part) || part.type !== "toolCall")
                    continue;
                if (part.name === "request_user_input" || part.name === "ask_user_question")
                    questions.push(part);
                if (part.name === "bash" && typeof part.id === "string" && isRecord(part.arguments)) {
                    const name = checkName(part.arguments.command);
                    if (name)
                        calls.set(part.id, { name, start: index });
                }
            }
            // Replay only the relevant parts: no tool output, thinking or patch bodies in the activity feed.
            applyEntry(view, { type: "message", message: { role: "assistant", usage: valid ? usage : undefined, content: questions } });
        }
        else if (msg.role === "user") {
            applyEntry(view, entry);
        }
        else if (msg.role === "bashExecution") {
            const name = checkName(msg.command);
            if (name)
                last = { check: { name, start: index }, result: msg, id: entry.id };
        }
        else if (msg.role === "toolResult" && typeof msg.toolName === "string") {
            if (EDITS.has(msg.toolName) && !toolFailed(msg))
                lastEdit = index;
            if (msg.toolName === "bash" && typeof msg.toolCallId === "string") {
                const check = calls.get(msg.toolCallId);
                if (check)
                    last = { check, result: msg, id: entry.id };
                calls.delete(msg.toolCallId);
            }
            if (["todo", "todowrite", "ask_user_question", "request_user_input"].includes(msg.toolName)) {
                applyEntry(view, { type: "message", message: { ...msg, content: [] } });
            }
        }
    }
    const lines = [full ? "Workcheck · current branch" : "Workcheck · visible history only"];
    if (goal)
        lines.push(`Goal (${label(goal.status, 20)}): ${label(goal.objective, 150)}`);
    const waiting = Object.values(view.questions ?? {});
    if (waiting.length)
        lines.push(`Waiting (${waiting.length}): ${waiting.slice(0, 2).map(q => label(q.title, 60)).join(" · ")}`);
    const open = view.todos.flatMap(phase => phase.tasks.filter(t => t.status === "in_progress" || t.status === "pending"));
    open.sort((a, b) => Number(b.status === "in_progress") - Number(a.status === "in_progress"));
    lines.push(open.length ? `Open (${open.length}):` : "No open todos recorded");
    for (const task of open.slice(0, 3))
        lines.push(`  ${task.status === "in_progress" ? "Now" : "Next"}: ${label(task.content)}`);
    if (open.length > 3)
        lines.push(`  +${open.length - 3} more`);
    lines.push(`Last direct check: ${last ? receipt(last.check, last.result, last.id, lastEdit) : lastEdit >= 0 ? "none recorded; verify edits" : "none recorded"}`);
    if (calls.size)
        lines.push(`No result for ${calls.size} check call(s)`);
    const u = view.usage;
    const rate = hitRate(u);
    lines.push(measured ? `Tokens: ${u.input} input · ${u.output} output · ${u.cacheRead} read · ${u.cacheWrite} written${rate === undefined ? "" : ` · ${Math.round(rate * 100)}% cache hit`} · ${measured} receipt${measured === 1 ? "" : "s"}${missing ? ` (${missing} missing)` : ""}` : "Tokens: unknown");
    const context = ctx.getContextUsage();
    lines.push(context?.tokens == null ? "Context: unknown" : `Context: ${context.tokens}/${context.contextWindow}${context.percent != null && context.percent >= 85 ? " · consider /compact" : ""}`);
    return lines.join("\n");
}
