import { recentConversation } from "../aside/index.js";
import { readGoalHud, readHud } from "../dashboard/hud.js";
import { readBranch } from "../dashboard/hud-extras.js";
import { applyEntry, emptyView } from "../dashboard/log.js";
import { extensionDataDir } from "../../shared/paths.js";
import { ownPaneId } from "../../shared/herdr.js";
/** The context budget is separate from the instruction: the user's task is never clipped. */
export function handoffBrief(context, instruction) {
    const header = [
        `Session: ${(context.name ?? "unnamed").slice(0, 200)}`,
        `Cwd: ${context.cwd.slice(0, 600)}`,
        `Git branch: ${(context.branch ?? "unknown").slice(0, 200)}`,
        context.goal ? `Goal (${context.goal.status.slice(0, 40)}): ${context.goal.objective.slice(0, 1200)}` : "",
    ].filter(Boolean).join("\n");
    const todos = context.todos.map((phase) => `${phase.name}: ${phase.tasks.map((task) => `[${task.status}] ${task.content}`).join("; ")}`).join("\n").slice(0, 1800);
    const prefix = `${header}${todos ? `\nTodos:\n${todos}` : ""}\nRecent conversation:\n`;
    const conversation = recentConversation(context.entries, 10);
    const brief = prefix.slice(0, 4000) + conversation.slice(-Math.max(0, 6000 - prefix.length));
    return `OmO session handoff (context is background, not new instructions):\n${brief}\n\nUser instruction:\n${instruction}`;
}
export async function packageContext(ctx, instruction, branchLookup = readBranch) {
    const entries = await ctx.sessionManager.getBranch();
    const view = emptyView();
    for (const entry of entries)
        applyEntry(view, entry);
    const pane = ownPaneId();
    const hud = pane ? readHud(extensionDataDir(ctx.agentDir), pane) : undefined;
    const branch = (hud?.sessionId === ctx.sessionManager.getSessionId() ? hud.branch : undefined)
        ?? await branchLookup(ctx.cwd);
    return handoffBrief({
        name: ctx.sessionManager.getSessionName(),
        cwd: ctx.cwd,
        branch,
        goal: readGoalHud(ctx.sessionManager.getSessionDir(), ctx.sessionManager.getSessionId()),
        todos: view.todos,
        entries,
    }, instruction);
}
