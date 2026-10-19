import { afterEach, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { runnerCommand, statusLines } from "../src/modules/runner/cli.ts";
import { configPath, normalize, readRunnerConfig, remoteOmo, sshTarget, writeRunnerConfig } from "../src/modules/runner/config.ts";
import { openSpace, paneForSession, readSpaces, recordSpace, remoteCommand, spaceForSession } from "../src/modules/runner/launch.ts";
import { defaultExec, type Exec, parseProbe, PROBE_SCRIPT, rankRunners, type RunnerStatus } from "../src/modules/runner/remote.ts";
import { switcherPane, switchRows } from "../src/modules/runner/switch.ts";
import { sessionKey } from "../src/modules/runner/sync.ts";

const runner = (name: string, extra: Partial<RunnerStatus> = {}): RunnerStatus => ({ runner: { name, user: "doldori" }, up: true, cores: 8, load1: 1, availMb: 8192, sessions: [], checkedAt: 0, ...extra });
const runFile = promisify(execFile);
const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("runner config", () => {
	test("normalizes a partial file and rejects bad shapes", () => {
		const config = normalize({ provider: "ssh", runners: [{ name: "r1", host: "r1.local", vmid: 5 }], heavy: { minMinutes: 5 } });
		expect(config.provider).toBe("ssh");
		expect(config.runners).toEqual([{ name: "r1", host: "r1.local", vmid: 5 }]);
		expect(config.heavy).toEqual({ minMinutes: 5, maxParallelLocal: 3, workflows: ["mass-ulw", "ulw-research", "ulw-loop", "hyperplan"] });
		expect(() => normalize({ provider: "aws" })).toThrow(/provider/);
		expect(() => normalize({ runners: [{ name: "r1" }, { name: "r1" }] })).toThrow(/duplicate/);
		expect(() => normalize({ runners: [{ name: "bad name" }] })).toThrow(/name/);
	});

	test("round-trips through the config file and honours OMO_RUNNER_CONFIG", () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-runner-"));
		dirs.push(dir);
		const path = configPath(dir, {});
		expect(path).toBe(join(dir, "config-omo-runner.json"));
		expect(configPath(dir, { OMO_RUNNER_CONFIG: "/x/custom.json" })).toBe("/x/custom.json");
		expect(readRunnerConfig(path).runners).toEqual([]);
		writeRunnerConfig(path, normalize({ provider: "pve", runners: [{ name: "a", ip: "10.0.0.5", user: "u" }] }));
		expect(readRunnerConfig(path).runners[0]).toEqual({ name: "a", ip: "10.0.0.5", user: "u" });
		expect(JSON.parse(readFileSync(path, "utf8")).version).toBe(1);
	});

	test("derives ssh target and remote paths from the entry", () => {
		expect(sshTarget({ name: "a", host: "alias" })).toBe("alias");
		expect(sshTarget({ name: "a", ip: "10.0.0.5", user: "u" })).toBe("u@10.0.0.5");
		expect(remoteOmo({ name: "a", user: "u" })).toBe("/home/u/.bun/bin/omo");
		expect(remoteOmo({ name: "a", omo: "/opt/omo" })).toBe("/opt/omo");
		expect(sessionKey("/home/u/src/repo")).toBe("--home-u-src-repo--");
	});
});

describe("runner probe", () => {
	test("default execution delivers input and closes the child stdin", async () => {
		const input = "tracked patch\n";
		const result = await defaultExec([process.execPath, "-e", `let input = ""; process.stdin.setEncoding("utf8"); process.stdin.on("data", chunk => input += chunk); process.stdin.on("end", () => process.stdout.write(input));`], { input, timeoutMs: 5_000 });
		expect(result).toMatchObject({ code: 0, stdout: input, stderr: "" });
	}, 10_000);

	test("parses the probe document and ranks the least busy runner first", () => {
		const parsed = parseProbe(`noise\n${JSON.stringify({ hostname: "r1", cores: 8, load1: 2.5, availMb: 4096, totalMb: 16384, omoVersion: "omo 5.1.33", sessions: [{ id: "abc", title: "Research X", cwd: "/home/u/src/repo", workflow: "mass-ulw", last: "done", lastAt: 5, pid: 42, file: "/f", live: true }, { id: 7 }] })}`);
		expect(parsed.sessions).toEqual([{ id: "abc", title: "Research X", cwd: "/home/u/src/repo", workflow: "mass-ulw", last: "done", lastAt: 5, pid: 42, file: "/f", live: true }]);
		expect(parsed.load1).toBe(2.5);
		const idle = runner("idle");
		const busy = runner("busy", { sessions: [{ id: "s", title: "", cwd: "/x", last: "", lastAt: 0, file: "", live: true }] });
		const loaded = runner("loaded", { load1: 7 });
		const down = runner("down", { up: false, error: "timeout" });
		expect(rankRunners([down, loaded, busy, idle]).map((s) => s.runner.name)).toEqual(["idle", "loaded", "busy", "down"]);
		expect(PROBE_SCRIPT).toContain("MemAvailable");
	});

	test("status lines name the workflow and the last reply", () => {
		const lines = statusLines([runner("r1", { omoVersion: "omo 5", sessions: [{ id: "0123456789", title: "Deep dive", cwd: "/home/u/src/repo", workflow: "ulw-research", last: "Reading reports", lastAt: 60_000, file: "", live: true }] }), runner("r2", { up: false, error: "no route" })], 120_000);
		expect(lines[0]).toContain("r1: up, load 1.0/8 cores, 8 GB free, omo 5, 1 live session");
		expect(lines[1]).toContain('running repo [ulw-research] 01234567 "Deep dive" (1m ago)');
		expect(lines[1]).toContain("Reading reports");
		expect(lines[2]).toBe("r2: DOWN (no route)");
	});
});

