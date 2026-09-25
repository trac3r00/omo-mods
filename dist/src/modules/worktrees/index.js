import { Herdr, inHerdr } from "../../shared/herdr.js";
import { extensionDataDir } from "../../shared/paths.js";
import { WorktreeRegistry, Worktrees } from "./core.js";
const SUBCOMMANDS = ["list", "review", "feedback", "merge", "discard"];
export function statusLine(index, s) {
    const head = `${index}. ${s.agent.branch}`;
    if (s.missing)
        return `${head} · worktree missing (${s.agent.path})`;
    const changes = `${s.commits} commit${s.commits === 1 ? "" : "s"} · ${s.files} file${s.files === 1 ? "" : "s"} +${s.insertions} -${s.deletions}`;
    const dirty = s.uncommitted ? ` · ${s.uncommitted} uncommitted` : "";
    return `${head} · ${s.agentState ?? "unknown"} · ${changes}${dirty}\n   ${s.agent.task}`;
}
export default function worktreesModule(pi, _hub) {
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
        description: "Run an OmO agent in its own git worktree and Herdr workspace, then review and merge its diff (omo-extension)",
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
