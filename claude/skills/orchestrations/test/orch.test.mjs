import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerInstructions, runnerArgs } from "../scripts/runner-policy.mjs";

// slop-ok: the Herdr, hc and ssh stand-ins are shell scripts, which Windows cannot start
const posixTest = process.platform === "win32" ? test.skip : test;

const script = fileURLToPath(new URL("../scripts/orch.mjs", import.meta.url));
const fixedModel = "haiku";

function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), "orchestrations-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// HOME points nowhere, so no test reads the real runner configuration.
const NO_HOME = join(tmpdir(), "orchestrations-test-no-home");

function orch(args, env = {}) {
  const r = spawnSync(process.execPath, [script, ...args], { env: { PATH: process.env.PATH, HOME: NO_HOME, TMPDIR: env.HC_TERMINAL_ID ? dirname(env.PATH.split(":")[0]) : undefined, USERPROFILE: env.HOME ?? NO_HOME, ...env }, encoding: "utf8", timeout: 10000 });
  assert.equal(r.error, undefined);
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

function launched({ argv }) {
  if (process.platform !== "win32") {
    assert.deepEqual(argv.slice(0, 3), ["/bin/sh", "-c", 'cd "$0" && exec "$@"']);
    return { cwd: argv[3], child: argv.slice(4) };
  }
  const script = Buffer.from(argv.at(-1), "base64").toString("utf16le");
  assert.match(script, /^Set-Location -LiteralPath '(?:[^']|'')*' -ErrorAction Stop; & (?:'(?:[^']|'')*' ?)+; exit \$LASTEXITCODE$/);
  const [cwd, ...child] = [...script.matchAll(/'((?:[^']|'')*)'/g)].map(([, part]) => part.replaceAll("''", "'"));
  return { cwd, child };
}

function job(run, id, report) {
  mkdirSync(join(run, id), { recursive: true });
  writeFileSync(join(run, id, "brief.md"), `# ${id}\n`);
  if (report !== undefined) writeFileSync(join(run, id, "report.md"), report);
}

test("gate allows Astra, Fable and Mythos ids from any provider", () => {
  for (const model of ["claude-fable-5-1", "anthropic/claude-fable-5", "api-cms012/claude-mythos-5-2", "chatgpt-subscription/gpt-6-astra", "gpt-6-astra-fast", "claude-fable-5-1-thinking-max"]) {
    const r = orch(["gate", "--model", model]);
    assert.equal(r.code, 0, `${model}: ${r.err}`);
    assert.equal(r.out, `ALLOW ${model.split("/").pop()}`);
  }
});

test("gate reads the model id between the provider and a thinking suffix", () => {
  assert.equal(orch(["gate", "--model", "cpa/gpt-6.3-astra:high"]).out, "ALLOW gpt-6.3-astra");
  assert.equal(orch(["gate", "--model", "cpa/gemini-4-neon:medium"]).code, 2);
});

test("Claude directory, environment and CLI select the SSH config in order", (t) => {
  const root = scratch(t);
  const run = join(root, "demo");
  job(run, "a");
  const launch = (name, env, ...extra) => orch(["launch", "--run", run, "--job", "a", "--where", "runner", "--to", name, "--dry-run", ...extra], { HOME: root, ...env });
  const env = {};
  for (const [name, path] of [["default", ".claude/mods/runners.json"], ["custom", "new home/mods/runners.json"], ["env", "env.json"], ["cli", "cli.json"]]) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ runners: [{ name }] }));
    if (name === "custom") env.CLAUDE_CONFIG_DIR = dirname(dirname(file));
    if (name === "env") env.MODS_RUNNER_CONFIG = file;
    const r = launch(name, env, ...(name === "cli" ? ["--runners", file] : []));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(r.out), { target: name, argv: ["claude", ...runnerArgs] });
  }
});

