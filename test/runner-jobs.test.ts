import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applyRunnerRequest, canPullRunner } from "../src/modules/dashboard/runner-requests.ts";
import { handoffRows, writeStatusCache } from "../src/modules/runner/handoffs.ts";
import { jumpToSession, listPanes, readSpaces, resumeOnRunner, runOnRunner, spacesPath } from "../src/modules/runner/launch.ts";
import { defaultExec, parseProbe, PROBE_SCRIPT, type Exec } from "../src/modules/runner/remote.ts";
import { collectJob } from "../src/modules/runner/jobs.ts";
import { pushRepo } from "../src/modules/runner/sync.ts";
import { runnerPolicy } from "../src/modules/runner/policy.ts";
import { openTerminal } from "../src/modules/runner/terminal.ts";
import { posixShell } from "../src/shared/shell.ts";
import { asLocal, asRemote, posixPath, posixTest, testShell, typedCommand, windows } from "./platform.ts";

if (windows) setDefaultTimeout(30_000);
const roots: string[] = [];
const gitBash = join(dirname(testShell), "bash.exe");
let sshProgram = "";
/** Windows starts only programs, so its stand-in for ssh is compiled once instead of being a script. */
beforeAll(() => {
	if (!windows) return;
	const dir = mkdtempSync(join(tmpdir(), "runner-ssh-"));
	writeFileSync(join(dir, "ssh.ts"), `const { FAKE_HOME: home = "" } = process.env;
const run = Bun.spawnSync([${JSON.stringify(gitBash)}, "-c", process.argv.at(-1)!], { stdio: ["inherit", "inherit", "inherit"], env: { ...process.env, HOME: home, OMO_HOME: home + "/external", OMO_MEMORY_HOME: home + "/memory" } });
process.exit(run.exitCode);`);
	execFileSync(process.execPath, ["build", "--compile", join(dir, "ssh.ts"), "--outfile", join(dir, "ssh.exe")], { stdio: "ignore" });
	sshProgram = join(dir, "ssh.exe");
});
afterAll(() => { if (sshProgram) rmSync(dirname(sshProgram), { recursive: true, force: true }); });
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Real Git, tar, shells and file transfer. Only SSH, Herdr and model inference are replaced.
function fixture() {
	const root = mkdtempSync(join(tmpdir(), "runner-job-"));
	roots.push(root);
	const home = join(root, "host");
	const repo = join(root, "source repo");
	const dataDir = join(root, "data");
	const bin = join(home, ".bun/bin");
	const runner = { name: "fixture", srcDir: `${asRemote(home)}/src` };
	for (const path of [bin, join(home, ".omo/agent"), join(repo, ".omo"), dataDir]) mkdirSync(path, { recursive: true });
	writeFileSync(join(dataDir, "config-omo-runner.json"), JSON.stringify({ runners: [runner] }));
	const file = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/bash\nset -eu\n${body}\n`, { mode: 0o700 });
	if (windows) {
		linkSync(sshProgram, join(bin, "ssh.exe"));
		file("sha256sum", 'test "$1" = -c || set -- --text "$@"; exec /usr/bin/sha256sum "$@"');
	} else file("ssh", 'export HOME="$FAKE_HOME" OMO_HOME="$FAKE_HOME/external" OMO_MEMORY_HOME="$FAKE_HOME/memory"; exec bash -c "${!#}"');
	file("omo", `if [[ "$*" == *--list-models* ]]; then
  printf 'provider model context\\nanthropic opus 1M\\nopenai gpt 1M\\n'
  exit 0
fi
test "$HOME" != "$FAKE_HOME"
test "$OMO_HOME" = "$HOME/.omo"
test "$OMO_MEMORY_HOME" = "$OMO_HOME/memory"
test ! -e "$OMO_CODING_AGENT_DIR/auth.json"
test ! -L "$OMO_CODING_AGENT_DIR/models.json"
test ! -e "$HOME/.cpa/private"
cp "$OMO_CODING_AGENT_DIR/models.json" inventory
cp "$OMO_CODING_AGENT_DIR/settings.json" policy
test "$(cat "$OMO_CODING_AGENT_DIR/mcp.json")" = '{"mcpServers":{"_ast_grep":{"enabled":false},"context7":{"enabled":false},"grep_app":{"enabled":false}}}'
test "$(cat "$HOME/.omo/omo.json")" = '{"memory":{"enabled":false},"enabled_skills":[],"telemetry":{"enabled":false}}'
test ! -e .omo/prior
test ! -e "$HOME/previous"
test "$(cat base)" = dirty
test "$(cat extra)" = input
printf '%s\\n' "$@" > flags
echo touched > "$HOME/previous"
echo result > base
if [[ "$*" == *--rebind* ]]; then
  test "$(cat "\${!#}")" = migrated
  test "$(cat "\${!#%.jsonl}-artifacts/proof")" = companion
fi
mkdir -p .omo
echo proof > .omo/proof
echo transcript > "$OMO_CODING_AGENT_SESSION_DIR/session.jsonl"
echo "worker evidence"
exit "\${FAKE_EXIT:-0}"`);
	writeFileSync(join(home, ".omo/agent/auth.json"), "{}");
	mkdirSync(join(home, ".cpa"));
	writeFileSync(join(home, ".cpa/key"), "fixture");
	writeFileSync(join(home, ".cpa/private"), "not a worker input");
	writeFileSync(join(home, ".omo/agent/models.json"), JSON.stringify({ providers: {
		other: { models: [{ id: "unrelated" }] },
		cpa: {
			api: "openai-responses", baseUrl: "https://fixture.invalid/v1", apiKey: { $file: "~/.cpa/key" },
			models: ["claude-opus-5-5", "claude-sonnet-5-5", "opencode-go/deepseek-v4.1-flash", "gpt-6-luna-fast"].map(id => ({ id })),
		},
	} }));
	writeFileSync(join(home, ".omo/agent/mcp.json"), '{"mcpServers":{"private":{"enabled":true}}}');
	writeFileSync(join(repo, ".omo/prior"), "private");
	const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, env: { ...process.env, GIT_CONFIG_GLOBAL: join(root, "no-config"), GIT_CONFIG_NOSYSTEM: "1" } });
	git("init", "-q");
	writeFileSync(join(repo, "base"), "clean");
	git("add", "base", ".omo/prior");
	git("-c", "user.email=fixture@example.invalid", "-c", "user.name=Fixture", "commit", "-qm", "fixture");
	writeFileSync(join(repo, "base"), "dirty");
	writeFileSync(join(repo, "extra"), "input");
	const exec: Exec = ([program = "", ...args], options = {}) => {
		const argv = !windows ? [program, ...args] : [posixShell("bash"), "bash"].includes(program) ? [gitBash, ...args] : [gitBash, "-c", '"$0" "$@"', program, ...args];
		const PATH = windows ? `${posixPath(bin)};${process.env.PATH}` : `${bin}:${process.env.PATH}`;
		return defaultExec(argv, { ...options, env: { ...options.env, PATH, FAKE_HOME: asRemote(home), ...(windows ? { SENPI_GIT_BASH_PATH: gitBash } : {}) } });
	};
	let command = "";
	const run = async (args: string[]) => {
		if (args[1] === "create") return JSON.stringify({ result: { root_pane: { pane_id: "p", workspace_id: "w" } } });
		if (args[1] !== "run" || command) throw new Error("expected one launch command");
		command = args[3]!;
		return "{}";
	};
	const start = async (sessionFile?: string) => {
		command = "";
		const options = { repo, runner, exec, run, spaces: spacesPath(dataDir) };
		const launch = sessionFile ? await resumeOnRunner({ ...options, sessionFile }) : await runOnRunner({ ...options, prompt: "read 'this' literally" });
		return { ...launch, command: typedCommand(command) };
	};
	return { home, repo, dataDir, runner, start, exec };
}

test("a job reaches the runner, comes back verified, leaves nothing there and cannot be started twice", async () => {
	const f = fixture();
	const job = await f.start();
	expect(existsSync(asLocal(job.remoteDir))).toBe(true);
	const ran = await f.exec(["bash", "-c", job.command]);
	expect(ran.stdout + ran.stderr).toContain(`job ${job.jobId} exited`);
	const local = join(f.dataDir, "runner/jobs", job.jobId);
	expect(["changes.patch", "output.log", "sessions.tgz", "handoff.json"].filter((name) => !existsSync(join(local, "result", name)))).toEqual([]);
	expect(existsSync(join(local, "released"))).toBe(true);
	expect(existsSync(join(asLocal(job.remoteDir), "../.."))).toBe(false);
	expect((await f.exec(["bash", "-c", job.command])).stderr).toContain("SSH uncertain; job retained");
});

posixTest("consecutive jobs auto-collect success and failure before removing only their own sandbox", async () => {
	const f = fixture();
	const first = await f.start();
	const second = await f.start();
	expect(first.remoteDir).not.toBe(second.remoteDir);
	for (const [job, code] of [[first, 0], [second, 7]] as const) {
		const ran = await f.exec(["env", `FAKE_EXIT=${code}`, "bash", "-c", job.command]);
		expect(ran.code, ran.stderr + ran.stdout).toBe(code);
		expect(existsSync(asLocal(job.remoteDir))).toBe(false);
		expect(existsSync(join(asLocal(job.remoteDir), "../.."))).toBe(false);
		expect(existsSync(join(f.home, ".omo/agent/runner-handoffs", `${job.jobId}.json`))).toBe(false);
		if (job === first) expect(existsSync(asLocal(second.remoteDir))).toBe(true);
		const result = join(f.dataDir, "runner/jobs", job.jobId, "result");
		expect(readFileSync(join(result, "changes.patch"), "utf8")).toContain("+result");
		expect(readFileSync(join(result, "output.log"), "utf8")).toContain("worker evidence");
		const extract = (archive: string, path: string) => execFileSync("tar", ["-xOzf", join(result, archive), path], { encoding: "utf8" });
		const flags = extract("untracked.tgz", "flags");
		const ids = ["gpt-6-luna-fast", "claude-sonnet-5-5", "opencode-go/deepseek-v4.1-flash"];
		const inventory = JSON.parse(extract("untracked.tgz", "inventory"));
		expect(inventory.disabledProviders).toEqual(["anthropic", "openai"]);
		expect(Object.keys(inventory.providers)).toEqual(["cpa"]);
		expect(inventory.providers.cpa.models.map((m: { id: string }) => m.id)).toEqual(ids);
		expect(inventory.providers.cpa.whitelist).toEqual(ids);
		expect(inventory.providers.cpa.apiKey.$file).toBe(join(f.home, ".cpa/key"));
		const policy = JSON.parse(extract("untracked.tgz", "policy"));
		expect(policy.terminal).toEqual({ timeoutAction: "kill" });
		expect(policy.retry.fallbackChains).toEqual({
			"cpa/gpt-6-luna-fast": ["cpa/claude-sonnet-5-5:medium", "cpa/opencode-go/deepseek-v4.1-flash:high"],
			"cpa/claude-sonnet-5-5": ["cpa/opencode-go/deepseek-v4.1-flash:high"],
			"cpa/opencode-go/deepseek-v4.1-flash": [],
		});
		expect(flags).toContain("--model\ncpa/gpt-6-luna-fast:medium\n");
		expect(flags).toContain("--no-nested-agents");
		expect(flags).toContain("--omo-senpi-task-disabled");
		expect(flags).toContain("--tools\nread,grep,find,ls,edit,write,bash\n");
		expect(flags).toContain("--append-system-prompt");
		for (const flag of ["--no-skills", "--omo-senpi-memory-disabled", "--omo-senpi-builtin-mcps-disabled", "read 'this' literally"]) expect(flags).toContain(flag);
		expect(extract("state.tgz", ".omo/proof")).toBe("proof\n");
		expect(extract("sessions.tgz", "sessions/session.jsonl")).toBe("transcript\n");
	}
	expect(readFileSync(join(f.home, ".omo/agent/auth.json"), "utf8")).toBe("{}");
	expect(readFileSync(join(f.home, ".omo/agent/mcp.json"), "utf8")).toBe('{"mcpServers":{"private":{"enabled":true}}}');
	expect(readFileSync(join(f.repo, ".omo/prior"), "utf8")).toBe("private");
	expect(readFileSync(join(f.repo, "base"), "utf8")).toBe("dirty");
	const rows = handoffRows(readSpaces(spacesPath(f.dataDir)), [], Date.now(), [], f.dataDir);
	expect(rows[0]).toMatchObject({ sessionId: second.jobId, failed: true, error: "Runner exited with code 7", canResume: false });
});

posixTest("missing exit, wrong identity and corrupt transfers retain the job until a verified pull", async () => {
	const f = fixture();
	const job = await f.start();
	const collect = (id: string, exec = f.exec) => collectJob(f.dataDir, f.runner, f.repo, id, exec);
	await expect(collect("../other")).rejects.toThrow("job");
	await expect(collect(job.jobId)).rejects.toThrow("ended");
	await expect(collectJob(f.dataDir, { name: "other" }, f.repo, job.jobId, f.exec)).rejects.toThrow("match");
	const disconnected = await f.exec(["env", "FAKE_EXIT=255", "bash", "-c", job.command]);
	expect(disconnected.code).toBe(255);
	expect(existsSync(asLocal(job.remoteDir))).toBe(true);
	const replay = await f.exec(["bash", "-c", job.command]);
	expect(replay.code).toBe(255);
	expect(existsSync(asLocal(job.remoteDir))).toBe(true);
	const probe = await f.exec(["env", `HOME=${f.home}`, process.execPath, "-e", PROBE_SCRIPT]);
	const status = { ...parseProbe(probe.stdout), up: true, runner: f.runner, checkedAt: Date.now() };
	expect(status.sessions).toContainEqual(expect.objectContaining({ id: job.jobId, cwd: job.remoteDir, live: false }));
	writeStatusCache(f.dataDir, [status]);
	const runnerId = `${f.runner.name}:${job.jobId}`;
	expect(canPullRunner(f.dataDir, runnerId, f.repo)).toBe(true);
	const retry = { action: "runner", op: "retry", runnerId } as const;
	const deps = { dataDir: f.dataDir, cwd: f.repo, exec: f.exec };
	await expect(applyRunnerRequest(retry, deps)).rejects.toThrow("release");
	const corrupt: Exec = async (argv, options) => {
		const result = await f.exec(argv, options);
		if (argv.some(arg => arg.includes("changes.patch"))) {
			const path = argv.at(-1)?.match(/> '([^']+[\\/]changes.patch)'/)?.[1];
			if (path) writeFileSync(asLocal(path), "truncated");
		}
		return result;
	};
	await expect(collect(job.jobId, corrupt)).rejects.toThrow("checksum");
	expect(existsSync(asLocal(job.remoteDir))).toBe(true);
	const result = await collect(job.jobId);
	expect(result.exitCode).toBe(255);
	expect(existsSync(asLocal(job.remoteDir))).toBe(false);
	expect(canPullRunner(f.dataDir, runnerId, f.repo)).toBe(false);
	let retryCommand = "";
	await applyRunnerRequest(retry, { ...deps, run: async args => {
		if (args[1] === "create") return JSON.stringify({ result: { root_pane: { pane_id: "retry", workspace_id: "retry" } } });
		retryCommand = args[3]!;
		return "{}";
	} });
	const retried = readSpaces(spacesPath(f.dataDir)).at(-1)!;
	expect(retried.jobId).not.toBe(job.jobId);
	expect((await f.exec(["bash", "-c", typedCommand(retryCommand)])).code).toBe(0);
	expect(existsSync(asLocal(retried.remoteDir))).toBe(false);
});

posixTest("a missing worker model blocks before starting OmO instead of choosing another available model", async () => {
	const f = fixture();
	const file = join(f.home, ".omo/agent/models.json");
	const catalog = JSON.parse(readFileSync(file, "utf8"));
	catalog.providers.cpa.models.pop();
	writeFileSync(file, JSON.stringify(catalog));
	const job = await f.start();
	const ran = await f.exec(["bash", "-c", job.command]);
	expect(ran.code).not.toBe(0);
	expect(ran.stderr + ran.stdout).toContain("BLOCKED");
	expect(ran.stderr + ran.stdout).toContain("gpt-6-luna-fast");
	expect(existsSync(join(f.dataDir, "runner/jobs", job.jobId, "result", "changes.patch"))).toBe(true);
});

posixTest("resume stages only the named history and companion files, then disposes them", async () => {
	const f = fixture();
	const file = join(f.dataDir, "history.jsonl");
	writeFileSync(file, "migrated");
	mkdirSync(join(f.dataDir, "history-artifacts"));
	writeFileSync(join(f.dataDir, "history-artifacts/proof"), "companion");
	const job = await f.start(file);
	const result = await f.exec(["bash", "-c", job.command]);
	expect(result.code, result.stderr + result.stdout).toBe(0);
	const archive = join(f.dataDir, "runner/jobs", job.jobId, "result/untracked.tgz");
	const flags = execFileSync("tar", ["-xOzf", archive, "flags"], { encoding: "utf8" });
	expect(flags).toContain("--rebind\n");
	expect(flags).toContain("--model\ncpa/gpt-6-luna-fast:medium\n");
	expect(flags).toContain("--omo-senpi-task-disabled");
	const inventory = JSON.parse(execFileSync("tar", ["-xOzf", archive, "inventory"], { encoding: "utf8" }));
	expect(inventory.providers.cpa.whitelist).toEqual(["gpt-6-luna-fast", "claude-sonnet-5-5", "opencode-go/deepseek-v4.1-flash"]);
	expect(existsSync(join(asLocal(job.remoteDir), "../.."))).toBe(false);
	expect(existsSync(join(f.home, ".omo/agent/sessions/migrate"))).toBe(false);
	expect(readFileSync(file, "utf8")).toBe("migrated");
});

posixTest("without a Herdr window a job runs in one busy hc terminal and still collects its result", async () => {
	const f = fixture();
	const calls: Array<readonly string[]> = [];
	const headless = async () => async (program: string, args: readonly string[]) => {
		calls.push([program, ...args]);
		return JSON.stringify({ address: "t9", state: "live" });
	};
	const job = await runOnRunner({ repo: f.repo, runner: f.runner, exec: f.exec, headless, spaces: spacesPath(f.dataDir), prompt: "fix %s and 100%" });
	expect(job).toMatchObject({ paneId: "t9", core: true });
	expect(calls).toHaveLength(1);
	const call = calls[0]!;
	const at = call.indexOf("--");
	expect(call.slice(0, 2)).toEqual(["hc", "run"]);
	expect(call.slice(0, at)).toEqual(expect.arrayContaining(["--no-parent", "app=omo-runner", "runner=fixture", "repo=source repo", `job=${job.jobId}`]));
	const ran = await f.exec([...call.slice(at + 1)]);
	expect(ran.code, ran.stderr + ran.stdout).toBe(0);
	expect(ran.stdout).toStartWith(`\u001b]7501;state=working:app=omo-runner:msg=${Buffer.from(`fixture: source repo (${job.jobId.slice(0, 8)})`).toString("base64")}\u0007`);
	expect(existsSync(asLocal(job.remoteDir))).toBe(false);
	expect(existsSync(join(f.dataDir, "runner/jobs", job.jobId, "result", "changes.patch"))).toBe(true);
	expect(readSpaces(spacesPath(f.dataDir)).at(-1)).toMatchObject({ paneId: "t9", jobId: job.jobId });
});

test("an hc launch without a terminal address fails instead of recording a runner space", async () => {
	const f = fixture();
	const headless = async () => async () => JSON.stringify({ error: { kind: "refused" } });
	await expect(runOnRunner({ repo: f.repo, runner: f.runner, exec: f.exec, headless, spaces: spacesPath(f.dataDir), prompt: "work" })).rejects.toThrow(/hc ls --all --label job=[0-9a-f-]{36}/);
	expect(readSpaces(spacesPath(f.dataDir))).toEqual([]);
});

async function withPrograms(programs: Record<string, string>, body: (root: string) => Promise<void>) {
	const root = mkdtempSync(join(tmpdir(), "runner-host-"));
	roots.push(root);
	const names = ["HC_BIN_PATH", "HERDR_BIN_PATH", "HERDR_APP_BIN_PATH", "HC_TERMINAL_ID"];
	const saved = names.map(name => [name, process.env[name]] as const);
	try {
		delete process.env.HC_TERMINAL_ID;
		for (const [name, script] of Object.entries(programs)) {
			writeFileSync(join(root, name), `#!/bin/sh\n${script}\n`, { mode: 0o700 });
			process.env[name] = join(root, name);
		}
		await body(root);
	} finally {
		for (const [name, value] of saved) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	}
}

