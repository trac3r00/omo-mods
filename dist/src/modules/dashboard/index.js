import { health } from "../../shared/health.js";
import { Herdr, inHerdr, ManagedPane } from "../../shared/herdr.js";
import { extensionDataDir } from "../../shared/paths.js";
import { guarded, safeInterval } from "../../shared/timers.js";
import { collectTasks, taskDirs } from "../activity/collect.js";
import { isRecord } from "../usage/util.js";
import { closeAgentPanes, syncAgentPanes } from "./agents.js";
import { MAX_AGENT_PANES, readDashboardConfig, readSlots, rosterPaneSpec, rosterPaneStatePath, SIZE_LIMITS, startSize, todoPaneSpec, todoPaneStatePath, writeDashboardConfig, writeOwner } from "./config.js";
import { slimFooterLine, writeHud } from "./hud.js";
const COMMANDS = ["open", "close", "status", "hud pane", "hud omo", "size", "size strip auto", "size column auto", "size strip", "size column", "quota used", "quota left", "todo on", "todo off", "subagents on", "subagents off", "subagents max"];
const USAGE = `usage: /dashboard [open|close|status|hud pane|omo|size [strip|column auto|N]|quota used|left|todo on|off|subagents on|off|subagents max 1-${MAX_AGENT_PANES}]`;
export default function dashboardModule(pi, _hub) {
    let dataDir;
    let watcher;
    let todoShown = false;
    let syncing = false;
    const selfPane = () => process.env.HERDR_PANE_ID;
    const todoPane = (dir) => new ManagedPane(new Herdr(), todoPaneStatePath(dir));
    const rosterPane = (dir) => new ManagedPane(new Herdr(), rosterPaneStatePath(dir));
    let ctxRef;
    /**
     * Opens the agent column on first use and keeps it. The strip is opened first when it is enabled:
     * split while the session still spans the full width, it then runs under the column as well.
     */
    async function ensureRoster(dir, owner) {
        const config = readDashboardConfig(dir);
        if (config.todoPane && ctxRef && !(await todoPane(dir).current()))
            await openTodo(ctxRef, true);
        return (await rosterPane(dir).ensure(rosterPaneSpec(owner, startSize(config, "columnWidth")))).paneId;
    }
    const tiler = (dir, owner) => ({ herdr: new Herdr(), dataDir: dir, ownerPane: owner, roster: () => ensureRoster(dir, owner) });
    let hudActive = false;
    let lastStatuses = new Map();
    let lastBranch;
    let lastHud = "";
    let hudAt = 0;
    /** Publishes OmO's own HUD figures for the Todo pane; unchanged snapshots are rewritten at most every 5s. */
    function snapshotHud(ctx) {
        const owner = selfPane();
        if (!dataDir || !owner || !inHerdr())
            return;
        const usage = ctx.getContextUsage();
        const manager = ctx.sessionManager;
        const raw = typeof manager.getUsageTotals === "function" ? manager.getUsageTotals() : undefined;
        const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
        const thinking = ctx.model?.reasoning ? `:${pi.getThinkingLevel()}` : "";
        const sessionName = ctx.sessionManager.getSessionName();
        const hud = {
            statuses: Object.fromEntries(lastStatuses),
            ...(usage ? { context: { tokens: usage.tokens, window: usage.contextWindow, percent: usage.percent } } : {}),
            ...(raw
                ? {
                    totals: {
                        input: num(raw.input), output: num(raw.output), cacheRead: num(raw.cacheRead), cacheWrite: num(raw.cacheWrite), cost: num(raw.cost),
                        ...(typeof raw.latestCacheHitRate === "number" ? { latestCacheHitRate: raw.latestCacheHitRate } : {}),
                    },
                }
                : {}),
            ...(ctx.model ? { model: `${ctx.model.id}${thinking}` } : {}),
            ...(sessionName ? { sessionName } : {}),
            ...(lastBranch ? { branch: lastBranch } : {}),
            updatedAt: Date.now(),
        };
        const key = JSON.stringify({ ...hud, updatedAt: 0 });
        if (key === lastHud && Date.now() - hudAt < 5_000)
            return;
        lastHud = key;
        hudAt = Date.now();
        writeHud(dataDir, owner, hud);
    }
    /**
     * Moves OmO's HUD into the Todo pane while that pane is open (setting `hud: pane`): the stock
     * footer and its status line give way to one slim line, and the todo widget is hidden. With the
     * pane closed or `hud: omo`, OmO's own footer comes back.
     */
    async function applyHud(ctx) {
        if (!dataDir || ctx.mode !== "tui" || !ctx.hasUI)
            return;
        const want = readDashboardConfig(dataDir).hud === "pane" && inHerdr() && (await todoPane(dataDir).current()) !== undefined;
        if (want === hudActive)
            return;
        hudActive = want;
        if (!want) {
            ctx.ui.setFooter(undefined);
            return;
        }
        ctx.ui.setWidget("todo-sidebar", undefined);
        ctx.ui.setFooter((_tui, _theme, footerData) => ({
            render(width) {
                lastStatuses = footerData.getExtensionStatuses();
                lastBranch = footerData.getGitBranch() ?? undefined;
                snapshotHud(ctx);
                const usage = ctx.getContextUsage();
                const thinking = ctx.model?.reasoning ? `:${pi.getThinkingLevel()}` : "";
                const line = slimFooterLine({
                    cwd: ctx.cwd,
                    statuses: lastStatuses,
                    ...(lastBranch ? { branch: lastBranch } : {}),
                    ...(ctx.model ? { model: `${ctx.model.id}${thinking}` } : {}),
                    ...(usage ? { context: { tokens: usage.tokens, window: usage.contextWindow, percent: usage.percent } } : {}),
                }, width);
                return line ? [line] : [];
            },
            invalidate() { },
        }));
    }
    const hideTodoWidget = (ctx) => {
        if (hudActive)
            ctx.ui.setWidget("todo-sidebar", undefined);
    };
    function publish(ctx) {
        const owner = selfPane();
        if (!dataDir || !owner || !inHerdr())
            return;
        const sessionFile = ctx.sessionManager.getSessionFile();
        const contextWindow = ctx.model?.contextWindow;
        writeOwner(dataDir, owner, {
            sessionId: ctx.sessionManager.getSessionId(),
            cwd: ctx.cwd,
            pid: process.pid,
            updatedAt: Date.now(),
            ...(sessionFile ? { sessionFile } : {}),
            ...(typeof contextWindow === "number" ? { contextWindow } : {}),
        });
    }
    async function openTodo(ctx, quiet) {
        const owner = selfPane();
        if (!dataDir || !owner)
            return;
        publish(ctx);
        const { paneId, created } = await todoPane(dataDir).ensure(todoPaneSpec(owner, startSize(readDashboardConfig(dataDir), "stripHeight")));
        snapshotHud(ctx);
        await applyHud(ctx);
        if (!quiet || created)
            ctx.ui.notify(created ? `Todo, usage, cache and quota are live in pane ${paneId}` : `Todo pane ${paneId} is already open`, "info");
    }
    /** Gives this session's running subagents their panes; overlapping ticks are skipped rather than queued. */
    async function syncAgents(ctx) {
        const owner = selfPane();
        const none = { opened: [], assigned: [], closed: [] };
        if (!dataDir || !owner || syncing)
            return none;
        syncing = true;
        try {
            const sessionId = ctx.sessionManager.getSessionId();
            const mine = collectTasks(Date.now(), taskDirs(ctx.cwd)).filter((task) => task.sessions.includes(sessionId));
            const firstRow = readSlots(dataDir, owner).length === 0;
            if (firstRow && !mine.some((task) => task.state === "running"))
                return none;
            publish(ctx);
            return await syncAgentPanes(tiler(dataDir, owner), mine, readDashboardConfig(dataDir).maxAgentPanes);
        }
        finally {
            syncing = false;
        }
    }
    const usable = (ctx) => ctx.mode === "tui" && inHerdr() && health.enabled("herdr");
    pi.on("session_start", async (_event, ctx) => {
        dataDir = extensionDataDir(ctx.agentDir);
        ctxRef = ctx;
        if (!inHerdr())
            return;
        publish(ctx);
        if (ctx.mode !== "tui")
            return;
        hudActive = false;
        await applyHud(ctx);
        hideTodoWidget(ctx);
        // The strip is part of the session's layout from the first frame; ensure() reuses one left open by a reload.
        const startConfig = readDashboardConfig(dataDir);
        const owner = selfPane();
        // The agent column opens with the strip so its roster is there to click from the first frame.
        if (usable(ctx) && owner && startConfig.subagentPane)
            guarded("dashboard panes at start", () => ensureRoster(dataDir, owner))();
        else if (usable(ctx) && startConfig.todoPane)
            guarded("dashboard strip at start", () => openTodo(ctx, true))();
        if (watcher)
            return;
        watcher = safeInterval("dashboard agent panes", async () => {
            if (!dataDir || !usable(ctx))
                return;
            snapshotHud(ctx);
            await applyHud(ctx);
            if (!readDashboardConfig(dataDir).subagentPane)
                return;
            const { opened } = await syncAgents(ctx);
            if (opened.length > 0)
                ctx.ui.notify(`Subagent work is live in pane${opened.length > 1 ? "s" : ""} ${opened.join(", ")}`, "info");
        }, 3_000);
    });
    pi.on("session_tree", async (_event, ctx) => hideTodoWidget(ctx));
    pi.on("model_select", async (_event, ctx) => {
        publish(ctx);
    });
    pi.on("session_shutdown", async () => {
        if (watcher)
            clearInterval(watcher);
        watcher = undefined;
    });
    pi.on("tool_execution_end", async (event, ctx) => {
        if (event.toolName === "todo")
            hideTodoWidget(ctx);
        if (event.toolName !== "todo" || event.isError || !dataDir || !usable(ctx) || !readDashboardConfig(dataDir).todoPane)
            return;
        const details = isRecord(event.result) && isRecord(event.result.details) ? event.result.details : undefined;
        const phases = Array.isArray(details?.phases) ? details.phases : [];
        if (phases.length === 0)
            return;
        if (todoShown && details?.op !== "init")
            return;
        todoShown = true;
        guarded("dashboard todo pane", () => openTodo(ctx, true))();
    });
    const describe = (config) => [
        `Bottom strip (todo | session | quota): ${config.todoPane ? "on - opens when OmO starts in Herdr" : "off"}`,
        `Agent column (right, roster + one live pane per subagent, stays for the session): ${config.subagentPane ? `on - up to ${config.maxAgentPanes} at once` : "off"}`,
        `Sizes: strip ${config.stripHeight === "auto" ? "auto (follows the window)" : `${config.stripHeight} rows`} · agent column ${config.columnWidth === "auto" ? "auto (follows the window)" : `${config.columnWidth} cols`} (/dashboard size strip|column auto|N)`,
        `Quota bars show % ${config.quotaMode} (/dashboard quota used|left)`,
        `HUD: ${config.hud === "pane" ? "in the Todo pane while it is open; OmO keeps one slim line" : "OmO's own footer and todo widget"} (/dashboard hud pane|omo)`,
        inHerdr() ? "/dashboard open shows them now · /dashboard close closes them" : "Not inside Herdr: the panes need OmO running in a Herdr pane",
    ].join("\n");
    pi.registerCommand("dashboard", {
        description: "Herdr panes: bottom strip with todo, session and quota; right column with one live pane per subagent (omo-extension)",
        argumentHint: `[open|close|status|hud pane|omo|size strip|column auto|N|quota used|left|todo on|off|subagents on|off|subagents max 1-${MAX_AGENT_PANES}]`,
        getArgumentCompletions: (prefix) => COMMANDS.filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
        handler: async (args, ctx) => {
            dataDir ??= extensionDataDir(ctx.agentDir);
            const [sub = "status", value] = args.trim().split(/\s+/).filter(Boolean);
            try {
                if ((sub === "todo" || sub === "subagents") && (value === "on" || value === "off")) {
                    const key = sub === "todo" ? "todoPane" : "subagentPane";
                    return ctx.ui.notify(describe(writeDashboardConfig(dataDir, { [key]: value === "on" })), "info");
                }
                if (sub === "subagents" && value === "max") {
                    const count = Number(args.trim().split(/\s+/)[2]);
                    if (!Number.isInteger(count) || count < 1 || count > MAX_AGENT_PANES)
                        throw new Error(`subagents max takes 1-${MAX_AGENT_PANES}`);
                    return ctx.ui.notify(describe(writeDashboardConfig(dataDir, { maxAgentPanes: count })), "info");
                }
                if (sub === "status")
                    return ctx.ui.notify(describe(readDashboardConfig(dataDir)), "info");
                const owner = selfPane();
                if (sub === "size") {
                    const raw = args.trim().split(/\s+/)[2];
                    if (value === "strip" || value === "column") {
                        const key = value === "strip" ? "stripHeight" : "columnWidth";
                        const [min, max] = SIZE_LIMITS[key];
                        const count = Number(raw);
                        if (raw !== "auto" && (!Number.isInteger(count) || count < min || count > max))
                            throw new Error(`size ${value} takes auto or ${min}-${max} ${value === "strip" ? "rows" : "columns"}`);
                        writeDashboardConfig(dataDir, { [key]: raw === "auto" ? "auto" : count });
                    }
                    else if (value !== undefined)
                        throw new Error(USAGE);
                    return ctx.ui.notify(`${describe(readDashboardConfig(dataDir))}\nOpen panes pick this up within a few seconds.`, "info");
                }
                if (sub === "quota" && (value === "used" || value === "left")) {
                    return ctx.ui.notify(describe(writeDashboardConfig(dataDir, { quotaMode: value })), "info");
                }
                if (sub === "hud" && (value === "pane" || value === "omo")) {
                    const config = writeDashboardConfig(dataDir, { hud: value });
                    await applyHud(ctx);
                    return ctx.ui.notify(describe(config), "info");
                }
                if (!inHerdr() || !owner)
                    throw new Error("the dashboard panes need OmO running inside a Herdr pane");
                if (sub === "open") {
                    await openTodo(ctx, false);
                    const { opened, assigned } = await syncAgents(ctx);
                    ctx.ui.notify(assigned.length ? `Subagent panes: ${assigned.length} assigned${opened.length ? `, opened ${opened.join(", ")}` : ""}` : "Subagent panes open when a subagent of this session is running", "info");
                    return;
                }
                if (sub === "close") {
                    const todo = await todoPane(dataDir).close();
                    const agents = await closeAgentPanes({ herdr: new Herdr(), dataDir, ownerPane: owner });
                    await rosterPane(dataDir).close();
                    await applyHud(ctx);
                    return ctx.ui.notify(todo || agents ? `Closed ${[todo ? "the todo pane" : "", agents ? `${agents} subagent pane${agents > 1 ? "s" : ""}` : ""].filter(Boolean).join(" and ")}` : "No dashboard pane open", "info");
                }
                throw new Error(USAGE);
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
