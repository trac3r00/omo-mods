const ESC = "\x1b[";
const ANSI = /\x1b\[[0-9;]*m/g;
const ASCII_PRINTABLE = /^[\x20-\x7e]+$/;
const UNSAFE_SLICE_CHARS = /[\x00-\x1f\x7f-\x9f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200c\u200e\u200f\u2028-\u202f\u2060-\u206f\u3164\ufeff\uffa0]/;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** Node's CLI has no Bun.stringWidth: use grapheme clusters with terminal wide/fullwidth ranges. */
function cellWidth(text) {
    if (typeof Bun !== "undefined")
        return Bun.stringWidth(text);
    if (text.length === 1 && text >= " " && text <= "~")
        return 1;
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
    const plain = text.includes(ESC) ? text.replace(ANSI, "") : text;
    if (ASCII_PRINTABLE.test(plain))
        return plain.length;
    let width = 0;
    for (const { segment } of graphemes.segment(plain))
        width += cellWidth(segment);
    return width;
}
/** Find the end index (exclusive) of an SGR sequence `\x1b\[[0-9;]*m` starting at `at`, or -1. */
function sgrEnd(text, at) {
    let i = at + 2;
    const len = text.length;
    while (i < len) {
        const code = text.charCodeAt(i);
        if (code === 0x6d)
            return i + 1;
        if ((code < 0x30 || code > 0x39) && code !== 0x3b)
            return -1;
        i++;
    }
    return -1;
}
function mayBeZeroWidthAt(text, index) {
    const code = text.charCodeAt(index);
    if (code >= 0x20 && code <= 0x7e)
        return false;
    if (code >= 0xac00 && code <= 0xd7a3)
        return false;
    if (code >= 0x4e00 && code <= 0x9fff)
        return false;
    return true;
}
function clipSegment(part, remaining, line) {
    if (ASCII_PRINTABLE.test(part)) {
        if (part.length > remaining) {
            const take = Math.max(0, Math.floor(remaining));
            line.cells += take;
            return part.slice(0, take);
        }
        line.cells += part.length;
        return;
    }
    if (typeof Bun !== "undefined" && Number.isSafeInteger(remaining) && remaining > 0 && !UNSAFE_SLICE_CHARS.test(part)) {
        const cells = Bun.stringWidth(part);
        if (cells <= remaining) {
            line.cells += cells;
            return;
        }
        let prefix = Bun.sliceAnsi(part, 0, remaining);
        let pw = Bun.stringWidth(prefix);
        if (pw > remaining) {
            prefix = remaining > 1 ? Bun.sliceAnsi(part, 0, remaining - 1) : "";
            pw = prefix.length > 0 ? Bun.stringWidth(prefix) : 0;
            while (pw > remaining && prefix.length > 0) {
                let lastStart = 0;
                for (const seg of graphemes.segment(prefix))
                    lastStart = seg.index;
                prefix = prefix.slice(0, lastStart);
                pw = Bun.stringWidth(prefix);
            }
        }
        if (prefix.length < part.length && mayBeZeroWidthAt(part, prefix.length)) {
            for (const { segment } of graphemes.segment(part.slice(prefix.length))) {
                const c = Bun.stringWidth(segment);
                if (pw + c > remaining)
                    break;
                prefix += segment;
                pw += c;
            }
        }
        line.cells += pw;
        return prefix;
    }
    let used = 0;
    for (const { segment, index } of graphemes.segment(part)) {
        const cells = cellWidth(segment);
        if (used + cells > remaining) {
            line.cells += used;
            return part.slice(0, index);
        }
        used += cells;
    }
    line.cells += used;
}
function truncateCore(text, width, fill) {
    if (width <= 0)
        return "";
    const total = visibleWidth(text);
    if (total <= width)
        return fill && total < width ? text + " ".repeat(width - total) : text;
    const line = { cells: 0 };
    let esc = text.indexOf(ESC);
    const suffix = esc === -1 ? "…" : "\x1b[0m…";
    let result = text;
    let dirtyWidth = false;
    let pos = 0;
    while (pos < text.length) {
        const startsWithEscape = esc === pos;
        let end = -1;
        while (esc !== -1) {
            end = sgrEnd(text, esc);
            if (end !== -1)
                break;
            dirtyWidth = true;
            esc = text.indexOf(ESC, esc + 2);
        }
        if (!startsWithEscape) {
            const part = esc === -1 ? text.slice(pos) : text.slice(pos, esc);
            const prefix = clipSegment(part, width - 1 - line.cells, line);
            if (prefix !== undefined) {
                result = text.slice(0, pos) + prefix + suffix;
                line.cells++;
                break;
            }
        }
        if (end === -1)
            break;
        pos = end;
        esc = text.indexOf(ESC, pos);
    }
    if (!fill)
        return result;
    if (dirtyWidth)
        return pad(result, width);
    return line.cells < width ? result + " ".repeat(width - line.cells) : result;
}
export function truncateToWidth(text, width) {
    return truncateCore(text, width, false);
}
export function fitLine(text, width) {
    return truncateCore(text, width, true);
}
export function pad(text, width) {
    const w = visibleWidth(text);
    if (w === width && width > 0)
        return text;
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