posixTest("runner panes come from hc when it is installed and from legacy Herdr when it is not", async () => {
	await withPrograms({
		HC_BIN_PATH: `echo '{"terminals":[{"address":"t1","state":"live"}]}'`,
		HERDR_BIN_PATH: `echo '{"result":{"panes":[{"pane_id":"w1:p1"}]}}'`,
	}, async root => {
		expect((await listPanes()).map(pane => pane.pane_id)).toEqual(["t1"]);
		process.env.HC_BIN_PATH = join(root, "missing");
		expect((await listPanes()).map(pane => pane.pane_id)).toEqual(["w1:p1"]);
	});
});

posixTest("with hc but no Herdr window, a runner session opens headless and asking to show it names the attach command", async () => {
	const f = fixture();
	await withPrograms({
		HC_BIN_PATH: `case "$1" in run) echo '{"address":"t3","state":"live"}';; ls) echo '{"terminals":[{"address":"t3","state":"live"}]}';; esac`,
		HERDR_APP_BIN_PATH: `echo '{"error":"no Herdr window"}'`,
	}, async () => {
		const session = { id: "s1", title: "", cwd: "/home/w/repo", file: "/s1.jsonl", live: true, last: "", lastAt: 1 };
		const options = { runner: f.runner, session, localCwd: f.repo, spaces: spacesPath(f.dataDir) };
		expect(await jumpToSession({ ...options, restart: true })).toEqual({ action: "opened", paneId: "t3", attach: "hc attach t3" });
		await expect(jumpToSession(options)).rejects.toThrow("hc attach t3");
	});
});

