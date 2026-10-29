import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { coreRunner, inHerdrCore } from "../../shared/herdr-core.ts";
import { isRecord, readJson, writeJsonAtomic } from "../usage/util.ts";

const run = promisify(execFile);

export type GitRunner = (cwd: string, args: string[]) => Promise<string>;
export type HerdrCall = (args: string[]) => Promise<string>;

export const defaultGit: GitRunner = async (cwd, args) => (await run("git", args, { cwd, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 })).stdout;
export const defaultHerdr: HerdrCall = async (args) => (inHerdrCore() ? coreRunner()(args) : (await run(process.env.HERDR_BIN_PATH || "herdr", args, { timeout: 30_000 })).stdout);

export interface WorktreeAgent {
	id: string;
	task: string;
	branch: string;
	path: string;
	repoRoot: string;
	baseRef: string;
	workspaceId: string;
	paneId: string;
	createdAt: number;
	included?: string[];
}

export const INCLUDE_FILE = ".worktreeinclude";
export const WORKTREE_SESSION_ENV = "OMO_MODS_WORKTREE_SESSION";

export interface WorktreeStatus {
	agent: WorktreeAgent;
	commits: number;
	files: number;
	insertions: number;
	deletions: number;
	uncommitted: number;
	agentState?: string;
	missing: boolean;
}

export function slugify(task: string): string {
	const slug = task.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "");
	return slug || "task";
}

export function parseShortstat(text: string): { files: number; insertions: number; deletions: number } {
	const pick = (re: RegExp): number => Number(re.exec(text)?.[1] ?? 0);
	return { files: pick(/(\d+) files? changed/), insertions: pick(/(\d+) insertions?\(\+\)/), deletions: pick(/(\d+) deletions?\(-\)/) };
}

export class WorktreeRegistry {
	private readonly path: string;

	constructor(dataDir: string) {
		this.path = join(dataDir, "worktrees", "agents.json");
	}

	list(): WorktreeAgent[] {
		const doc = readJson<{ agents?: WorktreeAgent[] }>(this.path, {});
		return Array.isArray(doc.agents) ? doc.agents : [];
	}

	save(agents: readonly WorktreeAgent[]): void {
		writeJsonAtomic(this.path, { agents });
	}

	add(agent: WorktreeAgent): void {
		this.save([...this.list().filter((a) => a.id !== agent.id), agent]);
	}

	remove(id: string): void {
		this.save(this.list().filter((a) => a.id !== id));
	}

	resolve(ref: string): WorktreeAgent | undefined {
		const agents = this.list();
		const index = Number(ref);
		if (Number.isInteger(index) && index >= 1 && index <= agents.length) return agents[index - 1];
		return agents.find((a) => a.id === ref || a.branch === ref);
	}
}

export interface CreateOptions {
	task: string;
	cwd: string;
	workspaceId?: string;
	command: readonly string[];
	now?: number;
	id?: string;
	readonly images?: readonly { readonly data: string; readonly mimeType: string }[];
}

export class Worktrees {
	readonly registry: WorktreeRegistry;
	private readonly git: GitRunner;
	private readonly herdr: HerdrCall;

	constructor(registry: WorktreeRegistry, git: GitRunner = defaultGit, herdr: HerdrCall = defaultHerdr) {
		this.registry = registry;
		this.git = git;
		this.herdr = herdr;
	}

	private async herdrJson(args: string[]): Promise<Record<string, unknown>> {
		const parsed: unknown = JSON.parse(await this.herdr(args));
		if (isRecord(parsed) && isRecord(parsed.error)) throw new Error(`${String(parsed.error.code ?? "herdr_error")}: ${String(parsed.error.message ?? "herdr error")}`);
		return isRecord(parsed) && isRecord(parsed.result) ? parsed.result : {};
	}

	async create(options: CreateOptions): Promise<WorktreeAgent> {
		const repoRoot = (await this.git(options.cwd, ["rev-parse", "--show-toplevel"])).trim();
		const baseRef = (await this.git(repoRoot, ["rev-parse", "HEAD"])).trim();
		const firstWorktree = (await this.git(repoRoot, ["worktree", "list", "--porcelain", "-z"])).split("\0")[0];
		if (!firstWorktree?.startsWith("worktree ")) throw new Error("git did not report the repository parent checkout");
		const parentRoot = firstWorktree.slice("worktree ".length);
		const id = options.id ?? Math.random().toString(36).slice(2, 7);
		const slug = `${slugify(options.task)}-${id}`;
		const branch = `omo/${slug}`;
		const createIn = (where: string[]) => this.herdrJson(["worktree", "create", ...where, "--branch", branch, "--base", baseRef, "--label", slug, "--no-focus", "--trust-repository"]);
		const created = options.workspaceId && parentRoot === repoRoot
			? await createIn(["--workspace", options.workspaceId]).catch((error: unknown) => {
					if (!String(error instanceof Error ? error.message : error).includes("not_git_worktree")) throw error;
					return createIn(["--cwd", parentRoot]);
				})
			: await createIn(["--cwd", parentRoot]);
		const workspace = isRecord(created.workspace) ? created.workspace : {};
		const pane = isRecord(created.root_pane) ? created.root_pane : {};
		const worktree = isRecord(workspace.worktree) ? workspace.worktree : {};
		const workspaceId = typeof workspace.workspace_id === "string" ? workspace.workspace_id : undefined;
		const paneId = typeof pane.pane_id === "string" ? pane.pane_id : undefined;
		const path = typeof worktree.checkout_path === "string" ? worktree.checkout_path : typeof pane.cwd === "string" ? pane.cwd : undefined;
		if (!workspaceId || !paneId || !path) throw new Error("herdr did not report the new worktree workspace");
		const included = await this.copyIncluded(repoRoot, path);
		const attachments: string[] = [];
		for (const [index, image] of (options.images ?? []).entries()) {
			// These are the new task's retained input assets, not disposable launch files.
			const directory = join(path, ".omo", "inputs", id);
			mkdirSync(directory, { recursive: true });
			const file = join(directory, `${index + 1}.${image.mimeType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "image"}`);
			writeFileSync(file, Buffer.from(image.data, "base64"), { mode: 0o600 });
			attachments.push(`@${file}`);
		}
		const agent: WorktreeAgent = { id, task: options.task, branch, path, repoRoot, baseRef, workspaceId, paneId, createdAt: options.now ?? Date.now(), ...(included.length ? { included } : {}) };
		this.registry.add(agent);
		const prefix = (await this.git(options.cwd, ["rev-parse", "--show-prefix"])).trimEnd();
		const line = ["env", `${WORKTREE_SESSION_ENV}=1`, ...options.command, ...attachments].map(quote).join(" ");
		await this.herdr(["pane", "run", paneId, `${prefix ? `cd ${quote(resolve(path, prefix))} && ` : ""}${line}`]);
		return agent;
	}

