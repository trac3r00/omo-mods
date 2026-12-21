import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyRunnerRequest, canPullRunner } from "../src/modules/dashboard/runner-requests.ts";
import { handoffRows, writeStatusCache } from "../src/modules/runner/handoffs.ts";
import { readSpaces, resumeOnRunner, runOnRunner, spacesPath } from "../src/modules/runner/launch.ts";
import { defaultExec, parseProbe, PROBE_SCRIPT, type Exec } from "../src/modules/runner/remote.ts";
import { collectJob } from "../src/modules/runner/jobs.ts";

const roots: string[] = [];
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
	const runner = { name: "fixture", srcDir: join(home, "src") };
	for (const path of [bin, join(home, ".omo/agent"), join(repo, ".omo"), dataDir]) mkdirSync(path, { recursive: true });
	writeFileSync(join(dataDir, "config-omo-runner.json"), JSON.stringify({ runners: [runner] }));
	const file = (name: string, body: string) => writeFileSync(join(bin, name), `#!/bin/bash\nset -eu\n${body}\n`, { mode: 0o700 });
	file("ssh", 'export HOME="$FAKE_HOME" OMO_HOME="$FAKE_HOME/external" OMO_MEMORY_HOME="$FAKE_HOME/memory"; exec bash -c "${!#}"');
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
	const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
	git("init", "-q");
	writeFileSync(join(repo, "base"), "clean");
	git("add", "base", ".omo/prior");
	git("-c", "user.email=fixture@example.invalid", "-c", "user.name=Fixture", "commit", "-qm", "fixture");
	writeFileSync(join(repo, "base"), "dirty");
	writeFileSync(join(repo, "extra"), "input");
	const exec: Exec = (argv, options) => defaultExec(["env", `PATH=${bin}:${process.env.PATH}`, `FAKE_HOME=${home}`, ...argv], options);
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
		return { ...launch, command };
	};
	return { home, repo, dataDir, runner, start, exec };
}

test("consecutive jobs auto-collect success and failure before removing only their own sandbox", async () => {
	const f = fixture();
	const first = await f.start();
	const second = await f.start();
	expect(first.remoteDir).not.toBe(second.remoteDir);
	for (const [job, code] of [[first, 0], [second, 7]] as const) {
		const ran = await f.exec(["env", `FAKE_EXIT=${code}`, "bash", "-c", job.command]);
		expect(ran.code, ran.stderr + ran.stdout).toBe(code);
		expect(existsSync(job.remoteDir)).toBe(false);
		expect(existsSync(join(job.remoteDir, "../.."))).toBe(false);
		expect(existsSync(join(f.home, ".omo/agent/runner-handoffs", `${job.jobId}.json`))).toBe(false);
		if (job === first) expect(existsSync(second.remoteDir)).toBe(true);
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

test("missing exit, wrong identity and corrupt transfers retain the job until a verified pull", async () => {
	const f = fixture();
	const job = await f.start();
	const collect = (id: string, exec = f.exec) => collectJob(f.dataDir, f.runner, f.repo, id, exec);
	await expect(collect("../other")).rejects.toThrow("job");
	await expect(collect(job.jobId)).rejects.toThrow("ended");
	await expect(collectJob(f.dataDir, { name: "other" }, f.repo, job.jobId, f.exec)).rejects.toThrow("match");
	const disconnected = await f.exec(["env", "FAKE_EXIT=255", "bash", "-c", job.command]);
	expect(disconnected.code).toBe(255);
	expect(existsSync(job.remoteDir)).toBe(true);
	const replay = await f.exec(["bash", "-c", job.command]);
	expect(replay.code).toBe(255);
	expect(existsSync(job.remoteDir)).toBe(true);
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
			const path = argv.at(-1)?.match(/> '([^']+\/changes.patch)'/)?.[1];
			if (path) writeFileSync(path, "truncated");
		}
		return result;
	};
	await expect(collect(job.jobId, corrupt)).rejects.toThrow("checksum");
	expect(existsSync(job.remoteDir)).toBe(true);
	const result = await collect(job.jobId);
	expect(result.exitCode).toBe(255);
	expect(existsSync(job.remoteDir)).toBe(false);
	expect(canPullRunner(f.dataDir, runnerId, f.repo)).toBe(false);
	let retryCommand = "";
	await applyRunnerRequest(retry, { ...deps, run: async args => {
		if (args[1] === "create") return JSON.stringify({ result: { root_pane: { pane_id: "retry", workspace_id: "retry" } } });
		retryCommand = args[3]!;
		return "{}";
	} });
	const retried = readSpaces(spacesPath(f.dataDir)).at(-1)!;
	expect(retried.jobId).not.toBe(job.jobId);
	expect((await f.exec(["bash", "-c", retryCommand])).code).toBe(0);
	expect(existsSync(retried.remoteDir)).toBe(false);
});

test("a missing worker model blocks before starting OmO instead of choosing another available model", async () => {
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

test("resume stages only the named history and companion files, then disposes them", async () => {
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
	expect(existsSync(join(job.remoteDir, "../.."))).toBe(false);
	expect(existsSync(join(f.home, ".omo/agent/sessions/migrate"))).toBe(false);
	expect(readFileSync(file, "utf8")).toBe("migrated");
});