test("runner retries ignore released launch metadata and reject model and category overrides", (t) => {
  const run = join(scratch(t), "demo");
  job(run, "a");
  writeFileSync(join(run, "a", "launch.json"), JSON.stringify({ released: "yesterday", model: "other/model", category: "quick" }));
  const runners = join(run, "runners.json");
  writeFileSync(runners, JSON.stringify({ runners: [{ name: "r1" }] }));
  const launch = (...flags) => orch(["launch", "--run", run, "--job", "a", "--where", "runner", "--to", "r1", "--runners", runners, "--dry-run", ...flags]);
  for (const flags of [[], ["--category", "runner"]]) {
    const r = launch(...flags);
    assert.equal(r.code, 0, r.err);
    const { argv } = JSON.parse(r.out);
    assert.equal(argv[argv.indexOf("--model") + 1], fixedModel);
  }
  for (const flags of [["--model", "other/model"], ["--model", fixedModel], ["--category", "quick"]]) {
    const r = launch(...flags);
    assert.equal(r.code, 2);
    assert.match(r.err, /--category runner/);
  }
});

test("gate reads ANTHROPIC_MODEL when no --model is given", () => {
  assert.equal(orch(["gate"], { ANTHROPIC_MODEL: "claude-mythos-5-2" }).code, 0);
  const r = orch(["gate"], { ANTHROPIC_MODEL: "claude-opus-5-5" });
  assert.equal(r.code, 2);
  assert.match(r.err, /^DENY claude-opus-5-5: /);
});

test("gate refuses other models, look-alikes, a big name only in the provider, and a missing model", () => {
  for (const model of ["claude-opus-5-5", "claude-sonnet-5", "haiku", "fabled-7b", "astra-proxy/claude-haiku-4", "mythosx"]) {
    const r = orch(["gate", "--model", model]);
    assert.equal(r.code, 2, model);
    assert.match(r.err, /^DENY /, model);
  }
  const none = orch(["gate"]);
  assert.equal(none.code, 2);
  assert.match(none.err, /^DENY unknown model/);
});

test("launch --dry-run builds a tab with the brief attached and no shell-interpolated task text", (t) => {
  const run = scratch(t);
  job(run, "fix-parser");
  const r = orch(["launch", "--run", run, "--job", "fix-parser", "--where", "tab", "--model", "claude-sonnet-5", "--cwd", "/work/$(rm -rf ~)", "--space", "sp1", "--dry-run"]);
  assert.equal(r.code, 0, r.err);
  const call = JSON.parse(r.out);
  assert.deepEqual(call.argv.slice(0, 3), ["herdr-app", "do", "tab.new"]);
  const spec = JSON.parse(call.argv[3]);
  assert.equal(spec.name, "orch-fix-parser");
  assert.equal(spec.space, "sp1");
  assert.equal(spec.focus, false);
  assert.equal(launched(spec).cwd, "<new worktree>");
  const { child } = launched(spec);
  assert.equal(child[0], process.execPath);
  assert.match(child[1], /worker\.mjs$/);
  assert.deepEqual(child.slice(2), [join(run, "fix-parser"), "claude-sonnet-5"]);
  assert.ok(!r.out.includes("rm -rf"));
});

test("launch --dry-run splits right of the caller's own pane and hands focus back", (t) => {
  const run = scratch(t);
  job(run, "docs");
  const r = orch(["launch", "--run", run, "--job", "docs", "--where", "pane", "--model", "haiku", "--pane", "p123", "--dry-run"]);
  assert.equal(r.code, 0, r.err);
  const call = JSON.parse(r.out);
  const spec = JSON.parse(call.argv[3]);
  assert.equal(call.argv[2], "pane.split");
  assert.equal(spec.direction, "right");
  assert.equal(spec.pane, "p123");
  assert.deepEqual(call.restoreFocus, ["herdr-app", "do", "pane.focus", JSON.stringify({ pane: "<focused pane>" })]);
});

