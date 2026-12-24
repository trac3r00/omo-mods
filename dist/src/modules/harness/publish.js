import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { typedPath } from "../../shared/shell.js";
const VALUE = String.raw `(?:"[^"]*"|'[^']*'|[^\s"'])+`;
const program = (name) => String.raw `(?:^|[;&|(\s\\/"'])${name}(?:\.exe)?["']?`;
const PUBLISH = new RegExp(String.raw `(?:${program("gh")}\s+pr\s+create|${program("git")}((?:\s+-${VALUE}(?:\s+(?!push\b)(?!-)${VALUE})?)*)\s+push)\b`);
const COMMITS = new RegExp(String.raw `${program("git")}\s[^;&|]*\bcommit\b`);
const STAGES = new RegExp(String.raw `${program("git")}\s(?:[^;&|]*\s)?(?:add|commit\s[^;&|]*(?:--all|-[a-z]*a[a-z]*))\b`);
/** Arguments that point the direction check at what a push or PR command would publish; empty when it only deletes. */
export function publishedRefs(command) {
    const match = PUBLISH.exec(command);
    if (!match)
        return [];
    const words = (/^[^;&|\n]*/.exec(command.slice(match.index + match[0].length).replace(/\d*>&?\S*/g, " "))?.[0] ?? "").trim().split(/\s+/).filter(Boolean).map((word) => word.replace(/^(["'])(.*)\1$/, "$2"));
    const named = (refs) => refs.some((ref) => /[$`("']/.test(ref)) ? ["--committed"] : refs.flatMap((ref) => ["--ref", ref]);
    const moved = [...command.slice(0, match.index).matchAll(/\bgit(?:\.exe)?["']?\s+(?:switch|checkout)\s+([^-\s;&|]\S*)/g)].at(-1)?.[1];
    const created = [...command.slice(0, match.index).matchAll(/\bgit(?:\.exe)?["']?\s+(?:switch\s+-[cC]|checkout\s+-[bB])\s+([^\s;&|]+)/g)].at(-1)?.[1];
    const current = moved ? named([moved]) : ["--committed"];
    if (/gh(?:\.exe)?["']?\s+pr/.test(match[0])) {
        const at = words.findIndex((word) => word === "--head" || word === "-H");
        const head = at >= 0 ? words[at + 1] : words.find((word) => word.startsWith("--head="))?.slice(7);
        return head ? named([head.replace(/^[^:]*:/, "")]) : current;
    }
    if (words.includes("--all") || words.includes("--mirror") || words.includes("--branches"))
        return ["--heads"];
    if (words.includes("--delete") || words.includes("-d"))
        return [];
    const specs = words.filter((word) => !word.startsWith("-")).slice(1);
    if (!specs.length)
        return current;
    const sources = specs.map((spec) => spec.replace(/^\+/, "").split(":")[0] ?? "").filter(Boolean);
    return created && sources.includes(created) ? ["--committed"] : named(sources.map((ref) => ref === "HEAD" && moved ? moved : ref));
}
/** The folder a shell command publishes from; undefined when it publishes nothing. */
export function publishFolder(command, cwd) {
    const match = PUBLISH.exec(command);
    if (!match)
        return undefined;
    const moved = [...command.slice(0, match.index).matchAll(/(?:^|[;&|(]\s*)(?:cd|Set-Location(?:\s+-(?:Literal)?Path)?)\s+("[^"]+"|'[^']+'|[^\s;&|]+)/gi)].at(-1)?.[1];
    const base = moved ? resolve(cwd, typedPath(moved)) : cwd;
    const flag = /\s-C\s+("[^"]+"|'[^']+'|\S+)/.exec(match[1] ?? "")?.[1];
    const folder = flag ? resolve(base, typedPath(flag)) : base;
    return existsSync(folder) ? folder : cwd;
}
/** The states of the project, as direction arguments, that a command would commit or publish. */
export function publishedStates(command) {
    const commit = COMMITS.test(command) ? [["--staged"], ...(STAGES.test(command) ? [[]] : [])] : [];
    const refs = publishedRefs(command);
    const publish = refs[0] === "--ref" ? refs.filter((word) => word !== "--ref").map((ref) => ["--ref", ref]) : refs.length ? [refs] : [];
    return [...commit, ...publish];
}
