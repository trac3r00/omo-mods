import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isRecord } from "../../shared/data.js";
import { patchTargets } from "../../shared/harness.js";
export const readText = (path) => existsSync(path) ? readFileSync(path, "utf8") : "";
const count = (text) => text.split("\n").length;
function find(file, wanted, from) {
    for (const same of [(text) => text, (text) => text.trimEnd(), (text) => text.trim()]) {
        for (let at = from; at + wanted.length <= file.length; at++)
            if (wanted.every((text, i) => same(text) === same(file[at + i] ?? "")))
                return at;
    }
    return -1;
}
function patchedLines(body, source) {
    const file = source ? source.replace(/\r?\n$/, "").split(/\r?\n/) : [];
    const hunks = [{ header: "", rows: [] }];
    for (const row of body) {
        if (row.startsWith("@@"))
            hunks.push({ header: row.slice(2).trim(), rows: [] });
        else if (/^[ +-]/.test(row))
            hunks.at(-1)?.rows.push(row);
    }
    const lines = [];
    let from = 0, shift = 0;
    for (const { header, rows } of hunks) {
        if (!rows.length)
            continue;
        if (header)
            from = Math.max(from, find(file, [header], from) + 1);
        const old = rows.filter((row) => row[0] !== "+").map((row) => row.slice(1));
        const at = old.length ? find(file, old, from) : file.length;
        if (at < 0)
            return [];
        let line = at + shift + 1;
        for (const row of rows) {
            if (row[0] === "+")
                lines.push(line);
            if (row[0] !== "-")
                line++;
        }
        from = at + old.length;
        shift = line - 1 - from;
    }
    return lines;
}
function replacedLines(edits, source) {
    const places = edits.map(({ before }) => before && source.indexOf(before) === source.lastIndexOf(before) ? source.indexOf(before) : -1);
    return edits.map(({ after }, i) => {
        const at = places[i] ?? -1;
        if (at < 0)
            return [];
        const shift = edits.reduce((sum, other, j) => {
            const place = places[j] ?? -1;
            return place >= 0 && place < at ? sum + count(other.after) - count(other.before) : sum;
        }, 0);
        return Array.from({ length: count(after) }, (_, line) => count(source.slice(0, at)) + shift + line);
    });
}
/** The text each native edit tool is about to put in each file; empty for a call this cannot read. */
export function plannedEdits(toolName, input, cwd) {
    if (!isRecord(input))
        return [];
    if (toolName === "apply_patch") {
        return patchTargets(input, cwd).map(({ path, from, body }) => {
            const side = (mark) => body.filter((line) => line.startsWith(mark)).map((line) => line.slice(1)).join("\n");
            return { path, before: side("-"), after: side("+"), lines: patchedLines(body, readText(from)) };
        });
    }
    if (typeof input.path !== "string" || !input.path)
        return [];
    const path = resolve(cwd, input.path);
    if (toolName === "write")
        return typeof input.content === "string" ? [{ path, before: readText(path), after: input.content, lines: [] }] : [];
    const edits = (Array.isArray(input.edits) ? input.edits : [input]).filter(isRecord).map((item) => ({ path, before: String(item.oldText ?? ""), after: String(item.newText ?? "") }));
    const lines = replacedLines(edits, readText(path));
    return edits.map((edit, i) => ({ ...edit, lines: lines[i] ?? [] }));
}
