import { color, pad, taskIcon, truncateToWidth, visibleWidth } from "../../shared/ansi.js";
import { formatDuration } from "../../shared/data.js";
const c = color;
let clockTz;
let clockFmt;
let lastClockSec = Number.NaN;
let lastClockText = "";
function formatClock(now) {
    if (!Number.isFinite(now) || Math.abs(now) > 8.64e15) {
        return new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    }
    const tz = process.env.TZ ?? "";
    const sec = Math.floor(now / 1000);
    if (clockFmt && tz === clockTz && sec === lastClockSec)
        return lastClockText;
    if (!clockFmt || tz !== clockTz) {
        clockTz = tz;
        clockFmt = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    }
    lastClockSec = sec;
    lastClockText = clockFmt.format(now);
    return lastClockText;
}
function agentDot(status) {
    if (status === "working")
        return c.teal("●");
    if (status === "blocked" || status === "waiting")
        return c.warn("●");
    if (status === "done")
        return c.ok("●");
    if (status === "idle")
        return c.dim("○");
    return c.faint("○");
}
function taskLine(task, now, width, frame) {
    const since = task.startedAt ?? task.updatedAt;
    const elapsed = task.state === "running" || task.state === "queued" ? formatDuration(now - since) : `${formatDuration(now - task.updatedAt)} ago`;
    const chips = [task.category, task.model].filter(Boolean).map((chip) => c.dim(`[${chip}]`)).join(" ");
    const indent = " ".repeat(Math.max(0, task.depth - 1) * 2);
    const head = `${indent} ${taskIcon(task.state, frame)} ${c.bold(task.summary || task.name)}`;
    const quietMs = now - task.updatedAt;
    const right = task.state === "running" && quietMs > 15 * 60_000 ? `${c.dim(elapsed)} ${c.warn(`· quiet ${formatDuration(quietMs)}`)}` : c.dim(elapsed);
    const gap = Math.max(1, width - visibleWidth(head) - visibleWidth(right) - 1);
    const lines = [truncateToWidth(`${head}${" ".repeat(gap)}${right}`, width)];
    if (chips || task.name !== task.summary)
        lines.push(truncateToWidth(`${indent}   ${c.faint(task.name)} ${chips}`, width));
    const detail = taskDetail(task);
    if (detail)
        lines.push(truncateToWidth(`${indent}   ${detail}`, width));
    return lines;
}
function compactTokens(n) {
    return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : String(n);
}
export function taskDetail(task) {
    const s = task.stats ?? {};
    const parts = [
        s.costUsd !== undefined ? `$${s.costUsd < 1 ? s.costUsd.toFixed(3) : s.costUsd.toFixed(2)}` : "",
        s.totalTokens !== undefined ? `${compactTokens(s.totalTokens)} tok` : "",
        s.toolCalls !== undefined ? `${s.toolCalls} tools` : "",
        s.tokensPerSecond !== undefined && s.tokensPerSecond > 0 ? `${Math.round(s.tokensPerSecond)} tok/s` : "",
        task.live?.contextPercent !== undefined ? `ctx ${Math.round(task.live.contextPercent)}%` : task.live?.contextTokens !== undefined ? `ctx ${compactTokens(task.live.contextTokens)}` : "",
    ].filter(Boolean);
    const tool = task.live?.tool ? c.teal(` ▸ ${task.live.tool}`) : "";
    return parts.length || tool ? `${c.dim(parts.join(" · "))}${tool}` : "";
}
export function renderActivity(snapshot, width, frame = 0, extra = [], options = {}) {
    const now = snapshot.at;
    let runningCount = 0;
    let staleCount = 0;
    for (const task of snapshot.tasks) {
        if (task.state === "running")
            runningCount++;
        else if (task.state === "stale")
            staleCount++;
    }
    let workingCount = 0;
    for (const agent of snapshot.agents) {
        if (agent.status === "working")
            workingCount++;
    }
    const clock = formatClock(now);
    const lines = [];
    const title = ` ${c.accent("◆")} ${c.bold("OmO Activity")}`;
    const stats = `${c.teal(`${runningCount} running`)} ${c.faint("·")} ${c.teal(`${workingCount} working`)} ${c.faint("·")} ${c.dim(clock)} `;
    lines.push(`${title}${" ".repeat(Math.max(1, width - visibleWidth(title) - visibleWidth(stats)))}${stats}`);
    lines.push(c.faint("─".repeat(width)));
    if (options.quota?.length) {
        lines.push(` ${c.bold("Quota")}`);
        for (const line of options.quota)
            lines.push(truncateToWidth(`   ${line}`, width));
        lines.push("");
    }
    lines.push(` ${c.bold("Background tasks")}`);
    const liveCount = snapshot.tasks.length - staleCount;
    if (liveCount === 0)
        lines.push(c.dim("   nothing running in the background"));
    for (const task of snapshot.tasks) {
        if (task.state === "stale")
            continue;
        const rendered = taskLine(task, now, width, frame);
        if (task.id === options.selectedTask && rendered[0])
            rendered[0] = `${c.accent("›")}${rendered[0].slice(1)}`;
        lines.push(...rendered);
    }
    if (staleCount > 0)
        lines.push(c.faint(`   + ${staleCount} stale record${staleCount === 1 ? "" : "s"} from sessions that are gone`));
    lines.push("");
    lines.push(` ${c.bold("Agents in Herdr")}`);
    if (!snapshot.herdr)
        lines.push(c.dim("   open OmO inside Herdr to see sibling agents"));
    else if (snapshot.herdrError)
        lines.push(c.bad(`   ${snapshot.herdrError}`));
    else if (snapshot.agents.length === 0)
        lines.push(c.dim("   no agents detected"));
    for (const agent of snapshot.agents) {
        const focus = agent.focused ? c.accent(" ◂") : "";
        const picked = agent.paneId === options.selectedPane;
        const name = picked ? c.accent(c.bold(agent.title || agent.agent)) : c.bold(agent.title || agent.agent);
        lines.push(truncateToWidth(`${picked ? c.accent("›") : " "}${agentDot(agent.status)} ${pad(name, Math.max(10, width - 30))} ${pad(c.dim(agent.status), 10)} ${c.faint(agent.paneId)}${focus}`, width));
    }
    if (extra.length > 0) {
        lines.push("");
        lines.push(...extra.map((line) => truncateToWidth(line, width)));
    }
    return lines;
}
