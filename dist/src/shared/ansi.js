const ESC = "\x1b[";
const ANSI = /\x1b\[[0-9;]*m/g;
const ASCII_PRINTABLE = /^[\x20-\x7e]+$/;
const UNSAFE_SLICE_CHARS = /[\x00-\x1f\x7f-\x9f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200c\u200e\u200f\u2028-\u202f\u2060-\u206f\u3164\ufeff\uffa0]/;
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
    if (ASCII_PRINTABLE.test(text))
        return text.length;
    let width = 0;
    for (const { segment } of graphemes.segment(text.replace(ANSI, "")))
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
let segClipped = false;
let segCells = 0;
function clipSegment(part, remaining) {
    if (ASCII_PRINTABLE.test(part)) {
        if (part.length > remaining) {
            const take = Math.max(0, Math.floor(remaining));
            segClipped = true;
            segCells = take;
            return part.slice(0, take);
        }
        segClipped = false;
        segCells = part.length;
        return part;
    }
    if (typeof Bun !== "undefined" && Number.isSafeInteger(remaining) && remaining > 0 && !UNSAFE_SLICE_CHARS.test(part)) {
        const cells = Bun.stringWidth(part);
        if (cells <= remaining) {
            segClipped = false;
            segCells = cells;
            return part;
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
        segClipped = true;
        segCells = pw;
        return prefix;
    }
    let out = "";
    let used = 0;
    for (const { segment } of graphemes.segment(part)) {
        const cells = cellWidth(segment);
        if (used + cells > remaining) {
            segClipped = true;
            segCells = used;
            return out;
        }
        out += segment;
        used += cells;
    }
    segClipped = false;
    segCells = used;
    return out;
}
let lastTruncWidth = 0;
function truncateCore(text, width) {
    if (width <= 0) {
        lastTruncWidth = 0;
        return "";
    }
    const total = visibleWidth(text);
    if (total <= width) {
        lastTruncWidth = total;
        return text;
    }
    const firstEsc = text.indexOf(ESC);
    if (firstEsc === -1) {
        const res = clipSegment(text, width - 1);
        if (segClipped) {
            lastTruncWidth = segCells + 1;
            return `${res}…`;
        }
        lastTruncWidth = segCells;
        return res;
    }
    const reset = "\x1b[0m";
    let out = "";
    let used = 0;
    let dirtyWidth = false;
    let pos = 0;
    const len = text.length;
    while (pos < len) {
        const esc = text.indexOf(ESC, pos);
        if (esc === -1) {
            const res = clipSegment(text.slice(pos), width - 1 - used);
            if (segClipped) {
                lastTruncWidth = dirtyWidth ? -1 : used + segCells + 1;
                return `${out}${res}${reset}…`;
            }
            lastTruncWidth = dirtyWidth ? -1 : used + segCells;
            return `${out}${res}`;
        }
        const end = sgrEnd(text, esc);
        if (end === -1) {
            dirtyWidth = true;
            let next = esc + 2;
            let nextSgr = -1;
            while (next < len) {
                const probe = text.indexOf(ESC, next);
                if (probe === -1)
                    break;
                if (sgrEnd(text, probe) !== -1) {
                    nextSgr = probe;
                    break;
                }
                next = probe + 2;
            }
            const chunk = nextSgr === -1 ? text.slice(pos) : text.slice(pos, nextSgr);
            if (esc === pos) {
                out += chunk;
                if (nextSgr === -1) {
                    lastTruncWidth = -1;
                    return out;
                }
                pos = nextSgr;
                continue;
            }
            const res = clipSegment(chunk, width - 1 - used);
            if (segClipped) {
                lastTruncWidth = -1;
                return `${out}${res}${reset}…`;
            }
            out += res;
            used += segCells;
            if (nextSgr === -1) {
                lastTruncWidth = -1;
                return out;
            }
            pos = nextSgr;
            continue;
        }
        if (esc > pos) {
            const res = clipSegment(text.slice(pos, esc), width - 1 - used);
            if (segClipped) {
                lastTruncWidth = dirtyWidth ? -1 : used + segCells + 1;
                return `${out}${res}${reset}…`;
            }
            out += res;
            used += segCells;
        }
        out += text.slice(esc, end);
        pos = end;
    }
    lastTruncWidth = dirtyWidth ? -1 : used;
    return out;
}
export function truncateToWidth(text, width) {
    return truncateCore(text, width);
}
export function fitLine(text, width) {
    if (width <= 0)
        return "";
    const clipped = truncateCore(text, width);
    const w = lastTruncWidth;
    if (w < 0)
        return pad(clipped, width);
    return w < width ? clipped + " ".repeat(width - w) : clipped;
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
