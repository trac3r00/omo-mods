import { afterEach, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { interactiveLaunch, launchAgent } from "../src/modules/worktrees/launch.ts";
import type { CreateOptions } from "../src/modules/worktrees/core.ts";

const run = promisify(execFile);
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture() {
	const created: CreateOptions[] = [];
	const runCalls: Array<readonly string[]> = [];
	const focused: string[] = [];
	let repository = true;
	let fail = false;
	const options = {
		cwd: "/projects/repo",
		env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", OMO_MODS_WORKTREE_SESSION: "" },
		git: async () => {
			if (!repository) throw Object.assign(new Error("not a git repository"), { code: 128 });
			return "/projects/repo\n";
		},
		create: async (input: CreateOptions) => {
			if (fail) throw new Error("creation failed");
			created.push(input);
			return { id: "a1", task: input.task, branch: "omo/session-a1", path: "/worktrees/session-a1", repoRoot: input.cwd, baseRef: "head", workspaceId: "w2", paneId: "w2:p1", createdAt: 1 };
		},
		focus: async (id: string) => { focused.push(id); },
		run: async (command: readonly string[]) => { runCalls.push(command); return 17; },
	};
	return { options, created, runCalls, focused, outside: () => { repository = false; }, fail: () => { fail = true; } };
}

for (const client of ["omo", "pi", "claude", "codex", "opencode", "gemini"]) {
	test(`${client} opens an isolated space before starting with its original arguments`, async () => {
		const f = fixture();
		const command = [`/bin/${client}`, "--model", "provider/model", "task with spaces"];
		expect(await launchAgent(command, f.options)).toBe(0);
		expect(f.created).toEqual([{ task: `${client} session`, cwd: f.options.cwd, command }]);
		expect(f.focused).toEqual(["w2"]);
		expect(f.runCalls).toEqual([]);
	});
}

test("Codex directory overrides select the source instead of escaping the new checkout", async () => {
	const f = fixture();
	await launchAgent(["/bin/codex", "-C", "../other", "--model", "model"], f.options);
	expect(f.created[0]).toMatchObject({ cwd: "/projects/other", command: ["/bin/codex", "--model", "model"] });
});

for (const [client, args] of [
	["omo", ["--version"]], ["omo", ["--mode", "rpc"]], ["pi", ["--print", "task"]],
	["claude", ["-p", "task"]], ["claude", ["auth", "login"]], ["codex", ["exec", "task"]],
	["codex", ["resume"]], ["opencode", ["auth", "login"]], ["omo", ["--continue"]], ["pi", ["--session", "saved.jsonl"]], ["claude", ["--resume"]],
	["omo", ["--rebind", "saved.jsonl"]],
] as const) {
	test(`${client} ${args.join(" ")} is not an interactive launch`, () => {
		expect(interactiveLaunch(client, args)).toBe(false);
	});
}

test("an already isolated child bypasses another launch", async () => {
	const f = fixture();
	f.options.env.OMO_MODS_WORKTREE_SESSION = "1";
	expect(await launchAgent(["/bin/claude"], f.options)).toBe(17);
	expect(f.created).toEqual([]);
	expect(f.runCalls).toEqual([["/bin/claude"]]);
});

test("outside a repository the original client runs directly", async () => {
	const f = fixture();
	f.outside();
	expect(await launchAgent(["/bin/pi"], f.options)).toBe(17);
	expect(f.created).toEqual([]);
});

test("failed isolation never starts the client in the source checkout", async () => {
	const f = fixture();
	f.fail();
	await expect(launchAgent(["/bin/codex"], f.options)).rejects.toThrow("creation failed");
	expect(f.runCalls).toEqual([]);
});

for (const isolated of [false, true]) {
	test(`zsh wrappers preserve arguments and ${isolated ? "delegate before launching" : "pass through outside Herdr"}`, async () => {
		const root = mkdtempSync(join(tmpdir(), "omo-launch-shell-"));
		dirs.push(root);
		const bin = join(root, "bin");
		mkdirSync(bin);
		writeFileSync(join(bin, "omo"), `#!${process.execPath}\nconsole.log(JSON.stringify({direct:true,args:process.argv.slice(2)}));\n`, { mode: 0o755 });
		const launcher = join(root, "launcher.mjs");
		writeFileSync(launcher, "console.log(JSON.stringify({launch:process.argv.slice(2)}));\n");
		const { stdout } = await run("/bin/zsh", ["-f", "-c", 'source "$WORKTREE_SHELL_SOURCE"; omo "$@"', "test", "task with spaces", "*"], {
			env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HERDR_ENV: isolated ? "1" : "", HERDR_PANE_ID: "w1:p1", OMO_MODS_WORKTREE_SESSION: "", OMO_MODS_AGENT_LAUNCHER: launcher, WORKTREE_SHELL_SOURCE: join(import.meta.dir, "..", "scripts", "agent-worktree.zsh") },
		});
		expect(JSON.parse(stdout)).toEqual(isolated
			? { launch: ["worktree", "launch", "--", join(bin, "omo"), "task with spaces", "*"] }
			: { direct: true, args: ["task with spaces", "*"] });
	});
}