test("launch refuses a big model for a child, a bad job id, a missing brief and an unknown place", (t) => {
  const run = scratch(t);
  job(run, "ok");
  const base = ["launch", "--run", run, "--dry-run", "--pane", "p1"];
  const cases = [
    [[...base, "--job", "ok", "--where", "tab", "--model", "claude-fable-5-1"], /children run on a smaller model/],
    [[...base, "--job", "../x", "--where", "tab", "--model", "haiku"], /job id/],
    [[...base, "--job", "missing", "--where", "tab", "--model", "haiku"], /no brief/],
    [[...base, "--job", "ok", "--where", "window", "--model", "haiku"], /--where must be local, pane, tab or runner/],
    [[...base, "--job", "ok", "--where", "tab", "--category", "unknown"], /use --model/],
  ];
  for (const [args, message] of cases) {
    const r = orch(args);
    assert.equal(r.code, 2, args.join(" "));
    assert.match(r.err, message);
  }
});

test("launch without Herdr says to use child tasks instead", (t) => {
  const run = scratch(t);
  job(run, "a");
  const bin = join(run, "bin");
  mkdirSync(bin);
  const r = orch(["launch", "--run", run, "--job", "a", "--where", "tab", "--model", "haiku"], { PATH: bin });
  assert.equal(r.code, 3);
  assert.match(r.err, /Herdr is not available/);
});

