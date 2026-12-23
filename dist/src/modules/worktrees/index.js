import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { patchTargets } from "../../shared/harness.js";
import { health } from "../../shared/health.js";
import { Herdr, inHerdr } from "../../shared/herdr.js";
import { extensionDataDir } from "../../shared/paths.js";
import { checkoutOf, ClaimBoard, currentSpace, overlapNote, ownerLabel } from "./claims.js";
import { defaultHerdr, WorktreeRegistry, Worktrees } from "./core.js";
const SUBCOMMANDS = ["list", "review", "feedback", "merge", "discard"];
export function statusLine(index, s) {
    const head = `${index}. ${s.agent.branch}`;
    if (s.missing)
        return `${head} · worktree missing (${s.agent.path})`;
    const changes = `${s.commits} commit${s.commits === 1 ? "" : "s"} · ${s.files} file${s.files === 1 ? "" : "s"} +${s.insertions} -${s.deletions}`;
    const dirty = s.uncommitted ? ` · ${s.uncommitted} uncommitted` : "";
    return `${head} · ${s.agentState ?? "unknown"} · ${changes}${dirty}\n   ${s.agent.task}`;
}
function editedFiles(toolName, input, cwd) {
    if (toolName === "apply_patch")
        return [...new Set(patchTargets(input, cwd).map(({ path }) => path))];
    const path = input?.path;
    return (toolName === "edit" || toolName === "write") && typeof path === "string" && path ? [resolve(cwd, path)] : [];
}
/**
 * Tells a session when another live one, usually in another Herdr space, edits the same project file. In one checkout
 * the first such edit waits once, because it could overwrite the other's work; on another branch it only adds a note.
 */