posixTest("a runner opened in a Herdr.app window carries the same labels, and a label failure does not stop it", async () => {
	await withPrograms({
		HC_BIN_PATH: `echo "$*" >> "$0.log"; test "$1" != label`,
		HERDR_APP_BIN_PATH: `case "$*" in *space.new*) echo '{"space":"sp1","terminal":"t5"}';; *) echo '{}';; esac`,
	}, async root => {
		const opened = await openTerminal({ cwd: root, label: "r: repo", command: "work", labels: { app: "omo-runner", runner: "r" } }, undefined, async () => undefined);
		expect(opened).toEqual({ paneId: "t5", workspaceId: "sp1", core: true });
		expect(readFileSync(join(root, "HC_BIN_PATH.log"), "utf8")).toBe("label t5 app=omo-runner runner=r\nsend t5 work\n");
	});
});

test("runner push carries unpushed commits, edits and new files of a repository whose name has a space", async () => {
	const f = fixture();
	const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: join(f.dataDir, "no-config"), GIT_CONFIG_NOSYSTEM: "1" } }).trim();
	const origin = join(f.home, "origin.git");
	git(f.repo, "clone", "-q", "--bare", ".", origin);
	git(f.repo, "remote", "add", "origin", origin);
	writeFileSync(join(f.repo, "unpushed"), "committed");
	git(f.repo, "add", "unpushed");
	git(f.repo, "commit", "-qm", "unpushed");
	writeFileSync(join(f.repo, "unpushed"), "edited");
	writeFileSync(join(f.repo, "new file"), "untracked");
	const pushed = await pushRepo(f.repo, f.runner, f.exec);
	expect(pushed.bundled).toBe(true);
	const remote = join(f.home, "src", "source repo");
	expect(git(remote, "rev-parse", "HEAD")).toBe(git(f.repo, "rev-parse", "HEAD"));
	expect(["unpushed", "new file"].map((name) => readFileSync(join(remote, name), "utf8"))).toEqual(["edited", "untracked"]);
});

