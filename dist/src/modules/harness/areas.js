import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { isRecord } from "../../shared/data.js";
import { slashPath } from "../../shared/paths.js";
const EDITS = new Set(["edit", "write", "apply_patch"]);
const MAX_SEEN = 200_000;
const strings = (value) => typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(strings) : isRecord(value) ? Object.values(value).flatMap(strings) : [];
/** Whether a call named the folder or a file that is really in it; `src/a/b.ts` says nothing about `src`, nor does a file that does not exist. */
function looked(text, root, folder) {
    const plain = folder.replace(/[.+^${}()|[\]\\*?]/g, "\\$&");
    return [...text.matchAll(new RegExp(`(?<![\\w.-])${plain}(?:/([^/\\s"'\`;|&()]*))?(?![^\\s"'\`;|&(),:])`, "gm"))]
        .some(([, file]) => !file || file.includes("*") || existsSync(join(root, folder, file)));
}
/** Finds the first code edit in a folder that no earlier tool call named, once per folder, and says what is already there. */
export class AreaMaps {
    seen = "";
    shown = new Set();
    run;
    constructor(run) {
        this.run = run;
    }
    reset() {
        this.seen = "";
        this.shown.clear();
    }
    look(toolName, input) {
        if (!EDITS.has(toolName))
            this.seen = `${this.seen}\n${slashPath(strings(input).join("\n"))}`.slice(-MAX_SEEN);
    }
    async unseen(root, paths) {
        const fresh = paths.filter((path) => {
            const folder = dirname(path);
            const area = `${root}\0${folder}`;
            if (path.startsWith("..") || this.shown.has(area))
                return false;
            this.shown.add(area);
            return folder === "." ? !(this.seen.includes(path) && existsSync(join(root, path))) : !looked(this.seen, root, folder);
        });
        if (!fresh.length)
            return undefined;
        const result = await this.run(["map", ...fresh], root);
        if (result.code !== 0)
            throw new Error(result.stderr.trim().split("\n")[0] || "no map");
        const map = result.stdout.trimEnd();
        return /^ {2}\S/m.test(map) ? map : undefined;
    }
}