describe("runner launch", () => {
	test("an SSH alias expands home paths only on the remote shell", async () => {
		const home = realpathSync(mkdtempSync(join(tmpdir(), "omo-runner-home-")));
		dirs.push(home);
		mkdirSync(join(home, "repo with space"));
		mkdirSync(join(home, ".bun", "bin"), { recursive: true });
		symlinkSync("/bin/echo", join(home, ".bun", "bin", "omo"));
		const commands: string[][] = [];
		await openSpace({
			runner: { name: "alias" }, cwd: home, label: "remote",
			remote: remoteCommand({ name: "alias" }, "~/repo with space", { rebind: "~/.omo/session.jsonl" }),
			run: async (argv) => {
				commands.push(argv);
				return argv[0] === "workspace"
					? JSON.stringify({ result: { root_pane: { pane_id: "w1:p1", workspace_id: "w1" } } })
					: "";
			},
		});
		const command = commands.find((argv) => argv[0] === "pane")?.[3];
		if (!command) throw new Error("no remote launch command");
		// Only SSH is replaced; both the local and remote shell parse the real command.
		const { stdout } = await runFile("/bin/sh", ["-c", `ssh() { shift; shift; HOME="$REMOTE_HOME" /bin/sh -c "$1"; }; ${command}`], {
			env: { ...process.env, HOME: "/not-the-remote-home", REMOTE_HOME: home }, timeout: 5_000,
		});
		expect(stdout.trim()).toBe(`--rebind ${home}/.omo/session.jsonl`);
	});

	test("remote command uses absolute paths and the chosen mode", () => {
		const r = { name: "r1", user: "u" };
		expect(remoteCommand(r, "/home/u/src/repo", { name: "lbl" })).toBe("cd '/home/u/src/repo' && exec '/home/u/.bun/bin/omo' --name 'lbl'");
		expect(remoteCommand(r, "/home/u/src/repo", { session: "abc" })).toBe("cd '/home/u/src/repo' && exec '/home/u/.bun/bin/omo' --session 'abc'");
		expect(remoteCommand(r, "/home/u/src/repo", { rebind: "/home/u/.omo/agent/sessions/migrate/x.jsonl" })).toContain("--rebind '/home/u/.omo/agent/sessions/migrate/x.jsonl'");
	});

	test("finds the Herdr pane attached to a runner session by repo + runner name or by title", () => {
		const session = { id: "abc", title: "Research Marvel AI Assistants", cwd: "/home/u/src/doldori", last: "", lastAt: 0, file: "", live: true };
		const panes = [
			{ pane_id: "w1:p1", workspace_id: "w1", cwd: "/Users/me/src/other", terminal_title: "OmO - x - other" },
			{ pane_id: "w2:p1", workspace_id: "w2", cwd: "/Users/me/src/doldori", title: "omo-runner-02: doldori" },
			{ pane_id: "w3:p1", workspace_id: "w3", cwd: "/Users/me", terminal_title: "OmO - Research Marvel AI Assistants - doldori" },
		];
		expect(paneForSession(panes, { name: "omo-runner-02" }, session)?.pane_id).toBe("w2:p1");
		expect(paneForSession(panes, { name: "omo-runner-09" }, session)?.pane_id).toBe("w3:p1");
		expect(paneForSession(panes.slice(0, 1), { name: "omo-runner-02" }, session)).toBeUndefined();
	});

	test("recorded spaces win over title matching and ignore closed panes", () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-runner-spaces-"));
		dirs.push(dir);
		const path = join(dir, "spaces.json");
		expect(readSpaces(path)).toEqual([]);
		recordSpace(path, { runner: "r1", remoteDir: "/home/u/src/repo", paneId: "w1:p1", workspaceId: "w1", openedAt: 1 });
		recordSpace(path, { runner: "r1", remoteDir: "/home/u/src/repo", sessionId: "abc", paneId: "w2:p1", workspaceId: "w2", openedAt: 2 });
		const session = { id: "abc", title: "", cwd: "/home/u/src/repo", last: "", lastAt: 0, file: "", live: true };
		const panes = [{ pane_id: "w1:p1", workspace_id: "w1" }, { pane_id: "w2:p1", workspace_id: "w2" }];
		expect(spaceForSession(readSpaces(path), panes, { name: "r1" }, session)?.paneId).toBe("w2:p1");
		expect(spaceForSession(readSpaces(path), panes.slice(0, 1), { name: "r1" }, session)?.paneId).toBe("w1:p1");
		expect(spaceForSession(readSpaces(path), panes, { name: "r1" }, { ...session, id: "other", cwd: "/elsewhere" })).toBeUndefined();
		expect(spaceForSession(readSpaces(path), [], { name: "r1" }, session)).toBeUndefined();
	});
});