function watchOverlaps(pi, herdr) {
    const told = new Set();
    let home;
    let space;
    const findSpace = async () => {
        try {
            space = await currentSpace(herdr);
        }
        catch (error) {
            health.recordError("spaces: space name", error);
        }
    };
    const board = (ctx) => new ClaimBoard(extensionDataDir(ctx.agentDir));
    const owner = (ctx) => {
        const name = ctx.sessionManager.getSessionName();
        const terminal = process.env.HC_TERMINAL_ID || process.env.HERDR_PANE_ID;
        return { pid: process.pid, sessionId: ctx.sessionManager.getSessionId(), ui: ctx.hasUI, ...(terminal ? { terminal } : {}), ...(name ? { name } : {}), ...(space ? { space } : {}), ...(home ? { home } : {}) };
    };
    pi.on("session_start", async (_event, ctx) => {
        told.clear();
        [home] = await Promise.all([checkoutOf(join(ctx.cwd, "x")), findSpace()]);
        if (!home)
            return;
        const others = board(ctx).open(owner(ctx));
        if (others.length && ctx.hasUI)
            ctx.ui.notify(`${others.map(ownerLabel).join(", ")} already work${others.length === 1 ? "s" : ""} in this checkout. A task that edits files is safer in its own worktree: /parallel <task>.`, "info");
    });
    pi.on("agent_start", () => void findSpace());
    pi.on("session_shutdown", (_event, ctx) => board(ctx).close(owner(ctx)));
    const located = async (files) => (await Promise.all(files.map(async (file) => {
        const checkout = await checkoutOf(file);
        const folder = dirname(file);
        return checkout ? [{ file: existsSync(folder) ? join(realpathSync(folder), basename(file)) : file, checkout }] : [];
    }))).flat();
    const news = (ctx, files, sameCheckout) => files.flatMap(({ file, checkout }) => {
        const now = Date.now();
        return board(ctx).overlaps(owner(ctx), file, checkout, now).flatMap((overlap) => {
            const key = [overlap.owner.sessionId, overlap.sameCheckout, overlap.path].join("\0");
            if (overlap.sameCheckout !== sameCheckout || told.has(key))
                return [];
            told.add(key);
            return [overlapNote(overlap, now)];
        });
    });
    pi.on("tool_call", async (event, ctx) => {
        try {
            const files = await located(editedFiles(event.toolName, event.input, ctx.cwd));
            for (const { file, checkout } of files)
                board(ctx).announce(owner(ctx), file, checkout, Date.now());
            const notes = news(ctx, files, true);
            if (!notes.length)
                return undefined;
            for (const { file, checkout } of files)
                board(ctx).withdraw(owner(ctx), file, checkout);
            return { block: true, reason: notes.join("\n") };
        }
        catch (error) {
            health.recordError("spaces: overlap check", error);
            return undefined;
        }
    });
    pi.on("tool_result", async (event, ctx) => {
        try {
            const files = await located(editedFiles(event.toolName, event.input, ctx.cwd));
            for (const { file, checkout } of files)
                event.isError ? board(ctx).withdraw(owner(ctx), file, checkout) : board(ctx).claim(owner(ctx), file, checkout, Date.now());
            const notes = event.isError ? [] : news(ctx, files, false);
            return notes.length ? { content: [...event.content, { type: "text", text: `\n\n${notes.join("\n")}` }] } : undefined;
        }
        catch (error) {
            health.recordError("spaces: overlap check", error);
            return undefined;
        }
    });
}
export default function worktreesModule(pi, _hub, herdrCall = defaultHerdr) {
    watchOverlaps(pi, herdrCall);
    let worktrees;
    const herdr = new Herdr();
    function service(ctx) {
        worktrees ??= new Worktrees(new WorktreeRegistry(extensionDataDir(ctx.agentDir)));
        return worktrees;
    }
    async function list(w) {
        const agents = w.registry.list();
        if (agents.length === 0)
            return "No parallel agents. Start one with /parallel <task>.";
        const statuses = await Promise.all(agents.map((a) => w.status(a)));
        return statuses.map((s, i) => statusLine(i + 1, s)).join("\n");
    }
    pi.registerCommand("parallel", {
        description: "Run an OmO agent in its own git worktree and Herdr workspace, then review and merge its diff (omo-mods)",
        argumentHint: "<task> | list | review <n> | feedback <n> <msg> | merge <n> | discard <n>",
        getArgumentCompletions: (prefix) => SUBCOMMANDS.filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
        handler: async (args, ctx) => {
            const text = args.trim();
            const [verb = "", ref = ""] = text.split(/\s+/);
            const w = service(ctx);
            try {
                if (!text || verb === "list")
                    return ctx.ui.notify(await list(w), "info");
                if (SUBCOMMANDS.includes(verb) && verb !== "list") {
                    const agent = w.registry.resolve(ref);
                    if (!agent)
                        return ctx.ui.notify(`No parallel agent "${ref}". See /parallel list.`, "warning");
                    if (verb === "review") {
                        if (!inHerdr())
                            return ctx.ui.notify(`Review outside Herdr: ${w.reviewCommand(agent).join(" ")}`, "info");
                        await herdr.split({ title: `review ${agent.branch}`, command: w.reviewCommand(agent), size: "side" });
                        return ctx.ui.notify(`Opened the diff of ${agent.branch} in a Herdr pane.`, "info");
                    }
                    if (verb === "feedback") {
                        const message = text.split(/\s+/).slice(2).join(" ");
                        if (!message)
                            return ctx.ui.notify("usage: /parallel feedback <n> <message for that agent>", "warning");
                        if (!inHerdr())
                            return ctx.ui.notify("/parallel feedback needs Herdr to reach the agent's pane.", "warning");
                        await herdr.promptAgent(agent.paneId, message);
                        return ctx.ui.notify(`Sent to the agent on ${agent.branch}.`, "info");
                    }
                    if (verb === "merge") {
                        if (!(await ctx.ui.confirm("Merge parallel agent", `Merge ${agent.branch} into the current branch of ${agent.repoRoot}?`)))
                            return;
                        return ctx.ui.notify(await w.merge(agent), "info");
                    }
                    if (!(await ctx.ui.confirm("Discard parallel agent", `Remove the worktree and delete branch ${agent.branch}? Unmerged work is lost.`)))
                        return;
                    await w.discard(agent);
                    return ctx.ui.notify(`Discarded ${agent.branch}.`, "info");
                }
                if (!inHerdr())
                    return ctx.ui.notify("/parallel needs Herdr: it opens the agent in a new Herdr worktree workspace.", "warning");
                const agent = await w.create({ task: text, cwd: ctx.cwd, workspaceId: process.env.HERDR_WORKSPACE_ID, command: ["omo", text] });
                const copied = agent.included?.length ? ` Copied ${agent.included.length} file${agent.included.length === 1 ? "" : "s"} from .worktreeinclude.` : "";
                ctx.ui.notify(`Started a parallel agent on ${agent.branch} in ${agent.path}.${copied} /parallel list shows its progress.`, "info");
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
