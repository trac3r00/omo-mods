import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { errorText, isRecord } from "../../shared/data.js";
import { harnessScript, loadHarnessCore, patchTargets } from "../../shared/harness.js";
import { health } from "../../shared/health.js";
import { slashPath } from "../../shared/paths.js";
import { typedPath } from "../../shared/shell.js";
import { loadCore as loadSlopCore, projectRoot } from "../slop/index.js";
const CUSTOM_TYPE = "omo-mods.harness";
const VALUE = String.raw `(?:"[^"]*"|'[^']*'|[^\s"'])+`;
const program = (name) => String.raw `(?:^|[;&|(\s\\/"'])${name}(?:\.exe)?["']?`;
const PUBLISH = new RegExp(String.raw `(?:${program("gh")}\s+pr\s+create|${program("git")}((?:\s+-${VALUE}(?:\s+(?!push\b)(?!-)${VALUE})?)*)\s+push)\b`);
const COMMITS = new RegExp(String.raw `${program("git")}\s[^;&|]*\bcommit\b`);
const STAGES = new RegExp(String.raw `${program("git")}\s(?:[^;&|]*\s)?(?:add|commit\s[^;&|]*(?:--all|-[a-z]*a[a-z]*))\b`);
const CHANGES_FILES = new Set(["edit", "write", "apply_patch", "bash", "powershell", "eval", "task"]);
const CHECK_TIMEOUT_MS = 30_000;
/**
 * Runs on OmO's own runtime: a standalone OmO needs no node, and acts as plain Bun when BUN_BE_BUN is set. It starts
 * in the script's folder because Bun reads bunfig.toml and .env from where it starts, and the project owns those.
 */
