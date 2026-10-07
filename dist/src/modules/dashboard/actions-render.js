import { color as c, truncateToWidth, visibleWidth } from "../../shared/ansi.js";
import { formatDuration } from "../usage/util.js";
import { fit } from "./render.js";
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const CARET = "▏";
/** Private-use marker that survives wrapping as an ordinary one-cell character. */
const CARET_MARK = "\uE000";
const INDENT = " ";
/** Full hint first; a narrow pane falls back to the compact one so the closing key is never cut off. */
const HINTS = {
    list: ["↑↓ jk pick · enter/click open · h history · q close", "↑↓ pick · enter open · h hist · q close"],
    detail: ["e edit · c copy · r reset draft · esc back", "e edit · c copy · r reset · esc back"],
    edit: ["type to edit · enter newline · esc done", "type · enter newline · esc done"],
    history: ["esc back", "esc back"],
};
function hintLine(mode, width) {
    const [full, compact] = HINTS[mode];
    const text = visibleWidth(full) + 1 <= width ? full : compact;
    return truncateToWidth(c.dim(` ${text}`), width);
}
const SECTIONS = [
    { kind: "needs-input", title: "Needs input", glyph: "?", label: "needs input", tone: c.teal },
    { kind: "blocked", title: "Blocked", glyph: "✗", label: "blocked", tone: c.bad },
    { kind: "unrun", title: "Not started", glyph: "○", label: "not started", tone: c.dim },
];
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function clean(text) {
    return text
        .replace(/\r\n?/g, "\n")
        .replace(/\t/g, "  ")
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}
function oneLine(text) {
    return clean(text).replace(/\s+/g, " ").trim();
}
function breakWord(word, width) {
    const out = [];
    let line = "";
    let used = 0;
    for (const { segment } of segmenter.segment(word)) {
        const cells = visibleWidth(segment);
        if (used + cells > width && line !== "") {
            out.push(line);
            line = "";
            used = 0;
        }
        line += segment;
        used += cells;
    }
    if (line !== "")
        out.push(line);
    return out;
}
/** Word wrap by terminal cell width; words wider than the line are broken by grapheme. */
export function wrapText(text, width) {
    if (width <= 0)
        return [];
    const out = [];
    for (const paragraph of clean(text).split("\n")) {
        let line = "";
        for (const word of paragraph.split(" ")) {
            if (word === "")
                continue;
            const pieces = visibleWidth(word) > width ? breakWord(word, width) : [word];
            for (const piece of pieces) {
                if (line === "")
                    line = piece;
                else if (visibleWidth(line) + 1 + visibleWidth(piece) <= width)
                    line += ` ${piece}`;
                else {
                    out.push(line);
                    line = piece;
                }
            }
        }
        out.push(line);
    }
    return out;
}
/** The Herdr pane title: "OmO Actions" plus counts when there are any. */
export function actionsTitle(open, needsInput) {
    if (open <= 0)
        return "OmO Actions";
    return `OmO Actions · ${open} open${needsInput > 0 ? ` · ${needsInput} need input` : ""}`;
}
function itemRow(prefix, title, right, width, bold) {
    const tail = ` ${right} `;
    const room = width - visibleWidth(prefix) - visibleWidth(tail) - 1;
    if (room < 4)
        return truncateToWidth(`${prefix}${bold ? c.bold(oneLine(title)) : oneLine(title)}`, width);
    const shown = truncateToWidth(oneLine(title), room);
    const gap = Math.max(1, width - visibleWidth(prefix) - visibleWidth(shown) - visibleWidth(tail));
    return `${prefix}${bold ? c.bold(shown) : shown}${" ".repeat(gap)}${c.dim(tail)}`;
}
function sectionOf(kind) {
    return SECTIONS.find((section) => section.kind === kind) ?? SECTIONS[2];
}
function listBody(open, view, width) {
    const body = [];
    let focus;
    for (const section of SECTIONS) {
        const group = open.filter((item) => item.kind === section.kind);
        if (group.length === 0)
            continue;
        body.push({ text: truncateToWidth(` ${c.accent("◆")} ${c.bold(section.title)} ${c.dim(String(group.length))}`, width) });
        for (const item of group) {
            const selected = item.id === view.selectedId;
            if (selected)
                focus = body.length;
            const prefix = ` ${selected ? c.accent("▸") : " "} ${section.tone(section.glyph)} `;
            body.push({ text: itemRow(prefix, item.title, formatDuration(view.now - item.firstSeen), width, selected), id: item.id });
        }
    }
    return focus === undefined ? { body } : { body, focus };
}
function historyBody(view, width) {
    const resolved = view.items.filter((item) => item.resolvedAt !== undefined).sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0));
    const body = [];
    let focus;
    if (resolved.length === 0)
        return { body: [{ text: c.dim(" nothing resolved yet") }] };
    body.push({ text: truncateToWidth(` ${c.accent("◆")} ${c.bold("Resolved")} ${c.dim(String(resolved.length))}`, width) });
    for (const item of resolved) {
        const selected = item.id === view.selectedId;
        if (selected)
            focus = body.length;
        const section = sectionOf(item.kind);
        const prefix = ` ${selected ? c.accent("▸") : " "} ${section.tone(section.glyph)} `;
        body.push({ text: itemRow(prefix, item.title, `resolved ${formatDuration(view.now - (item.resolvedAt ?? view.now))} ago`, width, selected), id: item.id });
    }
    return focus === undefined ? { body } : { body, focus };
}
function detailBody(view, width, editing) {
    const item = view.items.find((candidate) => candidate.id === view.selectedId);
    if (!item)
        return { body: [{ text: c.dim(" this action is no longer listed") }] };
    const section = sectionOf(item.kind);
    const inner = Math.max(1, width - INDENT.length);
    const body = [];
    for (const line of wrapText(item.title, inner))
        body.push({ text: `${INDENT}${c.bold(line)}` });
    body.push({ text: truncateToWidth(`${INDENT}${section.tone(section.glyph)} ${section.tone(section.label)}`, width) });
    body.push({ text: truncateToWidth(`${INDENT}${c.dim(`source ${oneLine(item.sourceId)}`)}`, width) });
    if (item.detail.trim() !== "")
        for (const line of wrapText(item.detail, inner))
            body.push({ text: `${INDENT}${line}` });
    body.push({ text: "" });
    body.push({ text: truncateToWidth(` ${c.accent("◇")} ${c.bold("draft")}${editing ? c.dim(" · editing") : ""}`, width) });
    const draft = view.draft ?? "";
    let focus;
    if (editing) {
        const at = Math.max(0, Math.min(draft.length, view.cursor ?? draft.length));
        const marked = `${clean(draft.slice(0, at))}${CARET_MARK}${clean(draft.slice(at))}`;
        for (const line of wrapText(marked, inner)) {
            if (focus === undefined && line.includes(CARET_MARK))
                focus = body.length;
            body.push({ text: `${INDENT}${line.replace(CARET_MARK, CARET)}` });
        }
    }
    else if (draft.trim() === "")
        body.push({ text: `${INDENT}${c.dim("(empty)")}` });
    else
        for (const line of wrapText(draft, inner))
            body.push({ text: `${INDENT}${line}` });
    return focus === undefined ? { body } : { body, focus };
}
/** Renders the pane as exactly `height` lines of at most `width` cells; the last line is always the hint. */
export function renderActionsPane(view, width, height, frame = 0) {
    view.rows?.clear();
    if (height <= 0)
        return [];
    if (width <= 0)
        return Array(height).fill("");
    const open = view.items.filter((item) => item.resolvedAt === undefined);
    const needs = open.filter((item) => item.kind === "needs-input").length;
    const head = [];
    if (view.mode === "history") {
        const count = view.items.length - open.length;
        head.push(truncateToWidth(` ${c.accent("◆")} ${c.bold("Actions")} ${c.dim(`history · ${count} resolved`)}`, width));
    }
    else
        head.push(truncateToWidth(` ${c.accent("◆")} ${c.bold("Actions")} ${c.dim(`${open.length} open · ${needs} need input`)}`, width));
    if (view.ended)
        head.push(truncateToWidth(c.warn(" the session that owned these actions has ended"), width));
    if (view.waiting)
        head.push(truncateToWidth(c.dim(` waiting for the OmO session in this Herdr pane to report in… ${SPINNER[frame % SPINNER.length] ?? ""}`), width));
    if (view.notice)
        head.push(truncateToWidth(` ${c.accent(oneLine(view.notice))}`, width));
    let built;
    if (view.mode === "history")
        built = historyBody(view, width);
    else if (view.mode === "list") {
        built = listBody(open, view, width);
        if (open.length === 0 && !view.waiting)
            built = { body: [{ text: c.dim(" nothing needs you right now") }] };
    }
    else
        built = detailBody(view, width, view.mode === "edit");
    const shownHead = head.slice(0, Math.max(0, height - 1));
    const visible = Math.max(0, height - 1 - shownHead.length);
    const { body, focus } = built;
    let scroll = Math.max(0, Math.min(view.scroll, Math.max(0, body.length - visible)));
    if (focus !== undefined && visible > 0 && (view.mode === "edit" || view.mode === "list" || view.mode === "history")) {
        if (focus < scroll)
            scroll = focus;
        else if (focus >= scroll + visible)
            scroll = focus - visible + 1;
    }
    const window = body.slice(scroll, scroll + visible);
    if (view.mode === "list" || view.mode === "history") {
        window.forEach((line, index) => {
            if (line.id !== undefined)
                view.rows?.set(shownHead.length + index, line.id);
        });
    }
    const lines = [...shownHead, ...window.map((line) => line.text)];
    const out = fit(lines, width, height - 1);
    out.push(hintLine(view.mode, width));
    return out;
}
