import { cpSync, existsSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
export function skillNames(root) {
    if (!existsSync(root))
        return [];
    return readdirSync(root)
        .filter((name) => {
        try {
            return statSync(join(root, name)).isDirectory() && existsSync(join(root, name, "SKILL.md"));
        }
        catch {
            return false;
        }
    })
        .sort();
}
export function copySkill(from, to) {
    cpSync(from, to, { recursive: true, dereference: true, filter: (src) => basename(src) !== ".git" && basename(src) !== "node_modules" });
}