export const runCheck = (args, cwd) => new Promise((done) => {
    execFile(process.execPath, [harnessScript(), ...args, "--project", cwd], { cwd: dirname(harnessScript()), env: { ...process.env, BUN_BE_BUN: "1" }, timeout: CHECK_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
        const code = error ? (typeof error.code === "number" ? error.code : 2) : 0;
        done({ code, stdout, stderr: stderr || (code === 2 && error ? error.message : "") });
    });
});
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
const readText = (path) => existsSync(path) ? readFileSync(path, "utf8") : "";
function baseRefs(cwd) {
    return new Promise(done => {
        execFile("git", ["show-ref", "--head", "HEAD", "main", "master"], { cwd, timeout: CHECK_TIMEOUT_MS }, (error, stdout) => {
            done(error ? undefined : stdout);
        });
    });
}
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
export default function harnessModule(pi, _hub, run = runCheck, core = loadHarnessCore) {
    const before = new Map();
    const known = new Set();
    const bases = new Map();
    let turn = 0;
    let touched = false;
    let active = false;
    let tried = false;
    let lastShip = "";
    const project = async (file, cwd) => {
        const lib = await core();
        const root = projectRoot(file, lib.CONFIG_FILE, cwd);
        let cached = bases.get(root);
        if (cached?.turn !== turn) {
            const refs = await baseRefs(root);
            const base = refs && cached?.refs === refs ? cached.base : lib.baseHarnessAt(root);
            bases.set(root, cached = { base, refs, turn });
        }
        const { base } = cached;
        let now = lib.EMPTY_HARNESS;
        try {
            now = lib.loadHarness(root);
        }
        catch (error) {
            if (!base.present)
                throw error;
            health.recordError("harness: .harness.json", error);
        }
        const harness = lib.withBaseRules(now, base);
        return harness.present ? { root, harness, lib } : undefined;
    };
    const key = (f) => `${f.path}\0${f.id}\0${f.text.trim()}`;
    /** A direction check that ran always ends with its summary line; anything else, such as a crash on exit 1, is no verdict. */
    const judge = async (state, folder) => {
        const result = await run(["direction", ...state], folder);
        return result.code === 2 || /^direction\b/m.test(result.stdout) ? result : { ...result, code: 2 };
    };
    const states = (command) => {
        const commit = COMMITS.test(command) ? [["--staged"], ...(STAGES.test(command) ? [[]] : [])] : [];
        const refs = publishedRefs(command);
        const publish = refs[0] === "--ref" ? refs.filter((word) => word !== "--ref").map((ref) => ["--ref", ref]) : refs.length ? [refs] : [];
        return [...commit, ...publish];
    };
    const opted = async (cwd) => Boolean(await project(resolve(cwd, "x"), cwd));
    /** Like `opted`, but a direction file too broken to load still counts: its project asked for checks. */
    const directed = async (cwd) => {
        try {
            return await opted(cwd);
        }
        catch (error) {
            health.recordError("harness: .harness.json", error);
            return existsSync(join(projectRoot(resolve(cwd, "x"), ".harness.json", cwd), ".harness.json"));
        }
    };
    const inspect = async (cwd) => {
        const result = await run(["check", "--json"], cwd);
        if (result.code === 2) {
            health.recordError("harness check", new Error(result.stderr.trim().split("\n")[0] || "no output"));
            return undefined;
        }
        return JSON.parse(result.stdout);
    };
    /** What already broke a rule when checks became active belongs to whoever wrote it, not to this session. */
    const activate = async (cwd) => {
        tried = true;
        const found = await inspect(cwd);
        if (!found)
            return;
        for (const f of found.direction)
            known.add(key(f));
        active = true;
    };
    pi.on("session_start", async (_event, ctx) => {
        before.clear();
        bases.clear();
        active = false;
        tried = false;
        known.clear();
        touched = false;
        lastShip = "";
        try {
            if (!(await opted(ctx.cwd)))
                return;
            await activate(ctx.cwd);
        }
        catch (error) {
            health.recordError("harness: .harness.json", error);
            if (ctx.hasUI)
                ctx.ui.notify(`Direction checks are off: ${errorText(error)}`, "warning");
        }
    });
    pi.on("tool_call", async (event, ctx) => {
        if (CHANGES_FILES.has(event.toolName))
            touched = true;
        try {
            if (event.toolName === "bash" || event.toolName === "powershell") {
                const command = String(event.input.command ?? "");
                const folder = publishFolder(command, ctx.cwd);
                if (!folder)
                    return undefined;
                let result = { code: 0, stdout: "", stderr: "" };
                let failure = "";
                for (const state of states(command))
                    if (result.code !== 1) {
                        result = await judge(state, folder);
                        if (result.code === 2 && result.stderr.startsWith("unknown ref "))
                            result = await judge(["--committed"], folder);
                        if (result.code === 2) {
                            if (!failure.startsWith(".harness.json"))
                                failure = result.stderr.trim().split("\n")[0] || "no output";
                            health.recordError("harness: publish check", new Error(failure));
                        }
                    }
                if (result.code !== 1 && failure && (failure.startsWith(".harness.json") || await directed(folder)))
                    return { block: true, reason: `The check against this project's direction in .harness.json could not run, so nothing was published: ${failure}\nFix that and retry, or ask the user to publish from their own terminal.` };
                return result.code === 1 ? { block: true, reason: `This branch goes against the project direction in .harness.json, so it was not published:\n${result.stderr.trim()}\nChange the code, or ask the user whether the direction itself changed.` } : undefined;
            }
            if (!["edit", "write", "apply_patch"].includes(event.toolName))
                return undefined;
            const blocked = [];
            for (const edit of plannedEdits(event.toolName, event.input, ctx.cwd)) {
                if (!before.has(edit.path))
                    before.set(edit.path, event.toolName === "write" ? edit.before : readText(edit.path));
                const found = await project(edit.path, ctx.cwd);
                if (!found)
                    continue;
                const lines = (await loadSlopCore()).addedLines(edit.before, edit.after);
                blocked.push(...found.lib.directionFindings(slashPath(relative(found.root, edit.path)), lines, found.harness, "edit").filter((f) => f.level === "block").map((f) => found.lib.describeDirection(f)));
            }
            return blocked.length ? { block: true, reason: `The project direction in .harness.json does not allow this edit:\n${blocked.join("\n")}\nTake the other route, or ask the user whether the direction itself changed. Do not reach the same result another way.` } : undefined;
        }
        catch (error) {
            health.recordError("harness: direction check", error);
            return undefined;
        }
    });
    pi.on("tool_result", async (event, ctx) => {
        if (!active && !tried && CHANGES_FILES.has(event.toolName)) {
            try {
                if (await opted(ctx.cwd))
                    await activate(ctx.cwd);
            }
            catch (error) {
                health.recordError("harness: activation", error);
            }
        }
        if (event.isError || !["edit", "write", "apply_patch"].includes(event.toolName))
            return undefined;
        try {
            const notes = [];
            const lib = await core();
            for (const { path, before: snapshot } of plannedEdits(event.toolName, event.input, ctx.cwd)) {
                const was = before.get(path) ?? "";
                const now = event.toolName === "write" ? snapshot : readText(path);
                const root = projectRoot(path, lib.CONFIG_FILE, ctx.cwd);
                const removed = /\.[cm]?[jt]sx?$/.test(path) ? lib.removedExports(was, now) : [];
                if (removed.length)
                    notes.push(`omo-mods harness: ${slashPath(relative(root, path))} no longer exports ${removed.join(", ")}. Check every user with lsp_find_references (or \`sg run -p '${removed[0]}'\`) before moving on.`);
                const found = await project(path, ctx.cwd);
                if (!found)
                    continue;
                const warned = found.lib.directionFindings(slashPath(relative(root, path)), (await loadSlopCore()).addedLines(was, now), found.harness, "edit").filter((f) => f.level === "warn" && !known.has(key(f)));
                for (const f of warned) {
                    known.add(key(f));
                    notes.push(`omo-mods direction (advisory) ${lib.describeDirection(f)}`);
                }
            }
            return notes.length ? { content: [...event.content, { type: "text", text: `\n\n${notes.join("\n")}` }] } : undefined;
        }
        catch (error) {
            health.recordError("harness: edit note", error);
            return undefined;
        }
    });
    pi.on("agent_end", async (event, ctx) => {
        if (!touched || event.aborted || event.willRetry)
            return;
        touched = false;
        turn++;
        tried = false;
        try {
            if (!(await opted(ctx.cwd)))
                return;
            if (!active)
                return await activate(ctx.cwd);
            const result = await inspect(ctx.cwd);
            if (!result)
                return;
            const lib = await core();
            const fresh = result.direction.filter((f) => f.level === "block" && !known.has(key(f)));
            for (const f of fresh)
                known.add(key(f));
            if (fresh.length) {
                void pi.sendMessage({ customType: CUSTOM_TYPE, content: `omo-mods harness: this session's change goes against the project direction:\n${fresh.map((f) => `- ${lib.describeDirection(f)}`).join("\n")}\nChange it, or ask the user whether the direction changed.`, display: true }, { triggerTurn: true, deliverAs: "followUp" });
                return;
            }
            const line = [`${result.ship.verdict}: ${result.ship.reasons.join("; ")}`, ...result.ship.first.map((step) => `first ${step}`)].join(" · ");
            if (line === lastShip || !ctx.hasUI)
                return;
            lastShip = line;
            ctx.ui.notify(`Harness → ${line}`, "info");
        }
        catch (error) {
            health.recordError("harness: end check", error);
        }
    });
    const send = (text, ctx) => pi.sendUserMessage(text, { expandPromptTemplates: true, ...(ctx.isIdle() ? {} : { deliverAs: "followUp" }) });
    const startSkill = (skill, args, ctx) => {
        if (pi.getCommands().some((c) => c.source === "skill" && c.name.replace(/^skill:/, "") === skill))
            send(`/skill:${skill} ${args}`, ctx);
        else
            ctx.ui.notify(`The ${skill} skill is not installed or its group is off (/skills groups).`, "warning");
    };
    pi.registerCommand("harness", {
        description: "One pass over this change: direction, tests, stale parts, first-day questions, commit or PR (omo-mods)",
        argumentHint: "[status|init]",
        getArgumentCompletions: (prefix) => ["status", "init"].filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
        handler: async (args, ctx) => {
            const mode = args.trim();
            if (mode === "status") {
                const { code, stdout, stderr } = await run(["check"], ctx.cwd);
                ctx.ui.notify([stderr.trim(), stdout.trim()].filter(Boolean).join("\n"), code === 0 ? "info" : "warning");
                return;
            }
            if (mode && mode !== "init")
                return ctx.ui.notify("Use /harness, /harness status or /harness init", "warning");
            startSkill("max-build", mode === "init" ? "harness init" : "harness", ctx);
        },
    });
    pi.registerCommand("swarm", {
        description: "This model plans and judges; small models do the parts in parallel (omo-mods)",
        argumentHint: "<task>",
        handler: async (args, ctx) => {
            if (!args.trim())
                return ctx.ui.notify("Use /swarm <task>", "warning");
            startSkill("swarm", args.trim(), ctx);
        },
    });
}
