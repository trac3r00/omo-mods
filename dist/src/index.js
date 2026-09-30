import { Hub } from "./hub/hub.js";
import activityModule from "./modules/activity/index.js";
import asideModule from "./modules/aside/index.js";
import backlogModule from "./modules/backlog/index.js";
import chatModule from "./modules/chat/index.js";
import companionModule from "./modules/companion/index.js";
import controlModule from "./modules/control/index.js";
import dashboardModule from "./modules/dashboard/index.js";
import { backgroundOutput, JOB_OUTPUT_ENTRY } from "./modules/dashboard/log.js";
import guardModule, { healthReport } from "./modules/guard/index.js";
import handoffModule from "./modules/handoff/index.js";
import herdrModule from "./modules/herdr/index.js";
import learningModule from "./modules/learning/index.js";
import managerModule from "./modules/manager/index.js";
import notifyModule from "./modules/notify/index.js";
import remoteModule, { remoteCommand, remoteService } from "./modules/remote/index.js";
import reviewModule from "./modules/review/index.js";
import todoModule from "./modules/todo/index.js";
import usageModule from "./modules/usage/index.js";
import worktreesModule from "./modules/worktrees/index.js";
import { npmUpdateGlobal, packageVersion, updateExtension } from "./modules/update.js";
import { openInBrowser } from "./shared/open.js";
import { extensionDataDir, extensionPackageRoot } from "./shared/paths.js";
export const MODULES = [
    { id: "guard", description: "Checks the engine seams on start and switches off only what an OmO update broke (/ext health)", register: guardModule },
    { id: "usage", description: "Quota-aware account routing, usage tracker, and dashboard (/usage)", register: usageModule },
    { id: "manager", description: "Skills, MCP servers and extensions management (/skills, /ext)", register: managerModule },
    { id: "activity", description: "Live background activity in a Herdr pane (/activity)", register: activityModule },
    { id: "control", description: "Pause, timers, stuck-turn watchdog and laptop power safety (/pause, /timer, /watchdog)", register: controlModule },
    { id: "herdr", description: "Herdr window freeze watchdog with automatic recovery (/herdr)", register: herdrModule },
    { id: "todo", description: "Keeps todo checks from failing when the task text is a near miss of the list (trimmed, extended or reworded)", register: todoModule },
    { id: "handoff", description: "Keeps OmO's final report from being written as a quote, which OmO draws in the same grey as thinking", register: handoffModule },
    { id: "dashboard", description: "Herdr side panes: todo list with usage and cache on the right, subagents one page each at the bottom (/dashboard)", register: dashboardModule },
    { id: "chat", description: "OmO chat in the /ext dashboard, on OmO's own session host, and a way into your terminal sessions (/ext chat)", register: chatModule },
    { id: "aside", description: "Hands this session to the Aside browser's chat: Aside runs on the session's model through OmO until you return ($browser-aside, /aside)", register: asideModule },
    { id: "backlog", description: "Tasks that start as /parallel agents when subscription quota would reset unused (/backlog)", register: backlogModule },
    { id: "remote", description: "Phone access to the dashboard and chat over Tailscale, served by any open OmO window (/ext remote)", register: remoteModule },
    { id: "notify", description: "Phone push (ntfy, Pushover) and shell hooks for OmO events (/notify)", register: notifyModule },
    { id: "companion", description: "Opt-in evidence-linked next actions without automatic model calls (/companion)", register: companionModule },
    { id: "learning", description: "Review attributable lessons from explicitly verified task outcomes (/learn)", register: learningModule },
    { id: "review", description: "Interactive local document comments sent once to the originating session (/review)", register: reviewModule },
    { id: "worktrees", description: "Parallel agents in isolated git worktrees with diff review and merge (/parallel)", register: worktreesModule },
];
const TABS = ["chat", "usage", "skills", "activity"];
export default function omoExtension(pi) {
    const hub = new Hub();
    pi.on("session_start", async (_event, ctx) => {
        hub.configure(extensionDataDir(ctx.agentDir));
    });
    pi.on("session_shutdown", async () => {
        await hub.close();
    });
    const disabled = new Set((process.env.OMO_EXTENSION_DISABLE ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean));
    for (const module of MODULES)
        if (!disabled.has(module.id))
            module.register(pi, hub);
    if (!disabled.has("dashboard"))
        pi.on("tool_result", (event) => {
            const output = backgroundOutput(event);
            if (output)
                pi.appendEntry(JOB_OUTPUT_ENTRY, output);
        });
    pi.registerCommand("ext", {
        description: "Open the OmO Extension dashboard (chat, usage, skills, activity); /ext health, /ext update (npm update + reload), /ext reload",
        argumentHint: "[chat|usage|skills|activity|health|update|reload]",
        getArgumentCompletions: (prefix) => [...TABS, "health", "update", "reload"].filter((t) => t.startsWith(prefix.trim())).map((t) => ({ value: t, label: t })),
        handler: async (args, ctx) => {
            if (args.trim() === "health")
                return ctx.ui.notify(healthReport(), "info");
            if (args.trim() === "reload") {
                await ctx.reload();
                return;
            }
            if (args.trim() === "update") {
                await updateExtension({
                    root: extensionPackageRoot(), version: packageVersion, npmUpdate: npmUpdateGlobal,
                    reload: () => ctx.reload(), notify: (text, level) => ctx.ui.notify(text, level),
                });
                return;
            }
            hub.configure(extensionDataDir(ctx.agentDir));
            const words = args.trim().split(/\s+/).filter(Boolean);
            if (words[0] === "remote") {
                try {
                    return ctx.ui.notify(await remoteCommand(remoteService(hub, extensionDataDir(ctx.agentDir)), words.slice(1)), "info");
                }
                catch (error) {
                    return ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
                }
            }
            const tab = TABS.includes(args.trim()) ? args.trim() : "usage";
            try {
                const url = await hub.open(tab);
                openInBrowser(url);
                ctx.ui.notify(`OmO Extension dashboard: ${url}`, "info");
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
