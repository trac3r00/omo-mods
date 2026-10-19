import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultGit, parseShortstat, slugify, WorktreeRegistry, Worktrees, type HerdrCall } from "../src/modules/worktrees/core.ts";
import { statusLine } from "../src/modules/worktrees/index.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function setup(): { repo: string; data: string; calls: string[][]; w: Worktrees } {
	const root = mkdtempSync(join(tmpdir(), "omo-wt-"));
	dirs.push(root);
	const repo = join(root, "repo");
	git(root, "init", "-q", "-b", "main", repo);
	git(repo, "config", "user.email", "t@example.invalid");
	git(repo, "config", "user.name", "t");
	writeFileSync(join(repo, "a.txt"), "one\n");
	git(repo, "add", ".");
	git(repo, "commit", "-qm", "init");
	const calls: string[][] = [];
	const herdr: HerdrCall = async (args) => {
		calls.push(args);
		if (args[0] === "worktree" && args[1] === "create") {
			if (args[args.indexOf("--workspace") + 1] === "outside") return JSON.stringify({ error: { code: "not_git_worktree", message: "Herdr worktree actions require a workspace inside a Git work tree" } });
			const source = args.includes("--cwd") ? args[args.indexOf("--cwd") + 1] : undefined;
			if (args[args.indexOf("--workspace") + 1] === "linked" || (source && realpathSync(source) !== realpathSync(repo))) {
				return JSON.stringify({ error: { code: "linked_worktree_source", message: "New and open worktree actions start from the repo parent workspace." } });
			}
			const branch = args[args.indexOf("--branch") + 1]!;
			const base = args[args.indexOf("--base") + 1]!;
			const path = join(root, branch.replace(/\//g, "_"));
			git(repo, "worktree", "add", "-q", "-b", branch, path, base);
			return JSON.stringify({ result: { workspace: { workspace_id: "w9", worktree: { checkout_path: path } }, root_pane: { pane_id: "w9-1" } } });
		}
		if (args[0] === "agent") return JSON.stringify({ result: { agent: { agent_status: "working" } } });
		if (args[0] === "pane" && args[1] === "run") return "";
		if (args[0] === "worktree" && args[1] === "remove") throw new Error("herdr unavailable");
		return "{}";
	};
	return { repo, data: join(root, "data"), calls, w: new Worktrees(new WorktreeRegistry(join(root, "data")), defaultGit, herdr) };
}

describe("worktree helpers", () => {
	test("slugify and shortstat", () => {
		expect(slugify("Fix the Login bug!!")).toBe("fix-the-login-bug");
		expect(slugify("???")).toBe("task");
		expect(parseShortstat(" 2 files changed, 5 insertions(+), 1 deletion(-)")).toEqual({ files: 2, insertions: 5, deletions: 1 });
		expect(parseShortstat("")).toEqual({ files: 0, insertions: 0, deletions: 0 });
	});
});

describe("Worktrees", () => {
	test("create, status, merge, discard against a real repo", async () => {
		const { repo, calls, w } = setup();
		const agent = await w.create({ task: "add b file", cwd: repo, workspaceId: "w1", command: ["omo", "add b file"], id: "x1" });
		expect(agent.branch).toBe("omo/add-b-file-x1");
		expect(calls[0]).toContain("--workspace");
		expect(calls[1]).toEqual(["pane", "run", "w9-1", "env OMO_MODS_WORKTREE_SESSION=1 omo 'add b file'"]);
		expect(w.registry.resolve("1")?.id).toBe("x1");
		expect(w.registry.resolve(agent.branch)?.id).toBe("x1");

		await expect(w.merge(agent)).rejects.toThrow("no commits");
		writeFileSync(join(agent.path, "b.txt"), "two\n");
		await expect(w.merge(agent)).rejects.toThrow("uncommitted");
		const dirty = await w.status(agent);
		expect(dirty.uncommitted).toBe(1);
		git(agent.path, "add", ".");
		git(agent.path, "commit", "-qm", "b");

		const status = await w.status(agent);
		expect(status).toMatchObject({ commits: 1, files: 1, insertions: 1, uncommitted: 0, agentState: "working", missing: false });
		expect(statusLine(1, status)).toContain("1 commit · 1 file +1 -0");

		expect(await w.merge(agent)).toBe("merged 1 commit from omo/add-b-file-x1");
		expect(git(repo, "log", "--oneline", "-3")).toContain("b");

		await w.discard(agent);
		expect(w.registry.list()).toEqual([]);
		expect(git(repo, "branch", "--list", agent.branch).trim()).toBe("");
		expect((await w.status(agent)).missing).toBe(true);
	});

	test("a session whose Herdr workspace is outside the repo creates the worktree from the repo instead", async () => {
		const { repo, calls, w } = setup();
		const agent = await w.create({ task: "t", cwd: repo, workspaceId: "outside", command: ["omo", "t"], id: "o1" });
		expect(calls.slice(0, 2).map((c) => c.slice(2, 4))).toEqual([["--workspace", "outside"], ["--cwd", realpathSync(repo)]]);
		expect(agent.workspaceId).toBe("w9");
	});

	for (const workspaceId of [undefined, "linked"]) {
		test(`a linked checkout launches from its repo parent while retaining its own HEAD (${workspaceId ?? "cwd"})`, async () => {
			// Given a linked checkout with a commit absent from the main checkout.
			const { repo, calls, w } = setup();
			const linked = join(repo, "..", "linked");
			git(repo, "worktree", "add", "-qb", "linked-task", linked);
			writeFileSync(join(linked, "linked.txt"), "linked task\n");
			git(linked, "add", ".");
			git(linked, "commit", "-qm", "linked change");
			const head = git(linked, "rev-parse", "HEAD").trim();
			// When a new CLI workspace is requested from that linked checkout.
			const agent = await w.create({ task: "next task", cwd: linked, workspaceId, command: ["codex"], id: "l1" });
			// Then Herdr starts from the parent, but the new branch starts at the invoking checkout's commit.
			expect(calls[0]?.slice(2, 4)).toEqual(["--cwd", realpathSync(repo)]);
			expect(agent.baseRef).toBe(head);
			expect(agent.repoRoot).toBe(realpathSync(linked));
			expect(readFileSync(join(agent.path, "linked.txt"), "utf8")).toBe("linked task\n");
		});
	}

	test("a launch from a repository subdirectory keeps that directory inside the new checkout", async () => {
		const { repo, calls, w } = setup();
		const subdir = join(repo, "client");
		mkdirSync(subdir);
		writeFileSync(join(subdir, "file.txt"), "client\n");
		git(repo, "add", ".");
		git(repo, "commit", "-qm", "client directory");
		const agent = await w.create({ task: "client session", cwd: subdir, command: ["claude"], id: "s1" });
		expect(calls[1]).toEqual(["pane", "run", "w9-1", `cd ${join(agent.path, "client")} && env OMO_MODS_WORKTREE_SESSION=1 claude`]);
	});

	test("attached task images are retained in the worktree and passed to the new session", async () => {
		// Given a new task with an image.
		const { repo, calls, w } = setup();
		const image = Buffer.from("task-image");
		// When its isolated session starts.
		const agent = await w.create({ task: "inspect image", cwd: repo, command: ["omo", "inspect image"], id: "i1", images: [{ mimeType: "image/png", data: image.toString("base64") }] });
		// Then the child receives the same bytes through a retained CLI attachment.
		const file = join(agent.path, ".omo", "inputs", "i1", "1.png");
		expect(readFileSync(file)).toEqual(image);
		expect(calls[1]?.[3]).toContain(`@${file}`);
	});

	test("merge conflict is aborted and main stays clean", async () => {
		const { repo, w } = setup();
		const agent = await w.create({ task: "edit a", cwd: repo, command: ["omo", "edit a"], id: "c1" });
		writeFileSync(join(agent.path, "a.txt"), "agent\n");
		git(agent.path, "commit", "-qam", "agent");
		writeFileSync(join(repo, "a.txt"), "main\n");
		git(repo, "commit", "-qam", "main");
		await expect(w.merge(agent)).rejects.toThrow("conflicts and was aborted");
		expect(git(repo, "status", "--porcelain").trim()).toBe("");
	});
});