posixTest("a standalone omo on the runner gets no plugin switches, which it refuses as unknown", async () => {
	const { runnerSetup } = await runnerPolicy();
	const root = mkdtempSync(join(tmpdir(), "runner-omo-"));
	try {
		const script = join(root, "script-omo");
		writeFileSync(script, "#!/bin/sh\nprintf '%s\\n' \"$@\"\n", { mode: 0o755 });
		const launcher = runnerSetup.slice(runnerSetup.indexOf("exec_runner_omo()"));
		const run = (omo: string) => execFileSync("sh", ["-euc", `${launcher}\nexec_runner_omo "$@"`, "sh", omo, "--omo-senpi-task-disabled", "--print", "two  words", "--omo-senpi-memory-disabled"], { encoding: "utf8" });
		expect(run(script)).toBe("--omo-senpi-task-disabled\n--print\ntwo  words\n--omo-senpi-memory-disabled\n");
		expect(run("/bin/echo")).toBe("--print two  words\n");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

posixTest("a job typed before its terminal's shell is ready still starts whole", async () => {
	const f = fixture();
	const job = await f.start();
	const done = Promise.withResolvers<number | null>();
	const deadline = setTimeout(() => done.reject(new Error("the typed command never finished")), 15_000);
	const terminal = Bun.spawn(["bash", "-c", 'read -r line; eval "$line"'], {
		env: { ...process.env, PATH: `${join(f.home, ".bun/bin")}:${process.env.PATH}`, FAKE_HOME: f.home },
		terminal: { cols: 80, rows: 24, data() {} }, onExit: (_child, code) => done.resolve(code),
	});
	try {
		terminal.terminal?.write(`${job.command}\n`);
		expect(await done.promise).toBe(0);
		expect(existsSync(job.remoteDir)).toBe(false);
	} finally {
		clearTimeout(deadline);
		terminal.kill();
	}
});
