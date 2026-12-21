import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { resolveOmoHome } from "../../shared/paths.js";
const exec = promisify(execFile);
/** runner.createContext() returns the same uiContext for every extension. */
export function captureStatuses(ui, statuses) {
    const original = ui.setStatus;
    const wrapped = (key, text) => {
        original.call(ui, key, text);
        // The native setter refuses this host-owned key.
        if (key === "session-lifecycle")
            return;
        if (text === undefined)
            statuses.delete(key);
        else
            statuses.set(key, text);
    };
    ui.setStatus = wrapped;
    return () => { if (ui.setStatus === wrapped)
        ui.setStatus = original; };
}
export function memoryRepoFromStatus(status, env = process.env) {
    const agent = status ? /mem:(\S+)/.exec(status)?.[1] : undefined;
    if (!agent || agent === "." || agent === ".." || !/^[\w.-]+$/.test(agent))
        return undefined;
    const memory = env.OMO_MEMORY_HOME?.trim() ? resolve(env.OMO_MEMORY_HOME) : join(resolveOmoHome(env), "memory");
    return join(memory, "agents", agent, "repo");
}
export function parseMemoryLog(stdout) {
    return stdout.split("\n").flatMap((line) => {
        const tab = line.indexOf("\t");
        const at = line.slice(0, tab);
        return tab > 0 && /^\d+$/.test(at) ? [{ at: Number(at) * 1_000, subject: line.slice(tab + 1) }] : [];
    }).slice(0, 5);
}
/** Read HEAD off the session thread. No subprocess for ordinary repos, including bare checkouts. */
export async function readBranch(cwd) {
    for (let dir = resolve(cwd);; dir = dirname(dir)) {
        const git = join(dir, ".git");
        let metadata;
        try {
            metadata = await stat(git);
        }
        catch (error) {
            if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
                throw error;
        }
        if (metadata) {
            const pointer = metadata.isFile() ? (await readFile(git, "utf8")).trim() : undefined;
            const gitDir = pointer?.startsWith("gitdir: ") ? resolve(dir, pointer.slice(8)) : git;
            const head = (await readFile(join(gitDir, "HEAD"), "utf8")).trim();
            if (head === "ref: refs/heads/.invalid") {
                const out = await exec("git", [`--git-dir=${gitDir}`, `--work-tree=${dir}`, "symbolic-ref", "--quiet", "--short", "HEAD"], { timeout: 2_000 });
                return out.stdout.trim() || undefined;
            }
            return head.startsWith("ref: refs/heads/") ? head.slice(16) : "detached";
        }
        if (dirname(dir) === dir)
            return undefined;
    }
}
/** One guarded refresh at a time; memory git history is queried no more than once per 30s. */
export class HudExtras {
    branch;
    memory;
    memoryAt = Number.NEGATIVE_INFINITY;
    repo;
    async refresh(cwd, status, signal) {
        this.branch = await readBranch(cwd);
        const repo = memoryRepoFromStatus(status);
        if (repo !== this.repo) {
            this.repo = repo;
            this.memory = undefined;
        }
        if (!status) {
            this.memory = undefined;
            return;
        }
        this.memory = { ...this.memory, status };
        if (!repo || Date.now() - this.memoryAt < 30_000 || signal.aborted)
            return;
        this.memoryAt = Date.now();
        const { stdout } = await exec("git", [`--git-dir=${join(repo, ".git")}`, `--work-tree=${repo}`, "log", "-5", "--format=%ct%x09%s"], { signal, timeout: 2_000 });
        if (!signal.aborted)
            this.memory = { status, saves: parseMemoryLog(stdout) };
    }
}
