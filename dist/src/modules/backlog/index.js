import { join } from "node:path";
import { emitAlert } from "../../shared/alerts.js";
import { inHerdr } from "../../shared/herdr.js";
import { extensionDataDir } from "../../shared/paths.js";
import { safeInterval } from "../../shared/timers.js";
import { takeLease } from "../herdr/runtime.js";
import { UsageStore } from "../usage/store.js";
import { formatDuration } from "../usage/util.js";
import { WorktreeRegistry, Worktrees } from "../worktrees/core.js";
import { BacklogStore, findOpportunity, parseAdd, pickItem } from "./core.js";
const TICK_MS = 5 * 60_000;
export function describeItem(item, index) {
    const where = item.state === "started" ? `started ${item.branch ?? ""}${item.trigger ? ` (${item.trigger})` : ""}` : "queued";
    return `${index + 1}. [${where}] ${item.prompt.slice(0, 90)}${item.prompt.length > 90 ? "…" : ""}${item.model ? ` · ${item.model}` : ""}\n   ${item.cwd}`;
}
export default function backlogModule(pi, _hub) {
    let agentDir;
    let ctxRef;
    let ticker;
    const dataDir = () => extensionDataDir(agentDir ?? "");
    const store = () => new BacklogStore(join(dataDir(), "backlog", "items.json"));
    const worktrees = () => new Worktrees(new WorktreeRegistry(dataDir()));
    function reconcile() {
        const live = new Set(worktrees().registry.list().map((a) => a.branch));
        store().update((doc) => ({ ...doc, items: doc.items.filter((item) => item.state === "queued" || (item.branch !== undefined && live.has(item.branch))) }));
    }
    async function start(item, trigger) {
        const agent = await worktrees().create({ task: item.prompt, cwd: item.cwd, command: ["omo", ...(item.model ? ["--model", item.model] : []), item.prompt] });
        store().update((doc) => ({
            ...doc,
            lastStartAt: Date.now(),
            items: doc.items.map((i) => (i.id === item.id ? { ...i, state: "started", startedAt: Date.now(), branch: agent.branch, trigger } : i)),
        }));
        const body = `${item.prompt.slice(0, 120)} · on ${agent.branch} (${trigger}). /parallel list to follow it.`;
        ctxRef?.ui.notify(`Backlog: started ${body}`, "info");
        emitAlert({ kind: "backlog", title: "OmO started a backlog task", body, ...(ctxRef ? { sessionId: ctxRef.sessionManager.getSessionId(), cwd: ctxRef.cwd } : {}) });
        return agent.branch;
    }
    async function tick() {
        if (!agentDir || !inHerdr())
            return;
        const doc = store().read();
        if (!doc.config.auto || !doc.items.some((i) => i.state === "queued"))
            return;
        if (!takeLease(join(dataDir(), "backlog", "lease.json"), process.pid, Date.now(), TICK_MS * 2))
            return;
        reconcile();
        const fresh = store().read();
        const running = fresh.items.filter((i) => i.state === "started").length;
        if (running >= fresh.config.maxRunning)
            return;
        if (fresh.lastStartAt !== undefined && Date.now() - fresh.lastStartAt < fresh.config.minGapMinutes * 60_000)
            return;
        const usage = new UsageStore(agentDir);
        const now = Date.now();
        const opportunity = findOpportunity(usage.snapshot().accounts, usage.history(now - 6 * 3_600_000), now, fresh.config.minUnusedPercent);
        if (!opportunity)
            return;
        const item = pickItem(fresh.items, opportunity);
        if (!item)
            return;
        const resets = opportunity.resetsAt ? ` resets in ${formatDuration(opportunity.resetsAt - now)}` : "";
        await start(item, `${opportunity.label} ${opportunity.windowLabel} ~${opportunity.unusedPercent}% unused,${resets}`);
    }
    pi.on("session_start", async (_event, ctx) => {
        ctxRef = ctx;
        agentDir = ctx.agentDir;
        if (ctx.mode !== "tui" || ticker)
            return;
        ticker = safeInterval("backlog tick", tick, TICK_MS);
    });
    pi.on("session_shutdown", async () => {
        if (ticker)
            clearInterval(ticker);
        ticker = undefined;
    });
    pi.registerCommand("backlog", {
        description: "Queue tasks that run by themselves as /parallel agents when a subscription window would reset mostly unused (omo-extension)",
        argumentHint: "[add [--model p/m] <task> | remove <n> | run <n> | auto on|off [min%]]",
        getArgumentCompletions: (prefix) => ["add", "remove", "run", "auto on", "auto off"].filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
        handler: async (args, ctx) => {
            ctxRef = ctx;
            agentDir = ctx.agentDir;
            const [verb = "", ...rest] = args.trim().split(/\s+/).filter(Boolean);
            try {
                if (verb === "add") {
                    const { model, prompt } = parseAdd(rest);
                    const item = { id: Math.random().toString(36).slice(2, 8), prompt, cwd: ctx.cwd, addedAt: Date.now(), state: "queued", ...(model ? { model } : {}) };
                    const doc = store().update((d) => ({ ...d, items: [...d.items, item] }));
                    return ctx.ui.notify(`Queued #${doc.items.length}: ${prompt.slice(0, 80)}${doc.config.auto ? "" : " · /backlog auto on lets it start by itself"}`, "info");
                }
                if (verb === "remove" || verb === "run") {
                    const index = Number(rest[0]) - 1;
                    const item = store().read().items[index];
                    if (!item)
                        throw new Error(`usage: /backlog ${verb} <n>  (see /backlog)`);
                    if (verb === "remove") {
                        store().update((d) => ({ ...d, items: d.items.filter((i) => i.id !== item.id) }));
                        return ctx.ui.notify(`Removed: ${item.prompt.slice(0, 80)}`, "info");
                    }
                    if (item.state !== "queued")
                        throw new Error("that task already started");
                    if (!inHerdr())
                        throw new Error("backlog tasks run as /parallel agents, which need Herdr");
                    await start(item, "started by hand");
                    return;
                }
                if (verb === "auto") {
                    const on = rest[0] === "on";
                    if (rest[0] !== "on" && rest[0] !== "off")
                        throw new Error("usage: /backlog auto on|off [min-unused-percent]");
                    const min = rest[1] === undefined ? undefined : Number(rest[1]);
                    if (min !== undefined && !(min > 0 && min <= 100))
                        throw new Error("the minimum unused share is a percent between 1 and 100");
                    const doc = store().update((d) => ({ ...d, config: { ...d.config, auto: on, ...(min !== undefined ? { minUnusedPercent: min } : {}) } }));
                    return ctx.ui.notify(on ? `Backlog auto-start on: when a subscription window is forecast to reset with ≥${doc.config.minUnusedPercent}% unused, the oldest matching task starts as a /parallel agent (at most ${doc.config.maxRunning} at once, ${doc.config.minGapMinutes}m apart).` : "Backlog auto-start off", "info");
                }
                if (verb !== "")
                    throw new Error("usage: /backlog [add [--model provider/model] <task> | remove <n> | run <n> | auto on|off [min%]]");
                reconcile();
                const doc = store().read();
                const header = `Backlog · auto-start ${doc.config.auto ? `on (≥${doc.config.minUnusedPercent}% unused)` : "off"}`;
                ctx.ui.notify(doc.items.length ? `${header}\n${doc.items.map(describeItem).join("\n")}` : `${header}\nEmpty. /backlog add <task> queues one for this project.`, "info");
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
