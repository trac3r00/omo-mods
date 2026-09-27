import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { collectTasks, taskDirs, taskFromRecord } from "../activity/collect.js";
import { SessionLocator } from "../activity/detail.js";
import { processAlive } from "../herdr/runtime.js";
import { defaultRunner, Herdr } from "../../shared/herdr.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readWatchdogState } from "../control/watch-state.js";
import { memoryRepoFromStatus, parseMemoryLog, readHud } from "./hud.js";
import { closeAgentPanes, showAgentPane } from "./agents.js";
import { AutoSizer, wantedColumnCols, wantedStripRows } from "./autosize.js";
import { readDashboardConfig, readOwner, readSlots } from "./config.js";
import { todoProgress, SessionLogFollower } from "./log.js";
import { agentLabel, renderAgentPane, renderRoster, renderStrip } from "./render.js";
const gitLog = async (repo) => (await promisify(execFile)("git", ["-C", repo, "log", "-3", "--format=%ct%x09%s"], { timeout: 4_000 })).stdout;
/** Left-button presses in an SGR mouse report, as 0-based screen rows. */
export function clickedRows(input) {
    return [...input.matchAll(/\x1b\[<(\d+);\d+;(\d+)M/g)].filter((m) => Number(m[1]) === 0).map((m) => Number(m[2]) - 1);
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
function titler(options) {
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
class Subagents {
    locator;
    followers = new Map();
    options;
    constructor(options) {
        this.options = options;
        this.locator = new SessionLocator(options.sessionsDir);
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
            return task;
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
    of(sessionId, now, cwd) {
        const roots = this.roots(cwd);
        return collectTasks(now, roots)
            .filter((task) => task.state !== "stale" && task.sessions.includes(sessionId))
            .map((task) => this.enrich(task, roots));
    }
    one(taskId, now, cwd) {
        const roots = this.roots(cwd);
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
function throttle(ms, now, read) {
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
/** A pane's own sizer; sizing is cosmetic, so a failed Herdr call just waits for the next interval. */
function sizerFor(options, axis) {
    if (!options.selfPane)
        return undefined;
    const sizer = new AutoSizer(new Herdr(options.run ?? defaultRunner, options.selfPane), options.selfPane, axis);
    return (now, wantFor, setting) => {
        sizer.tick(now, wantFor, setting).catch(() => undefined);
    };
}
/** Follows the session a Herdr pane hosts: its log for todos and usage, and the owner pointer for identity. */
function sessionFollower(options) {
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
/** The bottom strip: Todo | Session | Quota. It keeps its own height (its top border) and nothing else. */
export function sessionPaneRenderer(options) {
    const clock = () => options.now?.() ?? Date.now();
    const session = sessionFollower(options);
    const title = titler(options);
    const config = throttle(2_000, clock, () => readDashboardConfig(options.dataDir));
    const size = sizerFor(options, "height");
    let sessionId = "";
    const watchdog = throttle(1_000, clock, () => (sessionId ? readWatchdogState(options.dataDir, sessionId) : undefined));
    const hud = throttle(1_000, clock, () => readHud(options.dataDir, options.ownerPane));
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
            const progress = view ? todoProgress(view.todos) : { done: 0, total: 0 };
            title(progress.total ? `OmO Todo ${progress.done}/${progress.total}` : "OmO Dashboard");
            if (!current || !view)
                return [" OmO Dashboard", "", " waiting for the OmO session in this Herdr pane to report in…"];
            sessionId = current.sessionId;
            const settings = config();
            size?.(now, (area) => (settings.stripHeight === "auto" ? wantedStripRows(area.height) : settings.stripHeight), String(settings.stripHeight));
            const state = watchdog();
            const snapshot = hud();
            refreshMemory(snapshot?.statuses.memory);
            return renderStrip({
                view,
                quota: options.quota(),
                quotaMode: settings.quotaMode,
                ...(state ? { watchdog: state } : {}),
                ...(snapshot ? { hud: snapshot } : {}),
                memory,
                ...(current.cwd ? { cwd: current.cwd } : {}),
                ...(current.contextWindow ? { contextWindow: current.contextWindow } : {}),
                ended,
                now,
            }, width, options.rows?.() ?? 15, frame);
        },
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
    const rows = new Map();
    let listed = [];
    let notice;
    let sessionId = "";
    let cwd;
    const agents = throttle(1_500, clock, () => subagents.of(sessionId, clock(), cwd));
    const herdr = () => new Herdr(options.run ?? defaultRunner, options.ownerPane);
    const open = (task) => {
        if (!task)
            return;
        notice = { text: `opening ${agentLabel(task)}…`, until: clock() + 4_000 };
        const roster = options.selfPane;
        showAgentPane({ herdr: herdr(), dataDir: options.dataDir, ownerPane: options.ownerPane, roster: async () => roster }, task, config().maxAgentPanes)
            .then(({ paneId, opened }) => {
            notice = { text: `${agentLabel(task)} ${opened ? "opened" : "is"} in ${paneId}`, until: clock() + 4_000 };
        })
            .catch((error) => {
            notice = { text: error instanceof Error ? error.message : String(error), until: clock() + 6_000 };
        });
    };
    return {
        render(width, frame) {
            const now = clock();
            const { current, ended } = session();
            if (!current)
                return [" OmO Agents", "", " waiting for the OmO session in this Herdr pane to report in…"];
            sessionId = current.sessionId;
            cwd = current.cwd;
            const settings = config();
            size?.(now, (area) => (settings.columnWidth === "auto" ? wantedColumnCols(area.width) : settings.columnWidth), String(settings.columnWidth));
            listed = agents();
            const running = listed.filter((task) => task.state === "running").length;
            title(running ? `OmO Agents ${running} running` : "OmO Agents");
            const paneByTask = Object.fromEntries(readSlots(options.dataDir, options.ownerPane).flatMap((slot) => (slot.taskId ? [[slot.taskId, slot.paneId]] : [])));
            const note = notice && notice.until > now ? notice.text : undefined;
            return renderRoster({ tasks: listed, paneByTask, limit: settings.maxAgentPanes, rows, now, ended, ...(note ? { notice: note } : {}) }, width, options.rows?.() ?? 20, frame);
        },
        onKey(key) {
            if (key === "q") {
                // q closes the column: its agent panes and this roster; the session gets its width back once.
                void closeAgentPanes({ herdr: herdr(), dataDir: options.dataDir, ownerPane: options.ownerPane })
                    .catch(() => 0)
                    .then(() => (options.selfPane ? herdr().close(options.selfPane) : undefined))
                    .catch(() => undefined);
                return "quit";
            }
            if (key === "\u0003")
                return "quit";
            if (/^[1-9]$/.test(key))
                open(listed[Number(key) - 1]);
            for (const row of clickedRows(key)) {
                const taskId = rows.get(row);
                if (taskId)
                    open(listed.find((task) => task.id === taskId));
            }
            return undefined;
        },
        mouse: true,
    };
}
const PAGE_UP = "\x1b[5~";
const PAGE_DOWN = "\x1b[6~";
/** One subagent's live work in the pane that the dashboard's tiler assigned it; it follows reassignment on its own. */
export function agentPaneRenderer(options) {
    const clock = () => options.now?.() ?? Date.now();
    const owner = owners(options);
    const title = titler(options);
    const subagents = new Subagents(options);
    const slotTask = throttle(1_000, clock, () => readSlots(options.dataDir, options.ownerPane).find((slot) => slot.paneId === options.selfPane)?.taskId ?? "");
    let scroll = 0;
    let maxScroll = 0;
    let shownTask = "";
    const page = () => Math.max(1, Math.floor((options.rows?.() ?? 14) / 2));
    return {
        render(width, frame) {
            const now = clock();
            const taskId = slotTask();
            if (taskId !== shownTask) {
                shownTask = taskId;
                scroll = 0;
            }
            const { owner: current, ended } = owner();
            const task = taskId ? subagents.one(taskId, now, current?.cwd) : undefined;
            title(task ? `${task.state === "running" ? "▶" : task.state === "done" ? "✓" : task.state === "failed" ? "✗" : "·"} ${agentLabel(task)}` : "OmO Agent");
            const out = renderAgentPane({ ...(task ? { task } : {}), now, scroll, ended }, width, options.rows?.() ?? 14, frame);
            maxScroll = out.maxScroll;
            return out.lines;
        },
        onKey(key) {
            if (key === "q") {
                // q closes this pane, not just its view; the tiler forgets panes that are gone.
                if (options.selfPane)
                    void new Herdr(options.run ?? defaultRunner, options.selfPane).close(options.selfPane).catch(() => undefined);
                return "quit";
            }
            if (key === "\u0003")
                return "quit";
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
    };
}
