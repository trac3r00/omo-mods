const SKILL = "rea";
const LEADING = /^(?:\/skill:([a-zA-Z][a-zA-Z0-9:_-]*)|\$([a-zA-Z][a-zA-Z0-9:_-]*))(?=\s|$)/;
const INLINE = /(^|\s)\$([a-zA-Z][a-zA-Z0-9:_-]*)(?=\s|$)/g;
const EXPANDED = /^The user explicitly invoked the "([^"]+)" skill\. Follow the instructions in <skill-instruction> as binding/;
const CHAINED = "\n\nThe user explicitly invoked the ";
export const REA_INACTIVE = "Rea is inactive. Invoke the rea skill ($rea, /skill:rea or $skill:rea) before using its MCP tools.";
function stripNamespace(name) {
    return name.startsWith("skill:") ? name.slice("skill:".length) : name;
}
/**
 * Whether OmO expands this prompt into the rea skill, following OmO's invocation rules (core/skill-invocation):
 * a leading run of `/skill:rea`, `$rea` or `$skill:rea`, an inline `$rea` or `$skill:rea`, or an already expanded
 * rea skill block. Inline slash tokens and other skills' names do not count.
 */
export function invokesRea(text) {
    if (typeof text !== "string")
        return false;
    let rest = text;
    for (let match = EXPANDED.exec(rest); match; match = EXPANDED.exec(rest)) {
        if (match[1] === SKILL)
            return true;
        const next = rest.indexOf(CHAINED);
        if (next < 0)
            break;
        rest = rest.slice(next + 2);
    }
    let cursor = 0;
    while (cursor < text.length) {
        while (cursor < text.length && /\s/.test(text[cursor] ?? ""))
            cursor++;
        const match = LEADING.exec(text.slice(cursor));
        if (!match)
            break;
        if (stripNamespace(match[1] ?? match[2] ?? "") === SKILL)
            return true;
        cursor += match[0].length;
    }
    INLINE.lastIndex = cursor;
    for (const match of text.matchAll(INLINE)) {
        if (stripNamespace(match[2] ?? "") === SKILL)
            return true;
    }
    return false;
}
export function isReaCall(toolName, input) {
    if (toolName === "mcp_rea" || toolName.startsWith("mcp_rea_"))
        return true;
    if (toolName !== "mcp_list_resources" && toolName !== "mcp_read_resource")
        return false;
    return typeof input === "object" && input !== null && input.server === SKILL;
}
/**
 * The bundled rea skill reveals Rea's MCP tools lazily, but catalog search alone can surface them too, so
 * discovery is not consent. Rea calls stay blocked in each session until a prompt invokes the skill.
 */
export default function reaModule(pi, _hub) {
    let enabled = false;
    pi.on("session_start", () => {
        enabled = false;
    });
    pi.on("input", (event) => {
        if (invokesRea(event.text))
            enabled = true;
    });
    pi.on("tool_call", (event) => {
        if (!enabled && isReaCall(event.toolName, event.input))
            return { block: true, reason: REA_INACTIVE };
        return undefined;
    });
}