posixTest("launch runs herdr-app and records where the child went", (t) => {
  const run = scratch(t);
  job(run, "a");
  const bin = join(run, "bin");
  mkdirSync(bin);
  const log = join(run, "calls.log");
  writeFileSync(join(bin, "herdr-app"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nif [ "$1" = ls ]; then echo '{"spaces":[{"tabs":[{"terminals":[{"terminal":"t9","pane":"p9"}]}]}]}'; elif [ "$1" = status ]; then echo '{"focused_pane":"pElsewhere"}'; else echo '{"ok":true}'; fi\n`);
  chmodSync(join(bin, "herdr-app"), 0o755);
  const r = orch(["launch", "--run", run, "--job", "a", "--where", "pane", "--model", "haiku", "--cwd", runnerWorld(t).repo], { PATH: `${bin}:/usr/bin:/bin`, HC_TERMINAL_ID: "t9" });
  assert.equal(r.code, 0, r.err);
  const calls = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(calls[0], "ls");
  assert.equal(calls[1], "status");
  assert.match(calls[2], /^do pane\.split .*"pane":"p9"/);
  assert.equal(calls[3], 'do pane.focus {"pane":"pElsewhere"}', "focus goes back to the pane the person was viewing");
  const launch = JSON.parse(readFileSync(join(run, "a", "launch.json"), "utf8"));
  assert.equal(launch.where, "pane");
  assert.equal(launch.space, undefined);
  assert.equal(launch.model, "haiku");
});

posixTest("a tab opens in the orchestrator's own space, not the one the window shows", (t) => {
  const run = scratch(t);
  job(run, "a");
  const bin = join(run, "bin");
  mkdirSync(bin);
  const log = join(run, "calls.log");
  const ls = { spaces: [{ id: "spShown", tabs: [{ terminals: [{ terminal: "t1", pane: "p1" }] }] }, { id: "spMine", tabs: [{ terminals: [{ terminal: "t9", pane: "p9" }] }] }] };
  writeFileSync(join(bin, "herdr-app"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nif [ "$1" = ls ]; then echo '${JSON.stringify(ls)}'; else echo '{"tab":"tb1"}'; fi\n`);
  chmodSync(join(bin, "herdr-app"), 0o755);
  const r = orch(["launch", "--run", run, "--job", "a", "--where", "tab", "--model", "haiku", "--cwd", runnerWorld(t).repo], { PATH: `${bin}:/usr/bin:/bin`, HC_TERMINAL_ID: "t9" });
  assert.equal(r.code, 0, r.err);
  const calls = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(calls.length, 2);
  assert.equal(JSON.parse(calls[1].replace(/^do tab\.new /, "")).space, "spMine");
});

test("status reads each report's first line and flags malformed ones", (t) => {
  const run = scratch(t);
  job(run, "a", "STATUS: done\nfixed parser\n");
  job(run, "b", "STATUS: blocked\nneeds a token\n");
  job(run, "c", "all good!\n");
  job(run, "d");
  const r = orch(["status", "--run", run]);
  assert.equal(r.code, 1);
  const lines = r.out.split("\n");
  assert.deepEqual(lines.slice(0, 4), ["a\tdone", "b\tblocked", "c\tmalformed: first line must be STATUS: done|blocked|failed", "d\tpending"]);
  assert.equal(lines.at(-1), "PENDING 1/4");
});

test("status exits 0 once every job reported, and --wait returns at once then", (t) => {
  const run = scratch(t);
  job(run, "a", "STATUS: done\n");
  job(run, "b", "STATUS: failed\nsuite red\n");
  assert.equal(orch(["status", "--run", run]).out.split("\n").at(-1), "ALL_REPORTED 2/2");
  const w = orch(["status", "--run", run, "--wait"]);
  assert.equal(w.code, 0);
  assert.deepEqual(w.out.split("\n"), ["REPORTED a done", "REPORTED b failed", "ALL_REPORTED 2/2"]);
});

test("status --wait times out naming the jobs still pending", (t) => {
  const run = scratch(t);
  job(run, "a", "STATUS: done\n");
  job(run, "slow");
  const w = orch(["status", "--run", run, "--wait", "--timeout", "0"]);
  assert.equal(w.code, 124);
  assert.equal(w.out.split("\n").at(-1), "TIMEOUT pending: slow");
});

test("status --wait does not take a report caught mid-write as final; a stable malformed one is reported", (t) => {
  const run = scratch(t);
  job(run, "a", "STAT");
  const once = orch(["status", "--run", run, "--wait", "--timeout", "0"]);
  assert.equal(once.code, 124);
  assert.equal(once.out, "TIMEOUT pending: a");
  const twice = orch(["status", "--run", run, "--wait", "--timeout", "5"]);
  assert.equal(twice.code, 0);
  assert.deepEqual(twice.out.split("\n"), ["REPORTED a malformed: first line must be STATUS: done|blocked|failed", "ALL_REPORTED 1/1"]);
});

posixTest("launch records its space's name and status puts it back after Herdr renames the space", (t) => {
  const run = scratch(t);
  job(run, "a");
  const bin = join(run, "bin");
  mkdirSync(bin);
  const log = join(run, "calls.log");
  const name = join(run, "space-name");
  writeFileSync(name, "claude-mods");
  writeFileSync(join(bin, "herdr-app"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nif [ "$1" = ls ]; then printf '{"spaces":[{"id":"sp1","name":"%s","tabs":[{"terminals":[{"terminal":"t9","pane":"p9"}]}]}]}' "$(cat "${name}")"; else echo '{"tab":"tb1"}'; fi\n`);
  chmodSync(join(bin, "herdr-app"), 0o755);
  const env = { PATH: `${bin}:/usr/bin:/bin`, HC_TERMINAL_ID: "t9" };
  assert.equal(orch(["launch", "--run", run, "--job", "a", "--where", "tab", "--model", "haiku", "--cwd", runnerWorld(t).repo], env).code, 0);
  const launch = JSON.parse(readFileSync(join(run, "a", "launch.json"), "utf8"));
  assert.deepEqual([launch.space, launch.spaceName], ["sp1", "claude-mods"]);
  writeFileSync(name, "orch-live-x8mc");
  writeFileSync(log, "");
  assert.equal(orch(["status", "--run", run], env).code, 1);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["ls", 'do space.rename {"id":"sp1","name":"claude-mods"}']);
  writeFileSync(name, "claude-mods");
  writeFileSync(log, "");
  orch(["status", "--run", run], env);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["ls"], "no rename when the name is right");
});

test("place keeps work here while this computer has room, else picks the runner with the most room", (t) => {
  const run = scratch(t);
  const at = (local, runners, ...extra) => {
    writeFileSync(join(run, "m.json"), JSON.stringify({ local, runners }));
    writeFileSync(join(run, "r.json"), JSON.stringify({ runners: runners.map(({ name }) => ({ name })), heavy: { maxParallelLocal: 3 } }));
    const r = orch(["place", "--metrics", join(run, "m.json"), "--runners", join(run, "r.json"), ...extra]);
    assert.equal(r.code, 0, r.err);
    return r.out.split("\n");
  };
  const runners = [
    { name: "r1", up: true, cores: 8, busy: 6.2, availMb: 9000, live: 0 },
    { name: "r2", up: true, cores: 8, busy: 6, availMb: 4000, live: 0 },
    { name: "r3", up: true, cores: 4, busy: 1, availMb: 1500, live: 0 },
    { name: "r4", up: false, error: "timed out" },
    { name: "r5", up: true, cores: 4, busy: 3.5, availMb: 8000, live: 0 },
  ];
  assert.equal(at({ cores: 10, load: 3, freePct: 50, working: 1 }, runners).at(-1), "PLACE host");
  const busy = at({ cores: 10, load: 37.6, freePct: 49, working: 3 }, runners);
  assert.equal(at({ cores: 2, load: 5, working: 0 }, [{ ...runners[0], live: 1 }]).at(-1), "PLACE host (no runner has room)");
  assert.match(busy[0], /busy \(load 37\.6 on 10 cores, 3 Claude sessions working \(limit 3\)\)/);
  assert.equal(busy.at(-1), "PLACE runner r2", "least busy eligible worker");
  assert.match(busy.find((l) => l.startsWith("runner r3")), /skipped \(under 2048 MiB free\)/);
  assert.match(busy.find((l) => l.startsWith("runner r5")), /skipped \(CPU over 80% busy\)/);
  assert.equal(at({ cores: 10, load: 1, freePct: 10, working: 0 }, runners, "--exclude", "r2").at(-1), "PLACE runner r1");
  assert.equal(at({ cores: 10, load: 30, freePct: 50, working: 0 }, [runners[3]]).at(-1), "PLACE host (no runner has room)");
  assert.equal(at({ cores: 10, load: 30, freePct: 50, working: 0 }, []).at(-1), "PLACE host (no runners configured)");
});

posixTest("computeVia runners get no AI job: not probed, placed from metrics, or launched by pin", (t) => {
  const run = join(scratch(t), "demo");
  job(run, "a");
  const pool = join(run, "r.json");
  writeFileSync(pool, JSON.stringify({ runners: [{ name: "desk", host: "desk", computeVia: "jump" }, { name: "r1" }] }));
  const bin = join(run, "bin");
  mkdirSync(bin);
  const log = join(run, "ssh.log");
  writeFileSync(join(bin, "ssh"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nexit 255\n`);
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho '[]'\n");
  chmodSync(join(bin, "ssh"), 0o755);
  chmodSync(join(bin, "claude"), 0o755);

  const probed = orch(["place", "--json", "--runners", pool], { PATH: `${bin}:/usr/bin:/bin:/usr/sbin` });
  assert.equal(probed.code, 0, probed.err);
  assert.deepEqual(JSON.parse(probed.out).runners.map((r) => r.name), ["r1"]);
  const probes = readFileSync(log, "utf8");
  assert.match(probes, / r1 /);
  assert.doesNotMatch(probes, / desk /);

  const metrics = join(run, "m.json");
  const idle = { up: true, cores: 32, busy: 0, availMb: 64000, live: 0 };
  writeFileSync(metrics, JSON.stringify({ local: { cores: 10, load: 30, working: 0 }, runners: [{ name: "desk", ...idle }] }));
  const placed = orch(["place", "--json", "--metrics", metrics, "--runners", pool]);
  assert.equal(placed.code, 0, placed.err);
  assert.deepEqual(JSON.parse(placed.out).choice, { where: "host", note: "no runners configured" });

  for (const extra of [[], ["--dry-run"]]) {
    const pinned = orch(["launch", "--run", run, "--job", "a", "--where", "runner", "--to", "desk", "--runners", pool, ...extra], { PATH: bin });
    assert.equal(pinned.code, 2);
    assert.match(pinned.err, /compute-only/);
  }
  assert.equal(existsSync(join(run, "a", "launch.json")), false);
});

// Without the hook's GIT_DIR/GIT_WORK_TREE, which would point every call at the repository being pushed.
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k)));
const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", env: { ...cleanEnv, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

