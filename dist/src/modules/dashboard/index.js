import { health } from "../../shared/health.js";
import { Herdr, inHerdr, ManagedPane, ownPaneId } from "../../shared/herdr.js";
import { extensionDataDir, omoVersion } from "../../shared/paths.js";
import { readOmoVersionInfo, refreshOmoVersionInfo } from "../../shared/version.js";
import { early } from "../../shared/early-start.js";
import { guarded, safeInterval, safeTimeout } from "../../shared/timers.js";
import { collectTasks, goalScope, sessionTasks, taskDirs } from "../activity/collect.js";
import { isRecord } from "../usage/util.js";
import { syncAgentPanes } from "./agents.js";
import { deliver, deliveryTarget, inboxDir, pendingMessages, writeReceipt } from "./agent-inbox.js";
import { closeSessionPanes, restartSessionPanes } from "./teardown.js";
import { followJobs, isJobKey, JobBook, opensOwnTab, writeJobs } from "./jobs.js";
import { actionsPaneSpec, actionsPaneStatePath, clockPaneSpec, clockPaneStatePath, HUD_START, hudPaneSpec, hudPaneStatePath, MAX_AGENT_PANES, readDashboardConfig, readSlots, rosterPaneSpec, rosterPaneStatePath, SIZE_LIMITS, startSize, stripPaneSpec, todoPaneSpec, todoPaneStatePath, writeDashboardConfig, writeOwner } from "./config.js";
import { slimFooterLine, writeHud } from "./hud.js";
import { ChatWindow, windowRefreshDelay } from "./window.js";
import { SessionLogFollower, todoProgress } from "./log.js";
import { nativeTaskWidgetHidden, routeTaskWidget } from "./task-widget.js";
import { compactViewport } from "./autosize.js";
import { nowLine } from "./now.js";
const COMMANDS = ["help", "open", "close", "row one", "row three", "maximize", "restore", "status", "hud pane", "hud omo", "size", "size strip auto", "size column auto", "size strip", "size column", "quota used", "quota left", "todo on", "todo off", "actions on", "actions off", "subagents on", "subagents off", "subagents max", "mouse on", "mouse off"];
const USAGE = `usage: /dashboard [help|open|close|row one|three|maximize|restore|status|hud pane|omo|size [strip|column auto|N]|quota used|left|mouse on|off|todo on|off|actions on|off|subagents on|off|subagents max 1-${MAX_AGENT_PANES}]`;
export default function dashboardModule(pi, _hub) {
    let dataDir;
    let watcher;
    let todoShown = false;
    let syncing = false;
    let window;
    let windowWatcher;
    let inboxTimer;
    let delivering = false;
    /** Delivers what was typed in this session's subagent panes; see agent-inbox.ts. */
    const deliverInbox = async () => {
        const ctx = ctxRef;
        const owner = selfPane();
        if (delivering || !ctx || !dataDir || !owner)
            return;
        const dir = inboxDir(dataDir, owner);
        const messages = pendingMessages(dir);
        if (messages.length === 0)
            return;
        delivering = true;
        try {
            for (const message of messages) {
                const receipt = await deliver(message, {
                    ...(ctx.evalHandleHost ? { sender: ctx.evalHandleHost } : {}),
                    ownerSessionId: ctx.sessionManager.getSessionId(),
                    task: (id) => deliveryTarget(taskDirs(ctx.cwd), id),
                    viaSession: async (text) => pi.sendUserMessage(text, ctx.isIdle() ? {} : { deliverAs: "followUp" }),
                });
                writeReceipt(dir, receipt);
            }
        }
        finally {
            delivering = false;
        }
    };
    let redrawWindow = () => { };
    let follower;
    let taskWidget;
    const selfPane = () => ownPaneId();
    // Aborted at session_shutdown: Herdr calls and start waits still in flight then (panes opening as the
    // session closes) end instead of outliving it. Closing the panes at quit uses its own client.
    let session = new AbortController();
    const herdr = () => new Herdr(undefined, undefined, { signal: session.signal });
    /** guarded(), except that work cut short by the session closing is not reported as an error. */
    const untilShutdown = (scope, fn) => {
        const signal = session.signal;
        return guarded(scope, async () => {
            try {
                await fn();
            }
            catch (error) {
                if (!signal.aborted)
                    throw error;
            }
        });
    };
    const todoPane = (dir) => new ManagedPane(herdr(), hudPaneStatePath(dir, "todo"));
    const statsPane = (dir) => new ManagedPane(herdr(), hudPaneStatePath(dir, "stats"));
    const quotaPane = (dir) => new ManagedPane(herdr(), hudPaneStatePath(dir, "quota"));
    const stripPane = (dir) => new ManagedPane(herdr(), todoPaneStatePath(dir));
    /** The pane that stands for the bottom row: the one-pane strip, or the Todo pane of the three. */
    const bottomPane = (dir) => (readDashboardConfig(dir).bottomRow === "one" ? stripPane(dir) : todoPane(dir));
    const rosterPane = (dir) => new ManagedPane(herdr(), rosterPaneStatePath(dir));
    const clockPane = (dir) => new ManagedPane(herdr(), clockPaneStatePath(dir));
    const actionsPane = (dir) => new ManagedPane(herdr(), actionsPaneStatePath(dir));
    let ctxRef;
    // Followed from load on: OmO sends each source's list at session_start, possibly before this module's own handler runs.
    // OmO's own emitters treat the bus as optional (SDK hosts), so a host without one just shows no jobs.
    const jobBook = new JobBook();
    let jobsFlush;
    const flushJobs = () => {
        jobsFlush = undefined;
        const owner = selfPane();
        if (!dataDir || !owner || !ctxRef || !inHerdr())
            return;
        writeJobs(dataDir, owner, { sessionId: ctxRef.sessionManager.getSessionId(), updatedAt: Date.now(), jobs: jobBook.jobs() });
    };
    const jobsChanged = () => {
        jobsFlush ??= safeTimeout("dashboard background jobs", flushJobs, 250);
    };
    const jobFeed = followJobs(pi.events, jobBook, jobsChanged);
    jobFeed.start();
    /** Keeps the Actions pane below the roster while it is enabled; ensure() reuses a live pane, so this is idempotent. */
    async function withActions(dir, owner, config, rosterId) {
        try {
            if (config.actionsPane)
                await actionsPane(dir).ensure(actionsPaneSpec(owner, rosterId));
            else
                await actionsPane(dir).close();
        }
        catch (error) {
            // The roster id is what the callers need for subagent tabs; a refused Actions pane must not hold them up.
            ctxRef?.ui.notify(`OmO Actions pane: ${error instanceof Error ? error.message : String(error)}`, "error");
        }
        return rosterId;
    }
    /**
     * Opens the agent column on first use and keeps it. The strip is opened first when it is enabled:
     * split while the session still spans the full width, it then runs under the column as well.
     */
    /** `split` is called once every new pane exists and has its command, before their shells are confirmed running. */
    async function ensureRoster(dir, owner, split) {
        if (window?.zoomed)
            return rosterPane(dir).current();
        const { area } = await herdr().tabLayout(owner);
        if (compactViewport(area))
            return rosterPane(dir).current();
        const config = readDashboardConfig(dir);
        // New panes' commands start in parallel: each needs about a second for its shell, awaited once at the end.
        const starts = [];
        if (config.todoPane && ctxRef && !(await bottomPane(dir).current()))
            await openTodo(ctxRef, true, starts);
        let roster = await rosterPane(dir).current();
        // A column opened before the clock pane existed is rebuilt with it on top, once no agent pane would be disturbed.
        if (roster && !(await clockPane(dir).current()) && readSlots(dir, owner).length === 0) {
            await rosterPane(dir).close();
            roster = undefined;
        }
        const settleHud = async () => {
            if (!ctxRef)
                return;
            snapshotHud(ctxRef);
            await applyHud(ctxRef);
        };
        if (roster) {
            split?.();
            await Promise.all(starts);
            await settleHud();
            return withActions(dir, owner, config, roster);
        }
        const clock = await clockPane(dir).ensureLaunching(clockPaneSpec(owner, startSize(config, "columnWidth", area)));
        const columnRows = (await herdr().rects(clock.paneId))[clock.paneId]?.height ?? area.height;
        const created = await rosterPane(dir).ensureLaunching(rosterPaneSpec(owner, clock.paneId, columnRows));
        split?.();
        await Promise.all([...starts, clock.started, created.started]);
        await settleHud();
        return withActions(dir, owner, config, created.paneId);
    }
    async function agentColumnShown(dir) {
        const subagentPane = readDashboardConfig(dir).subagentPane;
        return nativeTaskWidgetHidden({
            subagentPane,
            columnOpen: subagentPane && inHerdr() && (await rosterPane(dir).current()) !== undefined,
            zoomed: window?.zoomed ?? false,
            compact: window?.compact ?? false,
        });
    }
    const tiler = (dir, owner) => ({ herdr: herdr(), dataDir: dir, ownerPane: owner, roster: () => ensureRoster(dir, owner) });
    let hudActive = false;
    let lastStatuses = new Map();
    let lastBranch;
    let lastHud = "";
    let lastHudNow;
    let hudAt = 0;
    let busy = false;
    let waitingForUser = false;
    const activeTools = new Map();
    function currentNow(ctx, now) {
        const sessionId = ctx.sessionManager.getSessionId();
        const dirs = taskDirs(ctx.cwd);
        const scope = goalScope(ctx.sessionManager.getSessionDir(), sessionId);
        const subagents = sessionTasks(collectTasks(now, dirs), sessionId, dirs, scope?.startedAt).filter((task) => task.state === "running").length;
        const jobs = jobBook.jobs().filter((job) => job.endedAt === undefined).length;
        const tool = [...activeTools.values()].at(-1);
        const paused = [...lastStatuses].some(([key, status]) => key === "omo-mods.control" && /\bpaused\b/i.test(status));
        return nowLine({
            busy,
            ...(tool ? { tool: tool.tool, toolStartedAt: tool.startedAt } : {}),
            subagents,
            jobs,
            paused,
            waitingForUser,
            now,
        });
    }
    /** Publishes OmO's own HUD figures for the Todo pane; unchanged snapshots are rewritten at most every 5s. */
    function snapshotHud(ctx) {
        const owner = selfPane();
        if (!dataDir || !owner || !inHerdr())
            return;
        const usage = ctx.getContextUsage();
        const manager = ctx.sessionManager;
        const raw = typeof manager.getUsageTotals === "function" ? manager.getUsageTotals() : undefined;
        const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
        // Footer and interval callbacks retain the context from session_start.
        const modelContext = ctxRef ?? ctx;
        const thinking = modelContext.model?.reasoning ? `:${pi.getThinkingLevel()}` : "";
        const sessionName = ctx.sessionManager.getSessionName();
        const now = Date.now();
        const version = readOmoVersionInfo(now);
        const hostVersion = version.current ?? omoVersion();
        const nowText = currentNow(ctx, now);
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
            ...(modelContext.model ? { model: `${modelContext.model.id}${thinking}`, provider: modelContext.model.provider, fastMode: (modelContext.effectiveServiceTier ?? modelContext.serviceTier) === "priority" } : {}),
            ...(hostVersion ? { omoVersion: hostVersion } : {}),
            ...(version.available ? { omoUpdateVersion: version.available } : {}),
            ...(sessionName ? { sessionName } : {}),
            ...(lastBranch ? { branch: lastBranch } : {}),
            now: nowText,
            updatedAt: now,
        };
        const key = JSON.stringify({ ...hud, now: undefined, updatedAt: 0 });
        if (key === lastHud && nowText === lastHudNow && now - hudAt < 5_000)
            return;
        lastHud = key;
        lastHudNow = nowText;
        hudAt = now;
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
        taskWidget?.setHidden(await agentColumnShown(dataDir));
        const want = !window?.zoomed && readDashboardConfig(dataDir).hud === "pane" && inHerdr() && (await bottomPane(dataDir).current()) !== undefined;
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
            sessionDir: ctx.sessionManager.getSessionDir(),
            cwd: ctx.cwd,
            pid: process.pid,
            updatedAt: Date.now(),
            ...(sessionFile ? { sessionFile } : {}),
            ...(typeof contextWindow === "number" ? { contextWindow } : {}),
        });
    }
    /** With `starts`, new panes' command starts are collected there for the caller to await instead of awaited here. */
    async function openTodo(ctx, quiet, starts) {
        const owner = selfPane();
        if (!dataDir || !owner || window?.zoomed)
            return;
        const { area } = await herdr().tabLayout(owner);
        if (compactViewport(area))
            return;
        publish(ctx);
        const config = readDashboardConfig(dataDir);
        const rows = startSize(config, "stripHeight", area);
        if (config.bottomRow === "one") {
            for (const pane of [quotaPane(dataDir), statsPane(dataDir), todoPane(dataDir)])
                await pane.close();
            const strip = await stripPane(dataDir).ensureLaunching(stripPaneSpec(owner, rows));
            if (starts)
                starts.push(strip.started);
            else
                await strip.started;
            // With `starts`, ensureRoster applies the HUD once its column is open too, so the column is not kept waiting.
            if (!starts) {
                snapshotHud(ctx);
                await applyHud(ctx);
            }
            if (!quiet || strip.created)
                ctx.ui.notify(strip.created ? `Todo, session and quota are live in pane ${strip.paneId}` : `The HUD pane ${strip.paneId} is already open`, "info");
            return;
        }
        await stripPane(dataDir).close();
        const todo = await todoPane(dataDir).ensureLaunching(todoPaneSpec(owner, rows));
        const stats = await statsPane(dataDir).ensureLaunching(hudPaneSpec("stats", owner, todo.paneId, HUD_START.stats + HUD_START.quota));
        const quota = await quotaPane(dataDir).ensureLaunching(hudPaneSpec("quota", owner, stats.paneId, HUD_START.quota));
        const started = [todo.started, stats.started, quota.started];
        if (starts)
            starts.push(...started);
        else
            await Promise.all(started);
        if (!starts) {
            snapshotHud(ctx);
            await applyHud(ctx);
        }
        const created = todo.created || stats.created || quota.created;
        const panes = `${todo.paneId}, ${stats.paneId} and ${quota.paneId}`;
        if (!quiet || created)
            ctx.ui.notify(created ? `Todo, session and quota HUDs are live in panes ${panes}` : `The HUD panes ${panes} are already open`, "info");
    }
    /**
     * Gives this session's running subagents their tabs; overlapping ticks are skipped rather than queued.
     * Tabs leave the session's own layout alone, so they open in a maximized or narrow window too.
     */
    async function syncAgents(ctx) {
        const owner = selfPane();
        const none = { opened: [], assigned: [], closed: [] };
        if (!dataDir || !owner || syncing)
            return none;
        syncing = true;
        try {
            const sessionId = ctx.sessionManager.getSessionId();
            const dirs = taskDirs(ctx.cwd);
            const scope = goalScope(ctx.sessionManager.getSessionDir(), sessionId);
            jobBook.setScope(sessionId, scope?.id);
            const mine = sessionTasks(collectTasks(Date.now(), dirs), sessionId, dirs, scope?.startedAt);
            const jobs = jobBook.jobs();
            const firstRow = readSlots(dataDir, owner).length === 0;
            if (firstRow && !mine.some((task) => task.state === "running") && !jobs.some(opensOwnTab))
                return none;
            publish(ctx);
            return await syncAgentPanes(tiler(dataDir, owner), mine, readDashboardConfig(dataDir).maxAgentPanes, jobs);
        }
        finally {
            syncing = false;
        }
    }
    /** A capture lease turns the whole chat pane to mouse reporting, so Herdr stops scrolling and selecting it natively. */
    const mountWindow = (ctx, controls) => {
        const mouse = readDashboardConfig(extensionDataDir(ctx.agentDir)).mouse;
        controls.clickable = mouse;
        ctx.ui.setWidget("dashboard-window", (tui) => {
            redrawWindow = () => tui.requestRender();
            const releaseMouse = mouse ? tui.acquireMouseCapture("dashboard-window") : undefined;
            return {
                render: (width) => controls.render(width),
                handleMouse: (event) => controls.handleMouse(event),
                invalidate: () => controls.invalidate(),
                dispose: () => releaseMouse?.(),
            };
        }, { placement: "belowEditor" });
    };
    const usable = (ctx) => ctx.mode === "tui" && inHerdr() && health.enabled("herdr");
    let panesStarted = false;
    /**
     * The strip is part of the session's layout from the first frame; ensure() reuses one left open by a reload. The
     * agent column opens with the strip so its roster is there to click from the first frame. Started before the first
     * layout read and HUD update so their round trips do not delay the panes.
     */
    /** Resolves once the column's panes are split (their shells start in the background), or when that work ends. */
    const startPanes = (ctx) => new Promise((resolve) => {
        panesStarted = true;
        if (!dataDir)
            return resolve();
        const startConfig = readDashboardConfig(dataDir);
        const owner = selfPane();
        if (usable(ctx) && owner && startConfig.subagentPane) {
            untilShutdown("dashboard panes at start", () => ensureRoster(dataDir, owner, resolve).finally(resolve))();
        }
        else if (usable(ctx) && startConfig.todoPane) {
            untilShutdown("dashboard strip at start", () => openTodo(ctx, true))();
            resolve();
        }
        else
            resolve();
    });
    // The split itself is a few socket round trips; held up behind the other modules' startup it took a second.
    const SPLIT_WAIT_MS = 1_500;
    // Runs before the other modules' session_start handlers (early()): the panes take a second to come up, and they
    // need only this session's directory and pane, nothing the other modules set up.
    pi.on("session_start", early(async (_event, ctx) => {
        if (session.signal.aborted)
            session = new AbortController();
        panesStarted = false;
        dataDir = extensionDataDir(ctx.agentDir);
        ctxRef = ctx;
        if (ctx.mode !== "tui" || !inHerdr())
            return;
        // The rest of session_start waits for the splits (never longer than SPLIT_WAIT_MS), not for the panes' shells.
        let timer;
        await Promise.race([startPanes(ctx), new Promise((resolve) => { timer = setTimeout(resolve, SPLIT_WAIT_MS); })]);
        clearTimeout(timer);
    }));
    pi.on("session_start", async (_event, ctx) => {
        if (session.signal.aborted)
            session = new AbortController();
        dataDir = extensionDataDir(ctx.agentDir);
        ctxRef = ctx;
        busy = false;
        waitingForUser = false;
        activeTools.clear();
        jobBook.setScope(ctx.sessionManager.getSessionId(), goalScope(ctx.sessionManager.getSessionDir(), ctx.sessionManager.getSessionId())?.id);
        jobFeed.start();
        void refreshOmoVersionInfo().catch(() => undefined);
        if (!inHerdr())
            return;
        publish(ctx);
        snapshotHud(ctx);
        jobsChanged();
        if (ctx.mode !== "tui")
            return;
        hudActive = false;
        const paneId = selfPane();
        if (paneId && ctx.hasUI) {
            taskWidget?.dispose();
            taskWidget = routeTaskWidget(ctx.ui);
            const controls = new ChatWindow({
                herdr: herdr(), paneId, signal: session.signal,
                ...(process.env.HERDR_SOCKET_PATH ? { socketPath: process.env.HERDR_SOCKET_PATH } : {}),
                changed: async () => {
                    const current = ctxRef ?? ctx;
                    if (dataDir && !window?.zoomed && usable(current)) {
                        const config = readDashboardConfig(dataDir);
                        if (config.subagentPane)
                            await ensureRoster(dataDir, paneId);
                        else if (config.todoPane)
                            await openTodo(current, true);
                    }
                    await applyHud(current);
                },
                compactEnabled: () => {
                    const config = readDashboardConfig(extensionDataDir((ctxRef ?? ctx).agentDir));
                    return config.todoPane || config.subagentPane;
                },
                error: (message) => (ctxRef ?? ctx).ui.notify(message, "error"),
                redraw: () => redrawWindow(),
            });
            window = controls;
            mountWindow(ctx, controls);
            if (!panesStarted)
                void startPanes(ctx);
            await window.refresh();
            if (windowWatcher)
                clearInterval(windowWatcher);
            // Herdr is asked for the layout often only around a change; steady state is 4x lighter than a fixed 500 ms.
            const schedule = () => {
                const delay = window ? windowRefreshDelay(window.lastChangeAt, Date.now(), Boolean(process.env.HERDR_SOCKET_PATH)) : 3_000;
                const handle = safeTimeout("dashboard window state", async () => {
                    await window?.refresh();
                    if (windowWatcher === handle)
                        schedule();
                }, delay);
                windowWatcher = handle;
            };
            schedule();
        }
        await applyHud(ctx);
        hideTodoWidget(ctx);
        if (!panesStarted)
            void startPanes(ctx);
        inboxTimer ??= safeInterval("dashboard agent inbox", () => deliverInbox(), 500);
        if (watcher)
            return;
        watcher = safeInterval("dashboard agent panes", async () => {
            if (!dataDir || !usable(ctx))
                return;
            if (window) {
                const path = ctx.sessionManager.getSessionFile();
                if (path && follower?.path !== path)
                    follower = new SessionLogFollower(path);
                const progress = path && follower ? todoProgress(follower.refresh().todos) : { done: 0, total: 0 };
                const dirs = taskDirs(ctx.cwd);
                const tasks = sessionTasks(collectTasks(Date.now(), dirs), ctx.sessionManager.getSessionId(), dirs, goalScope(ctx.sessionManager.getSessionDir(), ctx.sessionManager.getSessionId())?.startedAt);
                const background = jobBook.jobs().filter((job) => job.endedAt === undefined).length;
                const summary = `todo ${progress.done}/${progress.total} · agents ${tasks.filter((task) => task.state === "running").length} running${background ? ` · ${background} background` : ""}`;
                if (window.summary !== summary) {
                    window.summary = summary;
                    redrawWindow();
                }
            }
            snapshotHud(ctx);
            await applyHud(ctx);
            if (!readDashboardConfig(dataDir).subagentPane)
                return;
            const agentTabs = (await syncAgents(ctx)).assigned.filter((key) => !isJobKey(key)).length;
            if (agentTabs > 0)
                ctx.ui.notify(`${agentTabs > 1 ? `${agentTabs} subagents are` : "A subagent is"} working in ${agentTabs > 1 ? "their own tabs" : "its own tab"} · OmO Agents lists them`, "info");
        }, 3_000);
    });
    pi.on("session_tree", async (_event, ctx) => hideTodoWidget(ctx));
    pi.on("model_select", async (_event, ctx) => {
        ctxRef = ctx;
        publish(ctx);
        snapshotHud(ctx);
    });
    pi.on("agent_start", async (_event, ctx) => {
        busy = true;
        snapshotHud(ctx);
    });
    pi.on("agent_end", async (_event, ctx) => {
        busy = false;
        activeTools.clear();
        snapshotHud(ctx);
    });
    pi.on("tool_execution_start", async (event, ctx) => {
        activeTools.set(event.toolCallId, { tool: event.toolName, startedAt: Date.now() });
        snapshotHud(ctx);
    });
    pi.on("tool_execution_end", async (event, ctx) => {
        activeTools.delete(event.toolCallId);
        snapshotHud(ctx);
    });
    pi.on("ui_prompt_start", async (event, ctx) => {
        waitingForUser = event.kind === "question";
        snapshotHud(ctx);
    });
    pi.on("ui_prompt_end", async (event, ctx) => {
        if (event.kind === "question")
            waitingForUser = false;
        snapshotHud(ctx);
    });
    pi.on("session_shutdown", async (event) => {
        session.abort();
        if (inboxTimer)
            clearInterval(inboxTimer);
        inboxTimer = undefined;
        if (watcher)
            clearInterval(watcher);
        if (windowWatcher)
            clearInterval(windowWatcher);
        windowWatcher = undefined;
        window = undefined;
        taskWidget?.dispose();
        taskWidget = undefined;
        redrawWindow = () => { };
        watcher = undefined;
        jobFeed.stop();
        jobBook.endSession();
        if (jobsFlush)
            clearTimeout(jobsFlush);
        jobsFlush = undefined;
        // A reload or a switch to another session keeps the panes for the next session_start; a quit takes them along.
        if (event.reason !== "quit" || !dataDir || !inHerdr())
            return;
        const { errors } = await closeSessionPanes(new Herdr(), dataDir);
        for (const error of errors)
            health.recordError("dashboard panes at quit", error);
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
        untilShutdown("dashboard todo pane", () => openTodo(ctx, true))();
    });
    const describe = (config) => [
        `Bottom row (Todo | Session | Quota panes): ${config.todoPane ? "on - opens when OmO starts in Herdr" : "off"}`,
        `Agent column (right: clock and the OmO Agents roster with subagents and background jobs; stays for the session) and one tab per running subagent, monitor or background command, closed when it finishes: ${config.subagentPane ? `on - up to ${config.maxAgentPanes} tabs at once` : "off"}`,
        `Sizes: bottom row ${config.stripHeight === "auto" ? "auto (fits its content, within the window)" : `${config.stripHeight} rows`} · agent column ${config.columnWidth === "auto" ? "auto (follows the window)" : `${config.columnWidth} cols`} (/dashboard size strip|column auto|N)`,
        `Actions pane (below OmO Agents: items needing attention and prompt drafts): ${config.actionsPane ? "on" : "off"} (/dashboard actions on|off)`,
        `Quota bars show % ${config.quotaMode} (/dashboard quota used|left)`,
        `HUD: ${config.hud === "pane" ? "in the Todo pane while it is open; OmO keeps one slim line" : "OmO's own footer and todo widget"} (/dashboard hud pane|omo)`,
        `Mouse: ${config.mouse ? "on - chat buttons, roster clicks and quota hover work; Herdr's native scroll and drag-select are off in those panes" : "off - native scroll and drag-select everywhere; keys drive the panes (roster 1-9/0, agent o j k PgUp PgDn)"} (/dashboard mouse on|off)`,
        `Bottom row: ${config.bottomRow === "one" ? "one pane with todo, session and quota" : "three panes"} (/dashboard row one|three)`,
        inHerdr() ? "/dashboard maximize focuses the chat · restore returns the layout · open/close shows/hides dashboard panes" : "Not inside Herdr: the panes need OmO running in a Herdr pane",
    ].join("\n");
    const help = () => [
        "Bottom row panes: Todo, Session and Quota.",
        "Right column: clock, OmO Agents roster, and one tab per subagent.",
        "Todo icons: ✓ complete, spinner in progress, ⊘ abandoned, ○ pending.",
        "Task icons: spinner running, ✓ done, ✗ failed, ◌ queued, ⊘ cancelled, ⏸ interrupted.",
        "Quota bars fill to % used or left; color shows usage: green <50%, yellow <80%, red ≥80%.",
        "now shows pause, question, tool and thinking before idle; then subagents and background jobs.",
        "Commands: open/close · row one|three · quota used|left · mouse on|off · hud pane|omo · subagents max N.",
    ].join("\n");
    // The pane views are separate processes running omo-mods' code from disk: this restarts the ones this
    // session opened, in place, so they show the code on disk now. OmO's /reload is left alone.
    pi.registerCommand("omo-mods", {
        description: "omo-mods for this session only: reload restarts this session's dashboard panes that run older code than is on disk",
        argumentHint: "reload",
        getArgumentCompletions: (prefix) => ("reload".startsWith(prefix.trim()) ? [{ value: "reload", label: "reload" }] : []),
        handler: async (args, ctx) => {
            if (args.trim() !== "reload")
                return ctx.ui.notify("usage: /omo-mods reload", "info");
            if (!inHerdr() || !selfPane())
                return ctx.ui.notify("/omo-mods reload restarts dashboard panes, which need OmO running inside a Herdr pane", "error");
            try {
                const { restarted, current, errors } = await restartSessionPanes(herdr());
                for (const error of errors)
                    health.recordError("omo-mods reload", error);
                const panes = (n) => `${n} dashboard pane${n === 1 ? "" : "s"}`;
                const upToDate = current ? ` · ${panes(current)} already on the current code` : "";
                if (errors.length > 0)
                    return ctx.ui.notify(`Restarted ${panes(restarted)}; ${errors.length} did not restart (/dashboard close then open reopens them)${upToDate}`, "warning");
                if (restarted)
                    return ctx.ui.notify(`Restarted ${panes(restarted)} of this session on the current code${upToDate}`, "info");
                ctx.ui.notify(current ? `Nothing to restart: ${panes(current)} already on the current code` : "This session has no dashboard pane open", "info");
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
    pi.registerCommand("dashboard", {
        description: "Herdr panes: a bottom row of todo, session and quota panes; a right column with a clock and the OmO Agents roster; one tab per running subagent (omo-mods)",
        argumentHint: `[help|open|close|maximize|restore|status|hud pane|omo|size strip|column auto|N|quota used|left|mouse on|off|todo on|off|subagents on|off|subagents max 1-${MAX_AGENT_PANES}]`,
        getArgumentCompletions: (prefix) => COMMANDS.filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
        handler: async (args, ctx) => {
            dataDir ??= extensionDataDir(ctx.agentDir);
            const [sub = "status", value] = args.trim().split(/\s+/).filter(Boolean);
            try {
                if (sub === "help")
                    return ctx.ui.notify(help(), "info");
                if ((sub === "todo" || sub === "subagents") && (value === "on" || value === "off")) {
                    const key = sub === "todo" ? "todoPane" : "subagentPane";
                    const config = writeDashboardConfig(dataDir, { [key]: value === "on" });
                    taskWidget?.setHidden(await agentColumnShown(dataDir));
                    return ctx.ui.notify(describe(config), "info");
                }
                if (sub === "actions" && (value === "on" || value === "off")) {
                    const config = writeDashboardConfig(dataDir, { actionsPane: value === "on" });
                    const pane = selfPane();
                    if (value === "off")
                        await actionsPane(dataDir).close();
                    else if (pane && inHerdr() && config.subagentPane)
                        await ensureRoster(dataDir, pane);
                    return ctx.ui.notify(describe(config), "info");
                }
                if (sub === "subagents" && value === "max") {
                    const count = Number(args.trim().split(/\s+/)[2]);
                    if (!Number.isInteger(count) || count < 1 || count > MAX_AGENT_PANES)
                        throw new Error(`subagents max takes 1-${MAX_AGENT_PANES}`);
                    return ctx.ui.notify(describe(writeDashboardConfig(dataDir, { maxAgentPanes: count })), "info");
                }
                if (sub === "status")
                    return ctx.ui.notify(`now  ${currentNow(ctx, Date.now())}\n${describe(readDashboardConfig(dataDir))}`, "info");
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
                if (sub === "row" && (value === "one" || value === "three")) {
                    const open = (await stripPane(dataDir).current()) ?? (await todoPane(dataDir).current());
                    const config = writeDashboardConfig(dataDir, { bottomRow: value });
                    if (open)
                        await openTodo(ctx, true);
                    return ctx.ui.notify(describe(config), "info");
                }
                if (sub === "mouse" && (value === "on" || value === "off")) {
                    const config = writeDashboardConfig(dataDir, { mouse: value === "on" });
                    if (window)
                        mountWindow(ctx, window);
                    return ctx.ui.notify(describe(config), "info");
                }
                if (sub === "hud" && (value === "pane" || value === "omo")) {
                    const config = writeDashboardConfig(dataDir, { hud: value });
                    await applyHud(ctx);
                    return ctx.ui.notify(describe(config), "info");
                }
                if (!inHerdr() || !owner)
                    throw new Error("the dashboard panes need OmO running inside a Herdr pane");
                if (sub === "maximize" || sub === "restore") {
                    await window?.action(sub === "maximize" ? "on" : "off");
                    return;
                }
                if (sub === "open") {
                    await openTodo(ctx, false);
                    if (readDashboardConfig(dataDir).subagentPane)
                        await ensureRoster(dataDir, owner);
                    const { assigned } = await syncAgents(ctx);
                    ctx.ui.notify(assigned.length ? `Subagent tabs: ${assigned.length} opened` : "Subagent tabs open when a subagent of this session is running", "info");
                    return;
                }
                if (sub === "close") {
                    const { huds: todo, agents, errors } = await closeSessionPanes(new Herdr(), dataDir);
                    await applyHud(ctx);
                    if (errors.length > 0)
                        throw errors[0];
                    return ctx.ui.notify(todo || agents ? `Closed ${[todo ? "the HUD panes" : "", agents ? `${agents} subagent tab${agents > 1 ? "s" : ""}` : ""].filter(Boolean).join(" and ")}` : "No dashboard pane open", "info");
                }
                throw new Error(USAGE);
            }
            catch (error) {
                ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
        },
    });
}
