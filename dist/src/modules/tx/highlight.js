import { findTxSpans } from "./detect.js";
function mergeRuns(spans) {
    const runs = [];
    for (const span of [...spans].sort((a, b) => a.start - b.start)) {
        const previous = runs.at(-1);
        if (previous && span.start <= previous.end)
            previous.end = Math.max(previous.end, span.end);
        else
            runs.push({ start: span.start, end: span.end });
    }
    return runs;
}
/**
 * Adds every live TX to the editor's reserved-keyword rainbow (the one OmO draws for ulw), using OmO's own colors.
 * Without that decoration (NO_COLOR, or an engine that has none) the theme is returned unchanged.
 */
export function withTxHighlight(theme) {
    const base = theme.keywordHighlight;
    if (!base)
        return theme;
    return { ...theme, keywordHighlight: { find: (text) => mergeRuns([...base.find(text), ...findTxSpans(text)]), style: base.style } };
}
