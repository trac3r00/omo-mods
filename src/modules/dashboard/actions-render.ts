import { color as c, truncateToWidth, visibleWidth } from "../../shared/ansi.ts";
import { formatDuration } from "../usage/util.ts";
import type { ActionKind, TrackedAction } from "./actions.ts";
import { fit } from "./render.ts";

export interface ActionsPaneView {
	mode: "list" | "detail" | "edit" | "history";
	items: readonly TrackedAction[];
	selectedId?: string;
	/** Text shown in detail (preview) and edit (editable) modes. */
	draft?: string;
	/** Caret index into `draft` in edit mode. */
	cursor?: number;
	/** One line of feedback. */
	notice?: string;
	/** No owner session has reported yet. */
	waiting: boolean;
	ended: boolean;
	now: number;
	/** Row offset the caller keeps; the renderer clamps it. */
	scroll: number;
	/** OUT: cleared and filled with screen row -> action id for clickable rows (list and history modes). */
	rows?: Map<number, string>;
}

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const CARET = "▏";
/** Private-use marker that survives wrapping as an ordinary one-cell character. */
const CARET_MARK = "\uE000";
const INDENT = " ";

/** Full hint first; a narrow pane falls back to the compact one so the closing key is never cut off. */
const HINTS: Readonly<Record<ActionsPaneView["mode"], readonly [full: string, compact: string]>> = {
	list: ["↑↓ jk pick · enter/click open · h history · q close", "↑↓ pick · enter open · h hist · q close"],
	detail: ["e edit · c copy · r reset draft · esc back", "e edit · c copy · r reset · esc back"],
	edit: ["type to edit · enter newline · esc done", "type · enter newline · esc done"],
	history: ["esc back", "esc back"],
};

function hintLine(mode: ActionsPaneView["mode"], width: number): string {
	const [full, compact] = HINTS[mode];
	const text = visibleWidth(full) + 1 <= width ? full : compact;
	return truncateToWidth(c.dim(` ${text}`), width);
}

interface Section {
	kind: ActionKind;
	title: string;
	glyph: string;
	label: string;
	tone: (text: string) => string;
}

const SECTIONS: readonly Section[] = [
	{ kind: "needs-input", title: "Needs input", glyph: "?", label: "needs input", tone: c.teal },
	{ kind: "blocked", title: "Blocked", glyph: "✗", label: "blocked", tone: c.bad },
	{ kind: "unrun", title: "Not started", glyph: "○", label: "not started", tone: c.dim },
];

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function clean(text: string): string {
	return text
		.replace(/\r\n?/g, "\n")
		.replace(/\t/g, "  ")
		.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}

function oneLine(text: string): string {
	return clean(text).replace(/\s+/g, " ").trim();
}

function breakWord(word: string, width: number): string[] {
	const out: string[] = [];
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
	if (line !== "") out.push(line);
	return out;
}

