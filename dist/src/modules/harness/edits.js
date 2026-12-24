import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isRecord } from "../../shared/data.js";
import { patchTargets } from "../../shared/harness.js";
export const readText = (path) => existsSync(path) ? readFileSync(path, "utf8") : "";
/** The text each native edit tool is about to put in each file; empty for a call this cannot read. */
export function plannedEdits(toolName, input, cwd) {
    if (!isRecord(input))
        return [];
    if (toolName === "apply_patch") {
        return patchTargets(input, cwd).map(({ path, body }) => {
            const side = (mark) => body.filter((line) => line.startsWith(mark)).map((line) => line.slice(1)).join("\n");
            return { path, before: side("-"), after: side("+") };
        });
    }
    if (typeof input.path !== "string" || !input.path)
        return [];
    const path = resolve(cwd, input.path);
    if (toolName === "write")
        return typeof input.content === "string" ? [{ path, before: readText(path), after: input.content }] : [];
    const edits = Array.isArray(input.edits) ? input.edits : [input];
    return edits.filter(isRecord).map((item) => ({ path, before: String(item.oldText ?? ""), after: String(item.newText ?? "") }));
}