// Fake SSH and Claude, real Git snapshots and patch application.
function runnerWorld(t, { bare = false } = {}) {
  const root = scratch(t);
  const repo = join(root, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src", "a.txt"), "one\n");
  writeFileSync(join(repo, ".gitignore"), "secret.env\n");
  if (bare) {
    git(root, "init", "-q", "--bare", join(repo, ".git"));
    git(repo, "--git-dir=.git", "--work-tree=.", "add", "-A");
    git(repo, "--git-dir=.git", "--work-tree=.", "commit", "-qm", "base");
  } else {
    git(repo, "init", "-q");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "base");
  }
  writeFileSync(join(repo, "src", "a.txt"), "one, edited locally\n");
  writeFileSync(join(repo, "src", "new.txt"), "untracked\n");
  writeFileSync(join(repo, "secret.env"), "TOKEN=x\n");
  const run = join(repo, ".claude", "mods", "orchestrations", "demo");
  job(run, "edit");
  const remoteHome = join(root, "remote-home");
  mkdirSync(remoteHome);
  const bin = join(root, "bin");
  mkdirSync(bin);
  const log = join(root, "calls.log");
  const stub = (name, body) => writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  stub("hostname", "echo fixture");
  stub("id", 'if [ "$1" = -u ]; then echo 501; else exec /usr/bin/id "$@"; fi');
  stub("ssh", `for last; do :; done
printf '%s\\n' "$*" >> "${log}"
case "$last" in nproc*) printf '8\\n1\\n9000\\n0\\n'; exit;; esac
export HOME="${remoteHome}" ANTHROPIC_API_KEY=fake
exec sh -c "$last"`);
  stub("claude", `printf '%s\\000' "$HOME" "$(umask)" "$CLAUDE_CONFIG_DIR" "$@" >"${root}/args"
cat >"${root}/prompt"
printf '%s\\n' '{"is_error":false,"result":"STATUS: done\\nedited a"}'`);
  writeFileSync(join(root, "runners.json"), JSON.stringify({ runners: [{ name: "r1", host: "r1-alias", user: "bop" }] }));
  const env = { PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  const call = (...args) => orch([...args, "--runners", join(root, "runners.json")], env);
  return { root, repo, run, remote: join(remoteHome, "orch", "demo", "edit"), log, call };
}

posixTest("orch.mjs ignores a GIT_DIR and GIT_WORK_TREE inherited from a git hook", (t) => {
  const w = runnerWorld(t);
  const hook = { GIT_DIR: join(w.root, "elsewhere", ".git"), GIT_WORK_TREE: "." };
  const r = orch(["launch", "--run", w.run, "--job", "edit", "--where", "runner", "--to", "r1", "--cwd", w.repo, "--runners", join(w.root, "runners.json")], { PATH: `${join(w.root, "bin")}:${process.env.PATH}`, ...hook });
  assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(join(w.remote, "work", "src", "new.txt"), "utf8"), "untracked\n");
});

