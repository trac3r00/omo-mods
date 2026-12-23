import { existsSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.js";
import { inHerdrCore } from "../../shared/herdr-core.js";
import { slashPath } from "../../shared/paths.js";
import { processAlive } from "../herdr/runtime.js";
import { defaultGit } from "./core.js";
/** Longer than most tasks, short enough that a session left open overnight stops warning about yesterday. */
const CLAIM_MS = 4 * 60 * 60_000;
/** An edit that was announced and never finished, for example because the user refused it. */
const PENDING_MS = 60_000;
/** Git's own answer, or for a checkout whose core.bare is true the folder that holds .git. */
async function describeCheckout(folder, git) {
    const ask = ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--abbrev-ref", "HEAD"];
    try {
        return await git(folder, ask);
    }
    catch (error) {
        for (let dir = folder;; dir = dirname(dir)) {
            if (existsSync(join(dir, ".git")))
                return git(dir, ["--git-dir", join(dir, ".git"), "--work-tree", dir, ...ask]);
            if (dirname(dir) === dir)
                throw error;
        }
    }
}
/** The checkout a file belongs to; linked worktrees of one repository share `repository`. */
export async function checkoutOf(file, git = defaultGit) {
    let folder = file;
    while (!existsSync(folder) && dirname(folder) !== folder)
        folder = dirname(folder);
    if (folder === file)
        folder = dirname(file);
    try {
        const [root = "", common = "", branch = ""] = (await describeCheckout(folder, git)).trim().split("\n");
        return root && common ? { root: realpathSync(root), repository: realpathSync(common), branch } : undefined;
    }
    catch {
        return undefined;
    }
}
/** What the user calls the space this session runs in. Herdr.app names it only in its terminal list; terminal herdr passes an id. */
export async function currentSpace(herdr, env = process.env) {
    if (!inHerdrCore(env))
        return env.HERDR_WORKSPACE_ID;
    const listed = JSON.parse(await herdr(["pane", "list"]));
    const panes = isRecord(listed) && isRecord(listed.result) && Array.isArray(listed.result.panes) ? listed.result.panes.filter(isRecord) : [];
    const title = panes.find((pane) => pane.pane_id === env.HC_TERMINAL_ID)?.title;
    return typeof title === "string" && title ? title : undefined;
}
/** A subagent and the session it works for are one piece of work, not two that collide. */
const sameWork = (a, b) => !(a.ui && b.ui) && (a.pid === b.pid || (a.terminal !== undefined && a.terminal === b.terminal));
/** One file per live session with the project files it edited, so sessions in other Herdr spaces can see them. */
export class ClaimBoard {
    dir;
    alive;
    constructor(dataDir, alive = processAlive) {
        this.dir = join(dataDir, "worktrees", "claims");
        this.alive = alive;
    }
    path({ pid, sessionId }) {
        return join(this.dir, `${pid}-${sessionId.replace(/[^\w-]/g, "_")}.json`);
    }
    others(owner) {
        if (!existsSync(this.dir))
            return [];
        return readdirSync(this.dir).filter((file) => file.endsWith(".json") && join(this.dir, file) !== this.path(owner)).flatMap((file) => {
            const claims = readJson(join(this.dir, file), undefined);
            if (!isRecord(claims) || typeof claims.pid !== "number" || !Array.isArray(claims.files))
                return [];
            if (this.alive(claims.pid))
                return sameWork(owner, claims) ? [] : [claims];
            rmSync(join(this.dir, file), { force: true });
            return [];
        });
    }
    open(owner) {
        writeJsonAtomic(this.path(owner), { ...owner, files: [] });
        return this.others(owner).filter(({ home }) => home && home.root === owner.home?.root).map(({ files: _files, ...other }) => other);
    }
    overlaps(owner, file, checkout, now) {
        const path = slashPath(relative(checkout.root, file));
        return this.others(owner).flatMap(({ files, ...other }) => files
            .filter((item) => item.repository === checkout.repository && item.path === path && now - item.at < (item.pending ? PENDING_MS : CLAIM_MS))
            .map((item) => ({ owner: other, path, branch: item.branch, sameCheckout: item.root === checkout.root, at: item.at })));
    }
    update(owner, file, checkout, next) {
        const path = slashPath(relative(checkout.root, file));
        const files = readJson(this.path(owner), {}).files ?? [];
        const own = (item) => item.root === checkout.root && item.path === path;
        const claimed = next(files.find(own), path);
        writeJsonAtomic(this.path(owner), { ...owner, files: [...files.filter((item) => !own(item)), ...(claimed ? [claimed] : [])] });
    }
    /** Said before the edit, so that of two sessions editing at the same moment at least one sees the other. */
    announce(owner, file, checkout, now) {
        this.update(owner, file, checkout, (mine, path) => mine && !mine.pending && now - mine.at < CLAIM_MS - PENDING_MS ? mine : { ...checkout, path, at: now, pending: true });
    }
    withdraw(owner, file, checkout) {
        this.update(owner, file, checkout, (mine) => mine?.pending ? undefined : mine);
    }
    claim(owner, file, checkout, now) {
        this.update(owner, file, checkout, (_mine, path) => ({ ...checkout, path, at: now }));
    }
    close(owner) {
        rmSync(this.path(owner), { force: true });
    }
}
export const ownerLabel = ({ pid, name, space }) => [space ? `space ${space}` : `OmO process ${pid}`, ...(name ? [`"${name}"`] : [])].join(" ");
export function overlapNote({ owner, path, branch, sameCheckout, at }, now) {
    const ago = `${Math.max(1, Math.round((now - at) / 60_000))} min ago`;
    return sameCheckout
        ? `omo-mods spaces: ${ownerLabel(owner)} edited ${path} in this same checkout ${ago}, so this edit waits once. Read the file again, keep the other session's changes and send the edit again. If both tasks go on, move this one to its own worktree (/parallel <task>).`
        : `omo-mods spaces: ${ownerLabel(owner)} also edited ${path} on branch ${branch} ${ago}. The branches will meet at merge: keep this change small there, or tell the user which should land first.`;
}
