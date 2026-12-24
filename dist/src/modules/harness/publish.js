import { existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import { typedPath } from "../../shared/shell.js";
import { shellParts } from "./shell-words.js";
const VALUED = /^(?:-C|-c|-R|--(?:git-dir|work-tree|namespace|super-prefix|config-env|attr-source|repo))$/;
const RUNS_TEXT = /(?:^|[\s;&|(\\/"'])(?:(?:ba|z|da|k|fi)?sh|pwsh|powershell|cmd|eval|iex|invoke-expression|xargs|source)(?:\.exe)?(?=$|[\s;&|)"'])/i;
const PRINTS = /^(?:echo|printf|write-(?:host|output))$/;
const SEARCHES = /^(?:gh|e?grep|rg)$/;
const RECORDS = /^(?:commit|tag|notes|log|grep|merge)$/;
const ASSIGNS = /^\w+=/;
const programOf = (word) => (word.split(/[\\/]/).at(-1) ?? "").replace(/\.exe$/i, "").toLowerCase();
function subcommand(words) {
    let at = 0;
    while (words[at]?.startsWith("-"))
        at += VALUED.test(words[at] ?? "") ? 2 : 1;
    return { name: words[at] ?? "", flags: words.slice(0, at), args: words.slice(at + 1) };
}
const named = (refs) => refs.some((ref) => /[$`("']/.test(ref)) ? [["--committed"]] : refs.map((ref) => ["--ref", ref]);
const current = ({ moved }) => moved ? named([moved]) : [["--committed"]];
/** A folder above or below the one that switched may be the same repository; any other is judged by its own HEAD. */
function placeIn(folder, place) {
    const { repo } = place;
    const within = (inner, outer) => inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : `${outer}${sep}`);
    return repo !== undefined && (within(folder, repo) || within(repo, folder)) ? { ...place, folder } : { folder };
}
/** What `git push` sends; empty when it only deletes. */
function pushed(args, place) {
    if (args.includes("--mirror"))
        return [["--mirror"]];
    if (args.includes("--delete") || args.includes("-d"))
        return [];
    const groups = [...(args.includes("--all") || args.includes("--branches") ? [["--heads"]] : []), ...(args.includes("--tags") ? [["--tags"]] : [])];
    const specs = args.filter((word) => !word.startsWith("-")).slice(1);
    if (!specs.length)
        return groups.length ? groups : current(place);
    const sources = specs.map((spec) => spec.replace(/^\+/, "")).flatMap((spec) => spec === ":" ? ["refs/heads/*"] : spec.split(":")[0] || []);
    for (const source of sources)
        if (source.includes("*"))
            groups.push([source.startsWith("refs/heads/") ? "--heads" : source.startsWith("refs/tags/") ? "--tags" : "--mirror"]);
    const single = sources.filter((source) => !source.includes("*"));
    if (place.created && single.includes(place.created))
        return [...groups, ["--committed"], ...named(single.filter((ref) => ref !== place.created))];
    return [...groups, ...named(single.map((ref) => ref === "HEAD" && place.moved ? place.moved : ref))];
}
function proposed(args, place) {
    const at = args.findIndex((word) => word === "--head" || word === "-H");
    const head = at >= 0 ? args[at + 1] : args.find((word) => word.startsWith("--head="))?.slice(7);
    return head ? named([head.replace(/^[^:]*:/, "")]) : current(place);
}
function switched(args, place) {
    const at = args.findIndex((word) => /^(?:-[cCbB]|--create|--orphan)$/.test(word));
    if (at >= 0)
        return { ...place, created: args[at + 1], moved: args.slice(at + 2).find((word) => !word.startsWith("-")) ?? place.moved };
    const target = args.includes("--") ? undefined : args.find((word) => !word.startsWith("-"));
    return target ? { ...place, moved: target } : place;
}
class Reader {
    commits = [];
    publishes = [];
    staged = false;
    start;
    runsText;
    constructor(command, start) {
        this.start = start;
        this.runsText = RUNS_TEXT.test(command);
    }
    read(command, from) {
        const outer = [];
        let place = from;
        for (const part of shellParts(command)) {
            if (part === "(")
                outer.push(place);
            else if (part === ")")
                place = outer.pop() ?? place;
            else {
                for (const inner of part.inner)
                    this.read(inner, place);
                place = this.run(part.words, place);
            }
        }
    }
    run(words, place) {
        const texts = words.map(({ text }) => text);
        const first = texts.findIndex((text) => !ASSIGNS.test(text));
        const program = programOf(texts[first] ?? "");
        if (/^(?:cd|pushd|set-location)$/.test(program)) {
            const target = texts.slice(first + 1).find((text) => !text.startsWith("-"));
            return target ? { ...place, folder: resolve(place.folder, typedPath(target)) } : place;
        }
        const at = texts.findIndex((text) => /^(?:git|gh)$/.test(programOf(text)));
        const { name, flags, args } = subcommand(texts.slice(at + 1));
        const isGit = at >= 0 && programOf(texts[at] ?? "") === "git";
        if (!this.runsText && PRINTS.test(program))
            return place;
        const isData = SEARCHES.test(program) || (isGit && RECORDS.test(name));
        if (this.runsText || !isData)
            for (const { text, quoted } of words)
                if (quoted && /\s/.test(text))
                    this.read(text, place);
        if (at < 0)
            return place;
        if (!isGit) {
            if (name === "pr" && /^(?:create|new)$/.test(subcommand(args).name))
                this.publish(proposed(args, placeIn(place.folder, place)), place.folder);
            return place;
        }
        const folder = flags.reduce((base, flag, i) => flag === "-C" ? resolve(base, typedPath(flags[i + 1] ?? "")) : base, place.folder);
        const here = placeIn(folder, place);
        if (name === "push")
            this.publish(pushed(args, here), folder);
        else if (name === "add")
            this.staged = true;
        else if (name === "commit") {
            this.staged ||= args.some((word) => word === "--all" || /^-[a-z]*a[a-z]*$/.test(word));
            this.commits.push(...[["--staged"], ...(this.staged ? [[]] : [])].map((state) => ({ folder: this.existing(folder), state })));
        }
        else if (name === "switch" || name === "checkout")
            return { ...switched(args, here), repo: folder, folder: place.folder };
        return place;
    }
    publish(states, folder) {
        this.publishes.push(...states.map((state) => ({ folder: this.existing(folder), state })));
    }
    existing(folder) {
        return existsSync(folder) ? folder : this.start;
    }
}
/** Everything a shell command would publish, with what it commits first; empty when it publishes nothing. */
export function publishChecks(command, cwd) {
    const reader = new Reader(command, cwd);
    reader.read(command, { folder: cwd });
    const checks = reader.publishes.length ? [...reader.commits, ...reader.publishes] : [];
    return [...new Map(checks.map((check) => [JSON.stringify(check), check])).values()];
}