	async copyIncluded(repoRoot: string, checkout: string): Promise<string[]> {
		if (!existsSync(join(repoRoot, INCLUDE_FILE))) return [];
		const listed = await this.git(repoRoot, ["ls-files", "--others", "--ignored", `--exclude-from=${INCLUDE_FILE}`, "-z"]);
		const files = listed.split("\0").filter((file) => file && !file.startsWith(".git/") && !isAbsolute(file) && !file.split("/").includes(".."));
		for (const file of files) {
			const target = join(checkout, file);
			mkdirSync(dirname(target), { recursive: true });
			cpSync(join(repoRoot, file), target, { force: false, errorOnExist: false });
		}
		return files;
	}

	async status(agent: WorktreeAgent): Promise<WorktreeStatus> {
		try {
			const [shortstat, ahead, dirty] = await Promise.all([
				this.git(agent.path, ["diff", "--shortstat", agent.baseRef]),
				this.git(agent.path, ["rev-list", "--count", `${agent.baseRef}..HEAD`]),
				this.git(agent.path, ["status", "--porcelain"]),
			]);
			const state = await this.herdrJson(["agent", "get", agent.paneId]).then((r) => (isRecord(r.agent) && typeof r.agent.agent_status === "string" ? r.agent.agent_status : undefined)).catch(() => undefined);
			return { agent, commits: Number(ahead.trim()) || 0, ...parseShortstat(shortstat), uncommitted: dirty.split("\n").filter(Boolean).length, ...(state ? { agentState: state } : {}), missing: false };
		} catch {
			return { agent, commits: 0, files: 0, insertions: 0, deletions: 0, uncommitted: 0, missing: true };
		}
	}

	reviewCommand(agent: WorktreeAgent): string[] {
		const p = quote(agent.path);
		const base = quote(agent.baseRef);
		const script = `cd ${p} && { git --no-pager log --oneline ${base}..HEAD; echo; git status --short; echo; git diff --stat ${base}; echo; git diff --color=always ${base}; } | less -R; exec "$SHELL" -l`;
		return ["sh", "-c", script];
	}

	async merge(agent: WorktreeAgent): Promise<string> {
		const [mainDirty, agentDirty] = await Promise.all([this.git(agent.repoRoot, ["status", "--porcelain"]), this.git(agent.path, ["status", "--porcelain"])]);
		if (agentDirty.trim()) throw new Error(`the worktree has uncommitted changes; ask the agent to commit them first (${agent.path})`);
		if (mainDirty.trim()) throw new Error(`the main checkout has uncommitted changes; commit or stash them before merging (${agent.repoRoot})`);
		const ahead = Number((await this.git(agent.path, ["rev-list", "--count", `${agent.baseRef}..HEAD`])).trim()) || 0;
		if (ahead === 0) throw new Error("nothing to merge: the agent has no commits yet");
		try {
			await this.git(agent.repoRoot, ["merge", "--no-ff", "--no-edit", agent.branch]);
		} catch (error) {
			await this.git(agent.repoRoot, ["merge", "--abort"]).catch(() => "");
			throw new Error(`merge of ${agent.branch} had conflicts and was aborted; resolve it by hand (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
		}
		return `merged ${ahead} commit${ahead === 1 ? "" : "s"} from ${agent.branch}`;
	}

	async discard(agent: WorktreeAgent, deleteBranch = true): Promise<void> {
		await this.herdrJson(["worktree", "remove", "--workspace", agent.workspaceId, "--force", "--trust-repository"]).catch(async () => {
			await this.git(agent.repoRoot, ["worktree", "remove", "--force", agent.path]).catch(() => "");
		});
		if (deleteBranch) await this.git(agent.repoRoot, ["branch", "-D", agent.branch]).catch(() => "");
		this.registry.remove(agent.id);
	}
}

function quote(part: string): string {
	return /^[\w./:=@%+-]+$/.test(part) ? part : `'${part.replace(/'/g, "'\\''")}'`;
}