/** Word wrap by terminal cell width; words wider than the line are broken by grapheme. */
export function wrapText(text: string, width: number): string[] {
	if (width <= 0) return [];
	const out: string[] = [];
	for (const paragraph of clean(text).split("\n")) {
		let line = "";
		for (const word of paragraph.split(" ")) {
			if (word === "") continue;
			const pieces = visibleWidth(word) > width ? breakWord(word, width) : [word];
			for (const piece of pieces) {
				if (line === "") line = piece;
				else if (visibleWidth(line) + 1 + visibleWidth(piece) <= width) line += ` ${piece}`;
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
export function actionsTitle(open: number, needsInput: number): string {
	if (open <= 0) return "OmO Actions";
	return `OmO Actions · ${open} open${needsInput > 0 ? ` · ${needsInput} need input` : ""}`;
}

interface BodyLine {
	text: string;
	id?: string;
}

function itemRow(prefix: string, title: string, right: string, width: number, bold: boolean): string {
	const tail = ` ${right} `;
	const room = width - visibleWidth(prefix) - visibleWidth(tail) - 1;
	if (room < 4) return truncateToWidth(`${prefix}${bold ? c.bold(oneLine(title)) : oneLine(title)}`, width);
	const shown = truncateToWidth(oneLine(title), room);
	const gap = Math.max(1, width - visibleWidth(prefix) - visibleWidth(shown) - visibleWidth(tail));
	return `${prefix}${bold ? c.bold(shown) : shown}${" ".repeat(gap)}${c.dim(tail)}`;
}

function sectionOf(kind: ActionKind): Section {
	return SECTIONS.find((section) => section.kind === kind) ?? SECTIONS[2] as Section;
}

function listBody(open: readonly TrackedAction[], view: ActionsPaneView, width: number): { body: BodyLine[]; focus?: number } {
	const body: BodyLine[] = [];
	let focus: number | undefined;
	for (const section of SECTIONS) {
		const group = open.filter((item) => item.kind === section.kind);
		if (group.length === 0) continue;
		body.push({ text: truncateToWidth(` ${c.accent("◆")} ${c.bold(section.title)} ${c.dim(String(group.length))}`, width) });
		for (const item of group) {
			const selected = item.id === view.selectedId;
			if (selected) focus = body.length;
			const prefix = ` ${selected ? c.accent("▸") : " "} ${section.tone(section.glyph)} `;
			body.push({ text: itemRow(prefix, item.title, formatDuration(view.now - item.firstSeen), width, selected), id: item.id });
		}
	}
	return focus === undefined ? { body } : { body, focus };
}

function historyBody(view: ActionsPaneView, width: number): { body: BodyLine[]; focus?: number } {
	const resolved = view.items.filter((item) => item.resolvedAt !== undefined).sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0));
	const body: BodyLine[] = [];
	let focus: number | undefined;
	if (resolved.length === 0) return { body: [{ text: c.dim(" nothing resolved yet") }] };
	body.push({ text: truncateToWidth(` ${c.accent("◆")} ${c.bold("Resolved")} ${c.dim(String(resolved.length))}`, width) });
	for (const item of resolved) {
		const selected = item.id === view.selectedId;
		if (selected) focus = body.length;
		const section = sectionOf(item.kind);
		const prefix = ` ${selected ? c.accent("▸") : " "} ${section.tone(section.glyph)} `;
		body.push({ text: itemRow(prefix, item.title, `resolved ${formatDuration(view.now - (item.resolvedAt ?? view.now))} ago`, width, selected), id: item.id });
	}
	return focus === undefined ? { body } : { body, focus };
}

function detailBody(view: ActionsPaneView, width: number, editing: boolean): { body: BodyLine[]; focus?: number } {
	const item = view.items.find((candidate) => candidate.id === view.selectedId);
	if (!item) return { body: [{ text: c.dim(" this action is no longer listed") }] };
	const section = sectionOf(item.kind);
	const inner = Math.max(1, width - INDENT.length);
	const body: BodyLine[] = [];
	for (const line of wrapText(item.title, inner)) body.push({ text: `${INDENT}${c.bold(line)}` });
	body.push({ text: truncateToWidth(`${INDENT}${section.tone(section.glyph)} ${section.tone(section.label)}`, width) });
	body.push({ text: truncateToWidth(`${INDENT}${c.dim(`source ${oneLine(item.sourceId)}`)}`, width) });
	if (item.detail.trim() !== "") for (const line of wrapText(item.detail, inner)) body.push({ text: `${INDENT}${line}` });
	body.push({ text: "" });
	body.push({ text: truncateToWidth(` ${c.accent("◇")} ${c.bold("draft")}${editing ? c.dim(" · editing") : ""}`, width) });
	const draft = view.draft ?? "";
	let focus: number | undefined;
	if (editing) {
		const at = Math.max(0, Math.min(draft.length, view.cursor ?? draft.length));
		const marked = `${clean(draft.slice(0, at))}${CARET_MARK}${clean(draft.slice(at))}`;
		for (const line of wrapText(marked, inner)) {
			if (focus === undefined && line.includes(CARET_MARK)) focus = body.length;
			body.push({ text: `${INDENT}${line.replace(CARET_MARK, CARET)}` });
		}
	} else if (draft.trim() === "") body.push({ text: `${INDENT}${c.dim("(empty)")}` });
	else for (const line of wrapText(draft, inner)) body.push({ text: `${INDENT}${line}` });
	return focus === undefined ? { body } : { body, focus };
}

/** Renders the pane as exactly `height` lines of at most `width` cells; the last line is always the hint. */
export function renderActionsPane(view: ActionsPaneView, width: number, height: number, frame = 0): string[] {
	view.rows?.clear();
	if (height <= 0) return [];
	if (width <= 0) return Array<string>(height).fill("");
	const open = view.items.filter((item) => item.resolvedAt === undefined);
	const needs = open.filter((item) => item.kind === "needs-input").length;
	const head: string[] = [];
	if (view.mode === "history") {
		const count = view.items.length - open.length;
		head.push(truncateToWidth(` ${c.accent("◆")} ${c.bold("Actions")} ${c.dim(`history · ${count} resolved`)}`, width));
	} else head.push(truncateToWidth(` ${c.accent("◆")} ${c.bold("Actions")} ${c.dim(`${open.length} open · ${needs} need input`)}`, width));
	if (view.ended) head.push(truncateToWidth(c.warn(" the session that owned these actions has ended"), width));
	if (view.waiting) head.push(truncateToWidth(c.dim(` waiting for the OmO session in this Herdr pane to report in… ${SPINNER[frame % SPINNER.length] ?? ""}`), width));
	if (view.notice) head.push(truncateToWidth(` ${c.accent(oneLine(view.notice))}`, width));

	let built: { body: BodyLine[]; focus?: number };
	if (view.mode === "history") built = historyBody(view, width);
	else if (view.mode === "list") {
		built = listBody(open, view, width);
		if (open.length === 0 && !view.waiting) built = { body: [{ text: c.dim(" nothing needs you right now") }] };
	} else built = detailBody(view, width, view.mode === "edit");

	const shownHead = head.slice(0, Math.max(0, height - 1));
	const visible = Math.max(0, height - 1 - shownHead.length);
	const { body, focus } = built;
	let scroll = Math.max(0, Math.min(view.scroll, Math.max(0, body.length - visible)));
	if (focus !== undefined && visible > 0 && (view.mode === "edit" || view.mode === "list" || view.mode === "history")) {
		if (focus < scroll) scroll = focus;
		else if (focus >= scroll + visible) scroll = focus - visible + 1;
	}
	const window = body.slice(scroll, scroll + visible);
	if (view.mode === "list" || view.mode === "history") {
		window.forEach((line, index) => {
			if (line.id !== undefined) view.rows?.set(shownHead.length + index, line.id);
		});
	}
	const lines = [...shownHead, ...window.map((line) => line.text)];
	const out = fit(lines, width, height - 1);
	out.push(hintLine(view.mode, width));
	return out;
}
