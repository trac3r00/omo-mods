const ESC = "\x1b[";
const ANSI = /\x1b\[[0-9;]*m/g;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** Node's CLI has no Bun.stringWidth: use grapheme clusters with terminal wide/fullwidth ranges. */
function cellWidth(text) {
    if (typeof Bun !== "undefined")
        return Bun.stringWidth(text);
    if (/^[\p{Mark}\p{Control}\p{Format}]*$/u.test(text))
        return 0;
    if (/\p{Emoji_Presentation}|\uFE0F/u.test(text))
        return 2;
    const cp = text.codePointAt(0) ?? 0;
    return cp >= 0x1100 && (cp <= 0x115f || cp === 0x2329 || cp === 0x232a ||
        (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
        (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0xfe10 && cp <= 0xfe19) || (cp >= 0xfe30 && cp <= 0xfe6f) ||
        (cp >= 0xff01 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) ||
        (cp >= 0x1b000 && cp <= 0x1b2ff) || (cp >= 0x20000 && cp <= 0x3fffd)) ? 2 : 1;
}
export function visibleWidth(text) {
    if (typeof Bun !== "undefined")
        return Bun.stringWidth(text);
    let width = 0;
    for (const { segment } of graphemes.segment(text.replace(ANSI, "")))
        width += cellWidth(segment);
    return width;
}
export function truncateToWidth(text, width) {
    if (width <= 0)
        return "";
    if (visibleWidth(text) <= width)
        return text;
    let out = "";
    let used = 0;
    const reset = text.includes("\x1b[") ? "\x1b[0m" : "";
    const parts = text.split(/(\x1b\[[0-9;]*m)/);
    for (const part of parts) {
        if (part.startsWith("\x1b[")) {
            out += part;
            continue;
        }
        for (const { segment } of graphemes.segment(part)) {
            const cells = cellWidth(segment);
            if (used + cells > width - 1)
                return `${out}${reset}…`;
            out += segment;
            used += cells;
        }
    }
    return out;
}
export function pad(text, width) {
    const w = visibleWidth(text);
    return w >= width ? truncateToWidth(text, width) : text + " ".repeat(width - w);
}
export const paint = (code, text) => `${ESC}${code}m${text}${ESC}0m`;
export const color = {
    accent: (t) => paint("38;5;141", t),
    teal: (t) => paint("38;5;79", t),
    ok: (t) => paint("38;5;114", t),
    warn: (t) => paint("38;5;221", t),
    bad: (t) => paint("38;5;203", t),
    dim: (t) => paint("38;5;244", t),
    faint: (t) => paint("38;5;238", t),
    bold: (t) => paint("1", t),
};
export const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
export function taskIcon(state, frame) {
    switch (state) {
        case "running": return color.teal(SPINNER[frame % SPINNER.length] ?? "•");
        case "queued": return color.dim("◌");
        case "done": return color.ok("✓");
        case "failed": return color.bad("✗");
        case "cancelled": return color.dim("⊘");
        case "interrupted": return color.warn("⏸");
        default: return color.faint("…");
    }
}
