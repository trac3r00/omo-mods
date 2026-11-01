import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
export const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export function parseFrontmatter(text) {
    const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    if (!match?.[1])
        return {};
    const out = {};
    for (const line of match[1].split(/\r?\n/)) {
        const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
        if (!kv?.[1])
            continue;
        let value = (kv[2] ?? "").trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
            value = value.slice(1, -1);
        out[kv[1]] = value;
    }
    return out;
}
export function dirSize(path) {
    let total = 0;
    for (const entry of readdirSync(path, { withFileTypes: true })) {
        const full = join(path, entry.name);
        if (entry.isDirectory())
            total += dirSize(full);
        else if (entry.isFile())
            total += statSync(full).size;
    }
    return total;
}
export function findSkillDirs(root, maxDepth) {
    const out = [];
    const walk = (dir, depth) => {
        if (existsSync(join(dir, "SKILL.md"))) {
            out.push(dir);
            return;
        }
        if (depth >= maxDepth)
            return;
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
            if (entry.name.startsWith(".") || entry.name === "node_modules")
                continue;
            const full = join(dir, entry.name);
            if (entry.isDirectory() || (entry.isSymbolicLink() && existsSync(full) && statSync(full).isDirectory()))
                walk(full, depth + 1);
        }
    };
    walk(root, 0);
    return out;
}