describe("runner switcher pane", () => {
	test("lists runners with their sessions, moves between sessions and jumps on Enter", async () => {
		const statuses = [
			runner("r1", { sessions: [{ id: "s1", title: "First", cwd: "/home/u/src/a", last: "working", lastAt: 1_000, file: "", live: true }, { id: "s2", title: "Second", cwd: "/home/u/src/b", last: "", lastAt: 500, file: "", live: false }] }),
			runner("r2"),
		];
		const rows = switchRows(statuses);
		expect(rows.map((r) => r.kind)).toEqual(["runner", "session", "session", "runner", "empty"]);
		const jumped: string[] = [];
		const refresh = Promise.withResolvers<RunnerStatus[]>();
		let resolveJump: (() => void) | undefined;
		const jumpedOnce = new Promise<void>((resolve) => {
			resolveJump = resolve;
		});
		const pane = switcherPane({
			refresh: () => refresh.promise,
			jump: async (row) => {
				jumped.push(row.session?.id ?? "?");
				resolveJump?.();
				return "focused";
			},
			now: () => 2_000,
		});
		pane.render(80, 0);
		refresh.resolve(statuses);
		await refresh.promise;
		const lines = pane.render(80, 1);
		expect(lines[0]).toContain("1 live sessions");
		expect(lines.find((l) => l.startsWith("\u25cf r1"))).toContain("1 live");
		expect(lines.some((l) => l.includes("\u276f \u25b6 a First"))).toBe(true);
		expect(lines.some((l) => l.includes("(no sessions)"))).toBe(true);
		expect(pane.selected()).toBe(1);
		pane.onKey("j");
		expect(pane.selected()).toBe(2);
		pane.onKey("j");
		expect(pane.selected()).toBe(2);
		pane.onKey("k");
		expect(pane.selected()).toBe(1);
		expect(pane.onKey("\r")).toBeUndefined();
		await jumpedOnce;
		expect(jumped).toEqual(["s1"]);
		expect(pane.onKey("q")).toBe("quit");
	});
});

describe("runner cli", () => {
	test("setup writes config and status reports DOWN runners through the injected exec", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-runner-cli-"));
		dirs.push(dir);
		const out: string[] = [];
		const exec: Exec = async (argv) => (argv[0] === "ssh" ? { code: 255, stdout: "", stderr: "ssh: connect to host r1 port 22: No route to host" } : { code: 0, stdout: "", stderr: "" });
		expect(await runnerCommand(["setup", "provider", "ssh"], { dataDir: dir, out: (t) => out.push(t), exec })).toBe(0);
		expect(await runnerCommand(["setup", "add", "r1", "host=r1", "user=u", "cores=4"], { dataDir: dir, out: (t) => out.push(t), exec })).toBe(0);
		expect(readRunnerConfig(join(dir, "config-omo-runner.json"))).toMatchObject({ provider: "ssh", runners: [{ name: "r1", host: "r1", user: "u", cores: 4 }] });
		expect(await runnerCommand(["status"], { dataDir: dir, out: (t) => out.push(t), exec })).toBe(1);
		expect(out.at(-1)).toBe("r1: DOWN (ssh: connect to host r1 port 22: No route to host)");
		expect(await runnerCommand(["setup", "remove", "r1"], { dataDir: dir, out: (t) => out.push(t), exec })).toBe(0);
		expect(readRunnerConfig(join(dir, "config-omo-runner.json")).runners).toEqual([]);
		expect(await runnerCommand(["bogus"], { dataDir: dir, out: (t) => out.push(t), exec })).toBe(2);
	});
});
