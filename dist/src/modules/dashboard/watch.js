import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { collectTasks, sessionTasks, taskDirs, taskFromRecord } from "../activity/collect.js";
import { SessionLocator } from "../activity/detail.js";
import { processAlive } from "../herdr/runtime.js";
import { defaultRunner, Herdr } from "../../shared/herdr.js";
import { agentTabLabel, jobTabLabel } from "./agents.js";
import { inboxDir, postMessage as postAgentMessage, takeReceipt } from "./agent-inbox.js";
import { isJobKey, jobKey } from "./jobs.js";
import { readJobs, readSlots, slotsPath, readOwner } from "./config.js";
import { emptyView, SessionLogFollower } from "./log.js";
import { agentLabel, renderAgentPane, renderJobPane } from "./render.js";
/** How long a pane waits between frames: quick only while a spinner is on screen, slow otherwise. */
export const PANE_ANIMATING_MS = 250;
export const PANE_IDLE_MS = 1_000;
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
        return { ...task, view, sessionFile: path, ...(window ? { contextWindow: window } : {}),
            ...(tokens !== undefined && window ? { live: { contextTokens: tokens, contextPercent: Math.min(100, (tokens / window) * 100) } } : {}) };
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