for (const bare of [false, true]) {
  posixTest(`a runner job ships the working tree, runs over SSH, collects its report and comes back as a patch${bare ? " (bare repository with a work tree)" : ""}`, (t) => {
    const w = runnerWorld(t, { bare });
    const launched = w.call("launch", "--run", w.run, "--job", "edit", "--where", "runner", "--to", "r1", "--category", "runner", "--cwd", w.repo);
    assert.equal(launched.code, 0, launched.err || launched.out);
    assert.match(launched.out, /^LAUNCHED edit on r1 as orch-edit on haiku/);
    const record = JSON.parse(readFileSync(join(w.run, "edit", "launch.json"), "utf8"));
    assert.deepEqual([record.category, record.model], ["runner", fixedModel]);
    const work = join(w.remote, "work");
    assert.equal(readFileSync(join(work, "src", "a.txt"), "utf8"), "one, edited locally\n", "uncommitted edits travel");
    assert.equal(readFileSync(join(work, "src", "new.txt"), "utf8"), "untracked\n", "untracked files travel");
    assert.equal(existsSync(join(work, "secret.env")), false, "ignored files stay");
    assert.equal(existsSync(join(work, ".claude")), false, "the orchestrator's state stays");
    assert.equal(readFileSync(join(w.remote, "brief.md"), "utf8"), "# edit\n");
    for (const d of [join(w.remote, "..", ".."), join(w.remote, ".."), w.remote]) assert.equal(statSync(d).mode & 0o777, 0o700, `${d} is private`);
    const calls = readFileSync(w.log, "utf8").split("\n");
    assert.ok(calls.some(c => c.includes("StrictHostKeyChecking=yes") && c.includes("bop@r1-alias")));
    const args = readFileSync(join(w.root, "args"), "utf8").split("\0");
    const home = join(w.remote, "sandbox-home");
    assert.deepEqual(args.slice(0, 3), [home, "0077", join(home, ".claude")]);
    assert.deepEqual(args.slice(3, -1), ["-p", "--output-format", "json", "--model", fixedModel, "--permission-mode", "acceptEdits", "--permission-prompts", "none", "--tools", "Read,Grep,Glob,Edit,Write,Bash", "--append-system-prompt", runnerInstructions, "--bare", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands"]);
    assert.equal(existsSync(join(home, ".ssh")), false);
    assert.equal(readFileSync(join(w.root, "prompt"), "utf8"), "# edit\n");
    assert.equal(git(w.repo, ...(bare ? ["--git-dir=.git", "--work-tree=."] : []), "for-each-ref", "refs/orch"), "", "no ref left behind");

    writeFileSync(join(work, "src", "a.txt"), "one, edited by the child\n");
    writeFileSync(join(work, "src", "added.txt"), "from the child\n");

    const status = w.call("status", "--run", w.run);
    assert.equal(status.code, 0, status.err);
    assert.deepEqual(status.out.split("\n"), ["edit\tdone", "ALL_REPORTED 1/1"]);
    assert.equal(readFileSync(join(w.run, "edit", "report.md"), "utf8"), "STATUS: done\nedited a\n");

    const checked = w.call("collect", "--run", w.run, "--job", "edit");
    assert.equal(checked.code, 0, checked.err);
    assert.match(checked.out, /applies cleanly: src\/a\.txt, src\/added\.txt$/);
    assert.equal(readFileSync(join(w.repo, "src", "a.txt"), "utf8"), "one, edited locally\n", "collect alone changes nothing here");
    const applied = w.call("collect", "--run", w.run, "--job", "edit", "--apply", "--release");
    assert.equal(applied.code, 0, applied.err);
    assert.deepEqual(applied.out.split("\n"), ["APPLIED edit: src/a.txt, src/added.txt", "RELEASED edit: deleted its sandbox on r1"]);
    assert.equal(readFileSync(join(w.repo, "src", "a.txt"), "utf8"), "one, edited by the child\n");
    assert.equal(readFileSync(join(w.repo, "src", "added.txt"), "utf8"), "from the child\n");
    assert.equal(existsSync(w.remote), false, "the sandbox is gone");
    assert.equal(existsSync(join(w.remote, "..", "..")), false, "and its now-empty parent folders");
    const log = readFileSync(w.log, "utf8").split("\n");
    assert.ok(log.findIndex(c => c.includes("/exit")) < log.findIndex(c => c.includes("rm -rf --")));
    const again = w.call("launch", "--run", w.run, "--job", "edit", "--where", "runner", "--to", "r1", "--cwd", w.repo);
    assert.equal(again.code, 0, "a released job id may run again");
  });
}

posixTest("no config stays local, print children get distinct dirty snapshots and failed JSON is never success", (t) => {
  const w = runnerWorld(t);
  const bin = join(w.root, "bin");
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: w.root };
  writeFileSync(join(bin, "claude"), `#!/bin/sh
if [ "$1" = agents ]; then echo '[]'; exit; fi
[ "$1 $2 $3 $4 $5" = '-p --output-format json --model haiku' ] || exit 22
cat >input.txt
echo '{"is_error":false,"result":"STATUS: done"}'`);
  assert.match(orch(["place"], env).out, /PLACE host \(no runners configured\)/);
  const launch = id => {
    job(w.run, id);
    const r = orch(["launch", "--run", w.run, "--job", id, "--cwd", w.repo], env);
    const { worktree } = JSON.parse(readFileSync(join(w.run, id, "launch.json")));
    t.after(() => rmSync(dirname(worktree), { recursive: true, force: true }));
    return { worktree, ...r };
  };
  const a = launch("a");
  assert.equal(a.code, 0, a.err);
  assert.equal(readFileSync(join(a.worktree, "input.txt"), "utf8"), "# a\n");
  assert.equal(readFileSync(join(a.worktree, "src/new.txt"), "utf8"), "untracked\n");
  assert.ok(git(w.repo, "worktree", "list").includes(a.worktree.replace(/^\/var/, "/private/var")));
  assert.equal(existsSync(join(w.repo, "input.txt")), false);
  writeFileSync(join(bin, "claude"), `#!/bin/sh\necho '{"is_error":true,"result":"STATUS: done"}'`);
  const b = launch("b");
  assert.notEqual(a.worktree, b.worktree);
  assert.equal(b.code, 1);
  assert.match(readFileSync(join(w.run, "b/report.md"), "utf8"), /^STATUS: failed/);
  assert.equal(w.call("collect", "--run", w.run, "--job", "a").code, 0);
  assert.equal(w.call("collect", "--run", w.run, "--job", "a", "--apply").code, 0);
  assert.equal(readFileSync(join(w.repo, "input.txt"), "utf8"), "# a\n");
});

posixTest("a pinned loopback alias, an occupied slot and missing exit receipt are refused", (t) => {
  const w = runnerWorld(t);
  const config = join(w.root, "runners.json");
  const launch = id => w.call("launch", "--run", w.run, "--job", id, "--where", "runner", "--to", "r1", "--cwd", w.repo);
  const original = readFileSync(config);
  writeFileSync(config, JSON.stringify({ runners: [{ name: "r1", host: "127.0.0.1" }] }));
  assert.match(launch("edit").err, /self/);
  assert.equal(existsSync(w.log), false);
  writeFileSync(config, original);
  assert.equal(launch("edit").code, 0);
  job(w.run, "other");
  assert.notEqual(launch("other").code, 0);
  rmSync(join(w.remote, "exit"));
  assert.notEqual(w.call("collect", "--run", w.run, "--job", "edit", "--release").code, 0);
  assert.ok(existsSync(w.remote));
});

posixTest("a patch that no longer applies is refused, and a runner job needs a known runner", (t) => {
  const w = runnerWorld(t);
  const launch = (...flags) => w.call("launch", "--run", w.run, "--job", "edit", "--where", "runner", "--cwd", w.repo, ...flags);
  assert.match(launch().err, /--to <runner> is required/);
  assert.match(launch("--to", "nope").err, /no runner nope .*known: r1/);
  assert.equal(launch("--to", "r1").code, 0);
  const twice = launch("--to", "r1");
  assert.equal(twice.code, 2);
  assert.match(twice.err, /already running on a runner/);
  writeFileSync(join(w.remote, "work", "src", "a.txt"), "child\n");
  assert.equal(w.call("collect", "--run", w.run, "--job", "edit").code, 0);
  writeFileSync(join(w.repo, "src", "a.txt"), "changed here meanwhile\n");
  const r = w.call("collect", "--run", w.run, "--job", "edit", "--apply");
  assert.equal(r.code, 5);
  assert.match(r.err, /does not apply/);
  assert.equal(readFileSync(join(w.repo, "src", "a.txt"), "utf8"), "changed here meanwhile\n");
});

test("status on a run with no jobs is an error, not success", (t) => {
  const r = orch(["status", "--run", scratch(t)]);
  assert.equal(r.code, 2);
  assert.match(r.err, /no jobs/);
});
