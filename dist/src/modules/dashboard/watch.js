import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { collectTasks, goalScope, sessionTasks, taskDirs, taskFromRecord } from "../activity/collect.js";
import { SessionLocator } from "../activity/detail.js";
import { processAlive } from "../herdr/runtime.js";
import { defaultRunner, Herdr, ManagedPane } from "../../shared/herdr.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readWatchdogState } from "../control/watch-state.js";
import { HandoffWatch } from "../runner/handoffs.js";
import { sessionIdentityPath } from "../usage/store.js";
import { readJson } from "../usage/util.js";
import { memoryRepoFromStatus, parseMemoryLog, readHud } from "./hud.js";
import { agentTabLabel, closeAgentPanes, jobTabLabel, showAgentPane, showJobPane } from "./agents.js";
import { inboxDir, postMessage as postAgentMessage, takeReceipt } from "./agent-inbox.js";
import { isJobKey, jobKey, readJobs } from "./jobs.js";
import { AutoSizer, dashboardSize, onTerminalResize } from "./autosize.js";
import { CLOCK_ROWS, clockPaneStatePath, hudPaneStatePath, readDashboardConfig, rosterPaneStatePath, readOwner, readSlots, slotsPath, SIZE_LIMITS } from "./config.js";
import { emptyView, todoProgress, SessionLogFollower } from "./log.js";
import { agentLabel, OMO_ROW, renderClock, renderAgentPane, renderJobPane, fit, hudColumnWidths, hudRowsWanted, quotaColumnLines, renderRoster, renderStrip, sessionColumnLines, stripRowsWanted, todoColumnLines } from "./render.js";
const gitLog = async (repo) => (await promisify(execFile)("git", ["-C", repo, "log", "-3", "--format=%ct%x09%s"], { timeout: 4_000 })).stdout;
/** The quota pane is a separate process: use only the owning session's native selection. */
export function selectedQuota(quota, selected, ownerPid) {
    if (selected.pid !== ownerPid)
        return quota;
    return {
        ...quota,
        providers: quota.providers.map((provider) => {
            const identity = selected.providers[provider.id];
            if (!identity)
                return provider;
            return {
                ...provider,
                lastUsed: identity.lastUsed,
                pin: identity.pin,
                pinObserved: true,
                accounts: provider.accounts.map((account) => ({ ...account, active: identity.lastUsed === account.account })),
            };
        }),
    };
}
/** How long a pane waits between frames: quick only while a spinner is on screen, slow otherwise. */
export const PANE_ANIMATING_MS = 250;
export const PANE_IDLE_MS = 1_000;
/** Herdr is asked whether a sibling pane is alive this often, not every few seconds. */
export const LIVENESS_MS = 10_000;
/** Left-button presses and pointer moves in SGR mouse reports (0-based cells); moves need `mouse: "hover"`. */
export function pointerEvents(input) {
    return [...input.matchAll(/\x1b\[<(\d+);(\d+);(\d+)M/g)].flatMap((m) => {
        const button = Number(m[1]);
        const kind = button === 0 ? "press" : button & 32 ? "move" : undefined;
        return kind ? [{ kind, x: Number(m[2]) - 1, row: Number(m[3]) - 1 }] : [];
    });
}
/** Left-button presses in an SGR mouse report, as 0-based screen rows. */
export function clickedRows(input) {
    return [...input.matchAll(/\x1b\[<(\d+);\d+;(\d+)M/g)].filter((m) => Number(m[1]) === 0).map((m) => Number(m[2]) - 1);
}
export function clickedCells(input) {
    return [...input.matchAll(/\x1b\[<(\d+);(\d+);(\d+)M/g)]
        .filter((m) => Number(m[1]) === 0)
        .map((m) => ({ x: Number(m[2]) - 1, row: Number(m[3]) - 1 }));
}
function owners(options) {
    let cached;
    let readAt = Number.NEGATIVE_INFINITY;
    return () => {
        const now = options.now?.() ?? Date.now();
        if (now - readAt >= 1_000) {
            cached = readOwner(options.dataDir, options.ownerPane);
            readAt = now;
        }
        return { owner: cached, ended: cached !== undefined && !processAlive(cached.pid) };
    };
}
/** Renames the pane only when the label changes; a failed rename is cosmetic and retried on the next change. */
export function titler(options) {
    let last;
    const run = options.run ?? defaultRunner;
    return (label) => {
        if (!options.selfPane || label === last)
            return;
        last = label;
        run(["pane", "rename", options.selfPane, label]).catch(() => {
            last = undefined;
        });
    };
}
export class Subagents {
    locator;
    followers = new Map();
    options;
    constructor(options) {
        this.options = options;
        this.locator = new SessionLocator(options.sessionsDir);
    }
    /** Sessions being followed; a task that finished and is no longer listed stops being followed. */
    get following() {
        return this.followers.size;
    }
    prune(shown) {
        const keep = new Set(shown);
        for (const id of this.followers.keys())
            if (!keep.has(id))
                this.followers.delete(id);
    }
    roots(cwd) {
        return this.options.taskDir ? [this.options.taskDir] : taskDirs(cwd);
    }
    /**
     * Subagents log under senpi-task/children/<task>/sessions/<task>/ beside their task store. OmO 5 names the
     * child session in the record only once the task ends, so while it runs the newest log there is the live one
     * (a resumed task starts a newer log, which then takes over).
     */
    logOf(roots, task) {
        for (const root of roots) {
            const dir = join(dirname(root), "children", task.id, "sessions", task.id);
            let logs;
            try {
                logs = readdirSync(dir).filter((name) => name.endsWith(".jsonl")).sort();
            }
            catch {
                continue;
            }
            const named = task.childSessionId ? logs.find((name) => name.endsWith(`_${task.childSessionId}.jsonl`)) : undefined;
            const pick = task.state === "running" ? logs.at(-1) : (named ?? logs.at(-1));
            if (pick)
                return join(dir, pick);
        }
        return task.childSessionId ? this.locator.find(task.childSessionId) : undefined;
    }
    enrich(task, roots) {
        const path = this.logOf(roots, task);
        if (!path)
            return task.output ? { ...task, view: { ...emptyView(), feed: [{ kind: "text", text: task.output }] } } : task;
        let follower = this.followers.get(task.id);
        if (follower?.path !== path) {
            follower = new SessionLogFollower(path);
            this.followers.set(task.id, follower);
        }
        const view = follower.refresh();
        const window = this.options.contextWindow?.(task.modelKey);
        const tokens = view.usage.contextTokens;
        return tokens !== undefined && window ? { ...task, view, live: { contextTokens: tokens, contextPercent: Math.min(100, (tokens / window) * 100) } } : { ...task, view };
    }
    of(sessionId, now, cwd, startedAt) {
        const roots = this.roots(cwd);
        const shown = sessionTasks(collectTasks(now, roots), sessionId, roots, startedAt)
            .filter((task) => task.state !== "stale")
            .map((task) => this.enrich(task, roots));
        this.prune(shown.map((task) => task.id));
        return shown;
    }
    one(taskId, now, cwd) {
        this.prune([taskId]);
        const roots = this.roots(cwd);
        const workflow = collectTasks(now, roots).find((task) => task.id === taskId && task.dagRunId);
        if (workflow)
            return this.enrich(workflow, roots);
        for (const root of roots) {
            const path = join(root, `${taskId}.json`);
            if (!existsSync(path))
                continue;
            try {
                const task = taskFromRecord(JSON.parse(readFileSync(path, "utf8")), statSync(path).mtimeMs, now);
                return task ? this.enrich(task, roots) : undefined;
            }
            catch {
                // A record mid-write is read again on the next frame.
                return undefined;
            }
        }
        return undefined;
    }
}
/** Changes whenever the file is replaced or rewritten (the writers rename atomically, so inode and mtime both move). */
export function fileStamp(path) {
    const stat = statSync(path, { throwIfNoEntry: false });
    return stat ? `${stat.mtimeMs}:${stat.size}:${stat.ino}` : "missing";
}
/** Re-reads a file only when its stamp moved: one stat per call instead of a read and parse. */
export function mtimeCache(read) {
    let cached;
    return (path) => {
        const stamp = fileStamp(path);
        if (!cached || cached.path !== path || cached.stamp !== stamp)
            cached = { path, stamp, value: read(path) };
        return cached.value;
    };
}
function slotReader(options) {
    const path = slotsPath(options.dataDir, options.ownerPane);
    const cached = mtimeCache(() => readSlots(options.dataDir, options.ownerPane));
    return () => cached(path);
}
export function throttle(ms, now, read) {
    let value;
    let at = Number.NEGATIVE_INFINITY;
    return () => {
        if (value === undefined || now() - at >= ms) {
            value = read();
            at = now();
        }
        return value;
    };
}
/**
 * Whether the pane `statePath` tracks for this OmO session is alive, checked in the background every
 * few seconds. A pane that sizes itself through a border it shares with that pane must wait for it:
 * before it exists, the same border belongs to an outer split, and resizing would move that instead
 * (the clock pane shrinking before the roster is below it squeezed the whole chat).
 */
export function paneAlive(options, statePath, clock) {
    let alive = false;
    let checkedAt = Number.NEGATIVE_INFINITY;
    return () => {
        if (clock() - checkedAt >= LIVENESS_MS) {
            checkedAt = clock();
            new ManagedPane(new Herdr(options.run ?? defaultRunner, options.ownerPane), statePath)
                .current()
                .then((paneId) => {
                alive = paneId !== undefined;
            })
                .catch(() => undefined);
        }
        return alive;
    };
}
/** A pane's own sizer; sizing is cosmetic, so a failed Herdr call just waits for the next interval. */
function sizerFor(options, axis, edge = "start") {
    if (!options.selfPane)
        return undefined;
    const sizer = new AutoSizer(new Herdr(options.run ?? defaultRunner, options.selfPane), options.selfPane, axis, 3_000, edge);
    onTerminalResize(() => sizer.wake());
    return (now, wantFor, setting) => {
        sizer.tick(now, wantFor, setting).catch(() => undefined);
    };
}
/** Follows the session a Herdr pane hosts: its log for todos and usage, and the owner pointer for identity. */
export function sessionFollower(options) {
    const owner = owners(options);
    const locator = new SessionLocator(options.sessionsDir);
    let follower;
    return () => {
        const { owner: current, ended } = owner();
        const path = current?.sessionFile ?? (current ? locator.find(current.sessionId) : undefined);
        if (path && follower?.path !== path)
            follower = new SessionLogFollower(path);
        return { current, ended, view: path && follower ? follower.refresh() : undefined };
    };
}
const HUD_TITLES = { strip: "OmO Dashboard", todo: "OmO Todo", stats: "OmO Session", quota: "OmO Quota" };
/**
 * The bottom row. `strip` draws Todo | Session | Quota in one pane (earlier versions' layout); `todo`,
 * `stats` and `quota` each draw one of them in its own pane. The strip and the Todo pane keep the
 * row's height (their top border); the Session and Quota panes keep their own width (their left border),
 * so the Todo pane gets what the other two leave.
 */
export function sessionPaneRenderer(options, part = "strip") {
    const clock = () => options.now?.() ?? Date.now();
    const session = sessionFollower(options);
    const title = titler(options);
    const config = throttle(2_000, clock, () => readDashboardConfig(options.dataDir));
    const size = part === "stats" ? undefined : sizerFor(options, part === "quota" ? "width" : "height");
    // The Todo pane is the row's leftmost: it sets its width through its right border; Quota, the rightmost, through its left.
    const todoWidth = part === "todo" ? sizerFor(options, "width", "end") : undefined;
    const sessionBeside = paneAlive(options, hudPaneStatePath(options.dataDir, "stats"), clock);
    let sessionId = "";
    const watchdog = throttle(1_000, clock, () => (sessionId ? readWatchdogState(options.dataDir, sessionId) : undefined));
    const hud = throttle(1_000, clock, () => readHud(options.dataDir, options.ownerPane));
    const identityOf = mtimeCache((path) => readJson(path, { pid: 0, providers: {} }));
    // Quota pane: the provider line under the pointer, or clicked, shows each account's usage below it.
    const quotaRows = new Map();
    let hovered;
    let pinned;
    let memory = { saves: [] };
    let memoryAt = Number.NEGATIVE_INFINITY;
    let memoryBusy = false;
    const refreshMemory = (status) => {
        memory = { ...memory, ...(status ? { status } : {}) };
        const repo = memoryRepoFromStatus(status);
        if (!repo || memoryBusy || clock() - memoryAt < 30_000)
            return;
        memoryBusy = true;
        memoryAt = clock();
        (options.memoryLog ?? gitLog)(repo)
            .then((out) => {
            memory = { ...memory, saves: parseMemoryLog(out) };
        })
            .catch(() => undefined)
            .finally(() => {
            memoryBusy = false;
        });
    };
    return {
        render(width, frame) {
            const now = clock();
            const { current, ended, view } = session();
            const settings = config();
            // Auto height fits the content (plus the pane's two border rows), never beyond the window-based size.
            const resize = (contentRows) => size?.(now, (area) => {
                const cap = dashboardSize(area, settings.stripHeight, "height");
                return settings.stripHeight === "auto" && contentRows !== undefined ? Math.min(cap, Math.max(SIZE_LIMITS.stripHeight[0], contentRows + 2)) : cap;
            }, String(settings.stripHeight));
            const progress = view ? todoProgress(view.todos) : { done: 0, total: 0 };
            const rows = options.rows?.() ?? 15;
            title(progress.total && (part === "strip" || part === "todo") ? `OmO Todo ${progress.done}/${progress.total}` : HUD_TITLES[part]);
            if (!current) {
                if (part === "strip" || part === "todo")
                    resize();
                return [` ${HUD_TITLES[part]}`, "", " waiting for the OmO session in this Herdr pane to report in…"];
            }
            sessionId = current.sessionId;
            const state = watchdog();
            const snapshot = hud();
            refreshMemory(snapshot?.statuses.memory);
            const selected = identityOf(sessionIdentityPath(options.dataDir, current.sessionId));
            const input = {
                view: view ?? emptyView(),
                quota: selectedQuota(options.quota(selected.pid === current.pid ? selected.providers : undefined), selected, current.pid),
                quotaMode: settings.quotaMode,
                ...(state ? { watchdog: state } : {}),
                ...(snapshot ? { hud: snapshot } : {}),
                memory,
                ...(current.cwd ? { cwd: current.cwd } : {}),
                ...(current.contextWindow ? { contextWindow: current.contextWindow } : {}),
                ended,
                now,
            };
            if (part === "strip") {
                resize(stripRowsWanted(input, width));
                return renderStrip(input, width, rows, frame);
            }
            // Widths are shared out across the row as the one-pane strip does, plus each pane's two border cells; Session gets the rest.
            if (part === "todo") {
                resize(hudRowsWanted(input));
                if (sessionBeside())
                    todoWidth?.(now, (area) => hudColumnWidths(input, area.width, rows).todo + 2, "auto");
                return fit(todoColumnLines(input, width, rows, frame), width, rows);
            }
            if (part === "stats")
                return fit(sessionColumnLines(input, width), width, rows);
            size?.(now, (area) => hudColumnWidths(input, area.width, rows).quota + 2, "auto");
            const focus = hovered ?? pinned;
            return fit(quotaColumnLines(input, width, rows, { ...(focus ? { focus } : {}), rows: quotaRows }), width, rows);
        },
        onKey(key) {
            if (key === "q" || key === "\u0003")
                return "quit";
            if (part !== "quota")
                return undefined;
            for (const event of pointerEvents(key)) {
                const provider = quotaRows.get(event.row);
                if (event.kind === "move")
                    hovered = provider;
                else
                    pinned = provider && provider !== pinned ? provider : undefined;
            }
            return undefined;
        },
        intervalMs: () => PANE_IDLE_MS,
        ...(part === "quota" ? { mouse: "hover" } : {}),
    };
}
/**
 * The small pane on top of the agent column: time, date, zone and the main session's model. It
 * keeps its own height through its bottom border (the roster is below it).
 */
export function clockPaneRenderer(options) {
    const clock = () => options.now?.() ?? Date.now();
    const session = sessionFollower(options);
    const title = titler(options);
    const size = sizerFor(options, "height", "end");
    const hud = throttle(1_000, clock, () => readHud(options.dataDir, options.ownerPane));
    const rosterBelow = paneAlive(options, rosterPaneStatePath(options.dataDir), clock);
    const owner = throttle(1_000, clock, () => readOwner(options.dataDir, options.ownerPane));
    // OmO appends every message to the session log, so its mtime is when the last message ran.
    const lastRun = throttle(1_000, clock, () => {
        const file = owner()?.sessionFile;
        if (!file)
            return undefined;
        try {
            return statSync(file).mtimeMs;
        }
        catch {
            return undefined;
        }
    });
    return {
        render(width) {
            const now = clock();
            const snapshot = hud();
            const lastRunAt = lastRun();
            const running = snapshot?.now !== undefined && !/^idle|^waiting|^paused/.test(snapshot.now);
            // The session log is only followed when the HUD snapshot names no model.
            const model = snapshot?.model ?? session().view?.usage.model;
            const sessionId = owner()?.sessionId;
            title("OmO Clock");
            if (rosterBelow())
                size?.(now, () => CLOCK_ROWS, "auto");
            return renderClock({ now, running, ...(lastRunAt === undefined ? {} : { lastRunAt }), ...(model ? { model } : {}), ...(snapshot?.provider ? { provider: snapshot.provider } : {}), ...(sessionId ? { sessionId } : {}), ...(snapshot?.fastMode === undefined ? {} : { fastMode: snapshot.fastMode }), ...(snapshot?.omoVersion ? { omoVersion: snapshot.omoVersion } : {}), ...(snapshot?.omoUpdateVersion ? { omoUpdateVersion: snapshot.omoUpdateVersion } : {}) }, width, options.rows?.() ?? CLOCK_ROWS - 2);
        },
        intervalMs: () => PANE_IDLE_MS,
        onKey: (key) => (key === "q" || key === "\u0003" ? "quit" : undefined),
    };
}
/**
 * The agent column's roster: every subagent of the session, click or 1-9 to (re)open one in the
 * column. It keeps the column's width (its left border); q closes the whole column.
 */
export function rosterPaneRenderer(options) {
    const clock = () => options.now?.() ?? Date.now();
    const session = sessionFollower(options);
    const title = titler(options);
    const config = throttle(2_000, clock, () => readDashboardConfig(options.dataDir));
    const size = sizerFor(options, "width");
    const subagents = new Subagents(options);
    const slotsOf = slotReader(options);
    const handoffs = new HandoffWatch(options.dataDir);
    const runnersOf = throttle(2_000, clock, () => handoffs.rows(clock()));
    let animating = false;
    const rows = new Map();
    const keys = new Map();
    let listed = [];
    let jobs = [];
    let notice;
    let sessionId = "";
    let cwd;
    let agentScope = "";
    let agentsAt = Number.NEGATIVE_INFINITY;
    let agentList = [];
    const jobsDoc = throttle(1_000, clock, () => readJobs(options.dataDir, options.ownerPane));
    const herdr = () => new Herdr(options.run ?? defaultRunner, options.ownerPane);
    // The tab this roster sits in, looked up once Herdr answers: the navigator copy marks its agent as "here".
    let myTab;
    let myTabAsked = Number.NEGATIVE_INFINITY;
    const tabOfSelf = () => {
        if (!myTab && options.selfPane && clock() - myTabAsked >= 3_000) {
            myTabAsked = clock();
            herdr()
                .paneInfo(options.selfPane)
                .then(({ tabId }) => {
                myTab = tabId;
            })
                .catch(() => undefined);
        }
        return myTab;
    };
    const goHome = () => {
        void herdr()
            .paneInfo(options.ownerPane)
            .then(({ tabId }) => (tabId ? herdr().focusTab(tabId) : undefined))
            .catch((error) => {
            notice = { text: error instanceof Error ? error.message : String(error), until: clock() + 6_000 };
        });
    };
    const open = (task) => {
        if (!task)
            return;
        notice = { text: `opening ${agentLabel(task)}…`, until: clock() + 4_000 };
        const roster = options.selfPane;
        showAgentPane({ herdr: herdr(), dataDir: options.dataDir, ownerPane: options.ownerPane, roster: async () => roster }, task, config().maxAgentPanes)
            .then(({ opened }) => {
            notice = { text: `${agentLabel(task)}: ${opened ? "opened in a new tab" : "tab brought to the front"}`, until: clock() + 4_000 };
        })
            .catch((error) => {
            notice = { text: error instanceof Error ? error.message : String(error), until: clock() + 6_000 };
        });
    };
    const openJob = (job) => {
        notice = { text: `opening ${job.description}…`, until: clock() + 4_000 };
        const roster = options.selfPane;
        showJobPane({ herdr: herdr(), dataDir: options.dataDir, ownerPane: options.ownerPane, roster: async () => roster }, job, config().maxAgentPanes)
            .then(({ opened }) => {
            notice = { text: `${job.description}: ${opened ? "opened in a new tab" : "tab brought to the front"}`, until: clock() + 4_000 };
        })
            .catch((error) => {
            notice = { text: error instanceof Error ? error.message : String(error), until: clock() + 6_000 };
        });
    };
    const openKey = (key) => {
        if (key === OMO_ROW)
            return goHome();
        const job = jobs.find((entry) => jobKey(entry) === key);
        if (job)
            return openJob(job);
        open(listed.find((task) => task.id === key));
    };
    return {
        render(width, frame) {
            const now = clock();
            animating = false;
            const { current, ended } = session();
            const settings = config();
            size?.(now, (area) => dashboardSize(area, settings.columnWidth, "width"), String(settings.columnWidth));
            if (!current)
                return [" OmO Agents", "", " waiting for the OmO session in this Herdr pane to report in…"];
            sessionId = current.sessionId;
            cwd = current.cwd;
            const scope = goalScope(current.sessionDir, sessionId);
            const scopeKey = `${sessionId}:${scope?.id ?? ""}`;
            if (scopeKey !== agentScope || now - agentsAt >= 1_500) {
                agentList = subagents.of(sessionId, now, cwd, scope?.startedAt);
                agentScope = scopeKey;
                agentsAt = now;
            }
            listed = agentList;
            const doc = jobsDoc();
            jobs = doc?.sessionId === current.sessionId ? doc.jobs.filter((job) => !scope || job.endedAt === undefined || job.startedAt >= scope.startedAt) : [];
            const running = listed.filter((task) => task.state === "running").length;
            const background = jobs.filter((job) => job.endedAt === undefined).length;
            const runners = runnersOf();
            animating = running > 0 || jobs.some((job) => job.kind === "background" && job.endedAt === undefined) || runners.some((run) => run.live);
            title(`OmO Agents${running ? ` ${running} running` : ""}${background ? ` · ${background} background` : ""}`);
            const slots = slotsOf();
            const paneByTask = Object.fromEntries(slots.flatMap((slot) => (slot.taskId ? [[slot.taskId, slot.paneId]] : [])));
            const note = notice && notice.until > now ? notice.text : undefined;
            const tab = options.navigator ? tabOfSelf() : undefined;
            const here = options.navigator ? slots.find((slot) => tab && slot.tabId === tab)?.taskId : OMO_ROW;
            return renderRoster({ tasks: listed, jobs, runners, paneByTask, limit: settings.maxAgentPanes, rows, keys, now, ended, ...(note ? { notice: note } : {}), ...(here ? { here } : {}), ...(options.navigator ? { navigator: true } : {}) }, width, options.rows?.() ?? 20, frame);
        },
        onKey(key) {
            if (key === "q" && options.navigator) {
                // In an agent's tab, q closes that tab (the agent's view with it), never the session's column.
                const self = options.selfPane;
                if (self) {
                    void herdr()
                        .paneInfo(self)
                        .then(({ tabId }) => (tabId ? herdr().closeTab(tabId) : undefined))
                        .catch(() => undefined);
                }
                return "quit";
            }
            if (key === "q") {
                // q closes the column (the clock pane and this roster) and the agents' tabs; the session gets its width back once.
                void closeAgentPanes({ herdr: herdr(), dataDir: options.dataDir, ownerPane: options.ownerPane })
                    .catch(() => 0)
                    .then(() => new ManagedPane(herdr(), clockPaneStatePath(options.dataDir)).close())
                    .catch(() => false)
                    .then(() => (options.selfPane ? herdr().close(options.selfPane) : undefined))
                    .catch(() => undefined);
                return "quit";
            }
            if (key === "\u0003")
                return "quit";
            if (key === "0" || key === "o")
                goHome();
            if (/^[1-9]$/.test(key))
                openKey(keys.get(key));
            for (const row of clickedRows(key))
                openKey(rows.get(row));
            return undefined;
        },
        intervalMs: () => (animating ? PANE_ANIMATING_MS : PANE_IDLE_MS),
        mouse: true,
    };
}
const PAGE_UP = "\x1b[5~";
const PAGE_DOWN = "\x1b[6~";
/**
 * One subagent's live work, filling the tab the dashboard opened for it; it follows reassignment on
 * its own, keeps the tab's label in step with the agent's state, and leads back to the OmO session's tab.
 */
/**
 * The input of a subagent's tab, which works like OmO's own: typed text is a message to that subagent,
 * Enter sends it through the session's inbox, and the line under it shows how the send went.
 */
export function agentChat(options, clock = Date.now) {
    let draft = "";
    let note;
    let waiting;
    const clean = (text) => text.replace(/\r\n?/g, "\n").replace(/[\x00-\x09\x0b-\x1f\x7f]/g, "");
    const send = (taskId) => {
        const text = draft.trim();
        if (!text)
            return false;
        const dir = inboxDir(options.dataDir, options.ownerPane);
        waiting = { id: postAgentMessage(dir, taskId, text, clock()), dir, at: clock() };
        draft = "";
        note = { text: "sending…" };
        return true;
    };
    return {
        composer(now) {
            if (waiting) {
                const receipt = takeReceipt(waiting.dir, waiting.id);
                if (receipt) {
                    waiting = undefined;
                    note = receipt.ok
                        ? { text: receipt.via === "agent" ? "sent to the agent" : "sent through OmO, which passes it on (and resumes a finished agent)", until: now + 8_000 }
                        : { text: `not sent: ${receipt.error ?? "unknown error"}`, error: true, until: now + 15_000 };
                }
                else if (now - waiting.at > 15_000)
                    note = { text: "waiting for OmO to pick it up (is the session closed?)", error: true };
            }
            if (note?.until !== undefined && now > note.until)
                note = undefined;
            return { draft, ...(note ? { note: note.text, ...(note.error ? { error: true } : {}) } : {}) };
        },
        /** `sent` after Enter sent a message, `close` when ctrl+c meets an empty input. */
        key(key, taskId) {
            if (key === "\u0003") {
                if (!draft)
                    return "close";
                draft = "";
                return undefined;
            }
            if (key.includes("\x1b[200~")) {
                draft += clean(key.replace(/\x1b\[20[01]~/g, ""));
                return undefined;
            }
            if (key === "\x1b")
                draft = "";
            else if (key === "\x7f" || key === "\b")
                draft = Array.from(draft).slice(0, -1).join("");
            else if (key === "\x17")
                draft = draft.replace(/\S*\s*$/, "");
            else if (key === "\x15")
                draft = "";
            else if (key.startsWith("\x1b"))
                return undefined;
            else {
                const [typed, ...rest] = key.split("\r");
                draft += clean(typed ?? "");
                if (rest.length > 0)
                    return send(taskId) ? "sent" : undefined;
            }
            return undefined;
        },
    };
}
export function agentPaneRenderer(options) {
    const clock = () => options.now?.() ?? Date.now();
    const owner = owners(options);
    const title = titler(options);
    const subagents = new Subagents(options);
    const slots = slotReader(options);
    const slot = () => slots().find((s) => s.paneId === options.selfPane);
    let animating = false;
    const jobsDoc = throttle(1_000, clock, () => readJobs(options.dataDir, options.ownerPane));
    let ownerSession;
    let scroll = 0;
    let maxScroll = 0;
    let shownTask = "";
    let tabLabel;
    const herdr = new Herdr(options.run ?? defaultRunner, options.selfPane);
    const labelTab = (tabId, label) => {
        if (!tabId || label === tabLabel)
            return;
        tabLabel = label;
        herdr.renameTab(tabId, label).catch(() => {
            tabLabel = undefined;
        });
    };
    const backToOmo = () => {
        void herdr
            .paneInfo(options.ownerPane)
            .then(({ tabId }) => (tabId ? herdr.focusTab(tabId) : undefined))
            .catch(() => undefined);
    };
    const page = () => Math.max(1, Math.floor((options.rows?.() ?? 14) / 2));
    const chat = agentChat(options, clock);
    return {
        render(width, frame) {
            const now = clock();
            const mine = slot();
            const taskId = mine?.taskId ?? "";
            if (taskId !== shownTask) {
                shownTask = taskId;
                scroll = 0;
            }
            const { owner: current, ended } = owner();
            if (isJobKey(taskId)) {
                // A job's reports live in the session's own log, so its tab follows that log rather than a child's.
                const currentJob = jobsDoc()?.jobs.find((entry) => jobKey(entry) === taskId);
                const job = currentJob ?? mine?.job;
                ownerSession ??= sessionFollower(options);
                const events = ownerSession().view?.jobEvents[taskId] ?? [];
                const label = job ? jobTabLabel(job) : "OmO Job";
                title(label);
                labelTab(mine?.tabId, label);
                animating = job !== undefined && job.kind === "background" && job.endedAt === undefined;
                const out = renderJobPane({ ...(job ? { job } : {}), events, now, scroll, ended, archived: !currentJob && !!job }, width, options.rows?.() ?? 14, frame);
                maxScroll = out.maxScroll;
                return out.lines;
            }
            const task = taskId ? subagents.one(taskId, now, current?.cwd) : undefined;
            const label = task ? agentTabLabel(task) : "OmO Agent";
            title(task ? `${label.slice(0, 1)} ${agentLabel(task)}` : label);
            labelTab(mine?.tabId, label);
            animating = task?.state === "running" || (task?.view?.feed.some((item) => item.kind === "tool" && item.status === "running") ?? false);
            const out = renderAgentPane({ ...(task ? { task } : {}), now, scroll, ended, ...(task ? { composer: chat.composer(now) } : {}) }, width, options.rows?.() ?? 14, frame);
            maxScroll = out.maxScroll;
            return out.lines;
        },
        onKey(key) {
            const closeTab = () => {
                // Closes this agent's tab, not just its view; the sync forgets tabs that are gone.
                const tabId = slot()?.tabId;
                if (tabId)
                    void herdr.closeTab(tabId).catch(() => undefined);
                else if (options.selfPane)
                    void herdr.close(options.selfPane).catch(() => undefined);
                return "quit";
            };
            const taskId = slot()?.taskId ?? "";
            if (taskId && !isJobKey(taskId)) {
                const scrollKeys = {
                    "\x1b[A": () => (scroll = Math.min(maxScroll, scroll + 1)),
                    "\x1b[B": () => (scroll = Math.max(0, scroll - 1)),
                    [PAGE_UP]: () => (scroll = Math.min(maxScroll, scroll + page())),
                    [PAGE_DOWN]: () => (scroll = Math.max(0, scroll - page())),
                    "\x1b[H": () => (scroll = maxScroll),
                    "\x1b[F": () => (scroll = 0),
                };
                const scrolled = scrollKeys[key];
                if (scrolled) {
                    scrolled();
                    return undefined;
                }
                if (key.startsWith("\x1b[<")) {
                    for (const { x, row } of clickedCells(key))
                        if (row === (options.rows?.() ?? 14) - 1 && x < 8)
                            backToOmo();
                    return undefined;
                }
                if (key === "\x0f") {
                    backToOmo();
                    return undefined;
                }
                const outcome = chat.key(key, taskId);
                if (outcome === "sent")
                    scroll = 0;
                return outcome === "close" ? closeTab() : undefined;
            }
            if (key === "q")
                return closeTab();
            if (key === "\u0003")
                return "quit";
            if (key === "o")
                backToOmo();
            for (const { x, row } of clickedCells(key)) {
                if (row === (options.rows?.() ?? 14) - 1 && x < 8)
                    backToOmo();
            }
            if (key === "k" || key === "\x1b[A")
                scroll = Math.min(maxScroll, scroll + 1);
            else if (key === "j" || key === "\x1b[B")
                scroll = Math.max(0, scroll - 1);
            else if (key === PAGE_UP || key === "b")
                scroll = Math.min(maxScroll, scroll + page());
            else if (key === PAGE_DOWN || key === " ")
                scroll = Math.max(0, scroll - page());
            else if (key === "G" || key === "\x1b[F")
                scroll = 0;
            else if (key === "g" || key === "\x1b[H")
                scroll = maxScroll;
            return undefined;
        },
        intervalMs: () => (animating ? PANE_ANIMATING_MS : PANE_IDLE_MS),
        mouse: true,
    };
}
