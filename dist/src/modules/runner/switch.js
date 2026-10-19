import { clickedRows } from "../dashboard/watch.js";
export function switchRows(statuses) {
    const rows = [];
    for (const status of statuses) {
        rows.push({ kind: "runner", runner: status.runner, status });
        const sessions = [...status.sessions].sort((a, b) => Number(b.live) - Number(a.live) || b.lastAt - a.lastAt);
        if (sessions.length === 0)
            rows.push({ kind: "empty", runner: status.runner, status });
        for (const session of sessions)
            rows.push({ kind: "session", runner: status.runner, status, session });
    }
    return rows;
}
export function ago(ms, now) {
    const s = Math.max(0, Math.round((now - ms) / 1000));
    if (s < 60)
        return `${s}s`;
    if (s < 3600)
        return `${Math.round(s / 60)}m`;
    if (s < 86400)
        return `${Math.round(s / 3600)}h`;
    return `${Math.round(s / 86400)}d`;
}
export function renderRunnerLine(status, width) {
    const name = status.runner.name;
    if (!status.up)
        return fit(`\u25cf ${name}  DOWN${status.error ? `  ${status.error}` : ""}`, width);
    const live = status.sessions.filter((s) => s.live).length;
    const load = status.load1 !== undefined && status.cores ? `load ${status.load1.toFixed(1)}/${status.cores}` : "";
    const mem = status.availMb !== undefined ? `${(status.availMb / 1024).toFixed(0)}G free` : "";
    return fit(`\u25cf ${name}  ${live} live  ${load}  ${mem}  ${status.omoVersion ?? ""}`.replace(/\s+$/, ""), width);
}
export function renderSessionLine(session, width, now, selected) {
    const mark = selected ? "\u276f" : " ";
    const state = session.live ? "\u25b6" : "\u25cb";
    const repo = session.cwd.split("/").pop() ?? session.cwd;
    const flow = session.workflow ? ` [${session.workflow}]` : "";
    const head = `${mark} ${state} ${repo}${flow} ${session.title || session.id.slice(0, 8)}`;
    const tail = `${ago(session.lastAt, now)}`;
    const room = width - head.length - tail.length - 1;
    const last = room > 12 && session.last ? ` ${session.last.slice(0, room - 1)}` : "";
    return fit(`${head}${last}${" ".repeat(Math.max(1, width - head.length - last.length - tail.length))}${tail}`, width);
}
function fit(text, width) {
    return text.length > width ? `${text.slice(0, Math.max(0, width - 1))}\u2026` : text;
}
/** A Herdr pane listing every runner and its sessions; j/k or arrows move, Enter jumps, r refreshes, q quits. */
export function switcherPane(options) {
    const now = options.now ?? Date.now;
    let statuses = [];
    let rows = [];
    let selected = 0;
    let refreshedAt = Number.NEGATIVE_INFINITY;
    let refreshing;
    let message = "loading runners\u2026";
    let rowOffsets = [];
    const refresh = () => {
        if (refreshing)
            return refreshing;
        refreshing = options
            .refresh()
            .then((next) => {
            statuses = next;
            rows = switchRows(statuses);
            const selectable = rows.map((row, index) => (row.kind === "session" ? index : -1)).filter((i) => i >= 0);
            if (!selectable.includes(selected))
                selected = selectable[0] ?? 0;
            message = "";
        })
            .catch((error) => {
            message = `refresh failed: ${String(error instanceof Error ? error.message : error).split("\n")[0]}`;
        })
            .finally(() => {
            refreshedAt = now();
            refreshing = undefined;
        });
        return refreshing;
    };
    const move = (delta) => {
        const selectable = rows.map((row, index) => (row.kind === "session" ? index : -1)).filter((i) => i >= 0);
        if (selectable.length === 0)
            return;
        const at = Math.max(0, selectable.indexOf(selected));
        selected = selectable[Math.min(selectable.length - 1, Math.max(0, at + delta))] ?? selected;
    };
    const jump = () => {
        const row = rows[selected];
        if (!row || row.kind !== "session")
            return;
        message = `opening ${row.session?.title.slice(0, 40) ?? row.session?.id}\u2026`;
        options
            .jump(row)
            .then((result) => {
            message = result;
        })
            .catch((error) => {
            message = `jump failed: ${String(error instanceof Error ? error.message : error).split("\n")[0]}`;
        });
    };
    return {
        mouse: true,
        intervalMs: () => (options.refreshMs ?? 15_000) / 3,
        rows: () => rows,
        selected: () => selected,
        render(width) {
            if (now() - refreshedAt >= (options.refreshMs ?? 15_000))
                void refresh();
            const lines = [fit(`OmO runners  ${rows.filter((r) => r.kind === "session" && r.session?.live).length} live sessions   j/k move  Enter jump  r refresh  q quit`, width), ""];
            rowOffsets = [];
            rows.forEach((row, index) => {
                rowOffsets[index] = lines.length;
                if (row.kind === "runner" && row.status)
                    lines.push(renderRunnerLine(row.status, width));
                else if (row.kind === "empty")
                    lines.push(fit("    (no sessions)", width));
                else if (row.session)
                    lines.push(renderSessionLine(row.session, width, now(), index === selected));
            });
            if (message)
                lines.push("", fit(message, width));
            return lines;
        },
        onKey(key) {
            if (key === "q" || key === "\u0003")
                return "quit";
            if (key === "j" || key === "\u001b[B")
                move(1);
            else if (key === "k" || key === "\u001b[A")
                move(-1);
            else if (key === "\r" || key === "\n")
                jump();
            else if (key === "r") {
                refreshedAt = Number.NEGATIVE_INFINITY;
                void refresh();
            }
            else {
                for (const screenRow of clickedRows(key)) {
                    const index = rowOffsets.findIndex((offset) => offset === screenRow);
                    if (index >= 0 && rows[index]?.kind === "session") {
                        selected = index;
                        jump();
                    }
                }
            }
            return undefined;
        },
    };
}
