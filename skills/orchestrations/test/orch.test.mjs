import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerCheck, runnerInstructions, runnerScope } from "../scripts/runner-policy.mjs";

// slop-ok: the Herdr, hc and ssh stand-ins are shell scripts, which Windows cannot start
const posixTest = process.platform === "win32" ? test.skip : test;

const script = fileURLToPath(new URL("../scripts/orch.mjs", import.meta.url));
const fixedModel = "cpa/gpt-6-luna-fast:medium";

function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), "orchestrations-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// HOME points nowhere, so no test reads the real ~/.omo/omo.jsonc.
const NO_HOME = join(tmpdir(), "orchestrations-test-no-home");

function orch(args, env = {}) {
  const r = spawnSync(process.execPath, [script, ...args], { env: { PATH: process.env.PATH, HOME: NO_HOME, USERPROFILE: env.HOME ?? NO_HOME, ...env }, encoding: "utf8", timeout: 10000 });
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

// Shaped like the user's omo.jsonc: aliases, Astra first in quick, a category of big models only, JSONC syntax.
const CONFIG = `{
  // categories route to these chains
  "categories": {
    "quick": { "models": [{ "model": "cpa/gpt-6.3-astra", "reasoning": "low" }, { "model": "cpa/gemini-4-neon", "reasoning": "low" }] },
    "unspecified-low": { "models": ["neon-medium", "astra-medium", "sonnet-medium",] },
    "ultrabrain": { "models": ["astra-xhigh", "fable-5-2-max"] }, /* only big */
    "artistry": { "models": ["sonnet-medium"] },
  },
  "models": {
    "neon-medium": { "model": "cpa/gemini-4-neon", "reasoning": "medium" },
    "astra-medium": { "model": "cpa/gpt-6.3-astra", "reasoning": "medium" },
    "astra-xhigh": { "model": "cpa/gpt-6.3-astra", "reasoning": "xhigh" },
    "sonnet-medium": { "model": "cpa/claude-sonnet-5-5", "reasoning": "medium" },
    "fable-5-2-max": { "model": "cpa/claude-fable-5-2", "reasoning": "max" },
    "note": "a // inside a string, stays",
  },
}`;

function configured(t, config = CONFIG) {
  const run = scratch(t);
  job(run, "a");
  writeFileSync(join(run, "omo.jsonc"), config);
  const pick = (...extra) => {
    const r = orch(["launch", "--run", run, "--job", "a", "--where", "tab", "--space", "sp1", "--config", join(run, "omo.jsonc"), "--dry-run", ...extra], { PI_PROVIDER: "cpa" });
    return r.code === 0 ? launched(JSON.parse(JSON.parse(r.out).argv[3])).child[2] : r;
  };
  return { run, pick };
}

test("a child's model comes from a category, skipping big models in its chain", (t) => {
  const { pick } = configured(t);
  assert.equal(pick(), "cpa/gemini-4-neon:medium", "default category unspecified-low");
  assert.equal(pick("--category", "quick"), "cpa/gemini-4-neon:low", "Astra first in quick is skipped");
  assert.equal(pick("--category", "visual-engineering"), "cpa/claude-sonnet-5-5:medium");
  assert.equal(pick("--category", "artistry"), "cpa/claude-sonnet-5-5:medium");
});

test("explicit categories win on either side of legacy entries without rewriting the file", (t) => {
  const small = { models: ["provider/small"] };
  const big = { models: ["provider/claude-fable-5"] };
  const config = JSON.stringify({ categories: {
    writing: big, "unspecified-low": small, quick: small, git: big,
    "deep-low": small, ultrabrain: small, deep: big, "deep-high": small,
  } });
  const { run, pick } = configured(t, config);
  const path = join(run, "omo.jsonc");
  assert.equal(pick("--category", "writing"), "provider/small");
  assert.equal(pick("--category", "git"), "provider/small");
  for (const category of ["deep-low", "ultrabrain", "deep-high", "deep"]) {
    const denied = pick("--category", category);
    assert.equal(denied.code, 2, category);
    assert.match(denied.err, /category deep lists only big models/);
  }
  const listed = orch(["categories", "--config", path]);
  assert.equal(listed.code, 0, listed.err);
  assert.deepEqual(listed.out.split("\n"), [
    "unspecified-low\ttask=provider/small\tchild=provider/small",
    "quick\ttask=provider/small\tchild=provider/small",
    "deep\ttask=provider/claude-fable-5 (big)\tchild=none",
    `runner\twhere=runner\tmodel=${fixedModel}`,
  ]);
  assert.equal(readFileSync(path, "utf8"), config);
});

test("OMO_HOME and overrides select the runner pool but only change local child models", (t) => {
  const root = scratch(t);
  const run = join(root, "demo");
  job(run, "a");
  const home = join(root, "custom home");
  const mods = join(home, "agent", "omo-mods");
  mkdirSync(mods, { recursive: true });
  const models = (model) => JSON.stringify({ categories: { writing: { models: [model] } } });
  const pool = (name) => JSON.stringify({ runners: [{ name }] });
  writeFileSync(join(home, "omo.json"), models("provider/json"));
  writeFileSync(join(mods, "config-omo-runner.json"), pool("default"));
  const env = { HOME: root, OMO_HOME: home };
  const launch = (target, overrides = {}, flags = []) => {
    const r = orch(["launch", "--run", run, "--job", "a", "--where", "runner", "--to", target, "--dry-run", ...flags], { ...env, ...overrides });
    assert.equal(r.code, 0, r.err);
    const space = JSON.parse(JSON.parse(r.out).argv[3]);
    return [space.machine, space.argv[space.argv.indexOf("--model") + 1]];
  };
  const local = (...flags) => {
    const r = orch(["launch", "--run", run, "--job", "a", "--where", "tab", "--dry-run", ...flags], env);
    assert.equal(r.code, 0, r.err);
    return launched(JSON.parse(JSON.parse(r.out).argv[3])).child[2];
  };
  assert.equal(local(), "provider/json");
  assert.deepEqual(launch("default"), ["default", fixedModel]);
  writeFileSync(join(home, "omo.jsonc"), models("provider/jsonc"));
  const override = { OMO_RUNNER_CONFIG: join(root, "env.json") };
  writeFileSync(override.OMO_RUNNER_CONFIG, pool("env"));
  assert.equal(local(), "provider/jsonc");
  assert.deepEqual(launch("env", override), ["env", fixedModel]);
  const file = join(root, "models.json");
  const runners = join(root, "cli.json");
  writeFileSync(file, models("provider/cli"));
  writeFileSync(runners, pool("cli"));
  assert.equal(local("--config", file), "provider/cli");
  assert.deepEqual(launch("cli", override, ["--config", file, "--runners", runners]), ["cli", fixedModel]);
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
    const { argv } = JSON.parse(JSON.parse(r.out).argv[3]);
    assert.equal(argv[argv.indexOf("--model") + 1], fixedModel);
  }
  for (const flags of [["--model", "other/model"], ["--model", fixedModel], ["--category", "quick"]]) {
    const r = launch(...flags);
    assert.equal(r.code, 2);
    assert.match(r.err, /--category runner/);
  }
});

test("--model takes an alias from the config or a literal id, and still refuses a big model", (t) => {
  const { pick } = configured(t);
  assert.equal(pick("--model", "sonnet-medium"), "cpa/claude-sonnet-5-5:medium");
  assert.equal(pick("--model", "claude-haiku-5-5"), "cpa/claude-haiku-5-5");
  const big = pick("--model", "astra-medium");
  assert.equal(big.code, 2);
  assert.match(big.err, /gpt-6\.3-astra is a big model/);
});

test("a category of only big models, an unknown category, both flags, or no config is refused with the way out", (t) => {
  const { run, pick } = configured(t);
  const only = pick("--category", "ultrabrain");
  assert.equal(only.code, 2);
  assert.match(only.err, /lists only big models .*pick another category or pass --model/);
  const unknown = pick("--category", "nope");
  assert.equal(unknown.code, 2);
  assert.match(unknown.err, /no category nope; known: quick, unspecified-low, deep, visual-engineering/);
  assert.match(pick("--category", "quick", "--model", "x").err, /not both/);
  const none = orch(["launch", "--run", run, "--job", "a", "--where", "tab", "--space", "sp1", "--dry-run"]);
  assert.equal(none.code, 2);
  assert.match(none.err, /no OmO config .*pass --model/);
});

test("categories lists what a native task starts on and what a launched child gets", (t) => {
  const { run } = configured(t);
  const r = orch(["categories", "--config", join(run, "omo.jsonc")]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.out.split("\n"), [
    "quick\ttask=cpa/gpt-6.3-astra:low (big)\tchild=cpa/gemini-4-neon:low",
    "unspecified-low\ttask=cpa/gemini-4-neon:medium\tchild=cpa/gemini-4-neon:medium",
    "deep\ttask=cpa/gpt-6.3-astra:xhigh (big)\tchild=none",
    "visual-engineering\ttask=cpa/claude-sonnet-5-5:medium\tchild=cpa/claude-sonnet-5-5:medium",
    `runner\twhere=runner\tmodel=${fixedModel}`,
  ]);
});

test("runner discovery works without local routes and alongside native-block categories", (t) => {
  const file = join(scratch(t), "omo.jsonc");
  const list = () => orch(["categories", "--config", file]);
  const runner = `runner\twhere=runner\tmodel=${fixedModel}`;
  assert.equal(list().out, runner);
  writeFileSync(file, JSON.stringify({
    models: { worker: "other/ignored" },
    "[native]": { models: { worker: "provider/local" }, categories: { quick: { models: ["worker"] } } },
  }));
  assert.deepEqual(list().out.split("\n"), ["quick\ttask=provider/local\tchild=provider/local", runner]);
});

test("gate reads PI_MODEL when no --model is given", () => {
  assert.equal(orch(["gate"], { PI_MODEL: "claude-mythos-5-2" }).code, 0);
  const r = orch(["gate"], { PI_MODEL: "claude-opus-5-5" });
  assert.equal(r.code, 2);
  assert.match(r.err, /^DENY claude-opus-5-5: /);
});

test("gate refuses other models, look-alikes, a big name only in the provider, and a missing model", () => {
  for (const model of ["claude-opus-5-5", "claude-sonnet-5", "gpt-6", "fabled-7b", "astra-proxy/claude-haiku-4", "mythosx"]) {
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
  assert.equal(launched(spec).cwd, resolve("/work/$(rm -rf ~)"));
  const { child } = launched(spec);
  assert.deepEqual(child.slice(0, 3), ["omo", "--model", "claude-sonnet-5"]);
  assert.equal(child[3], `@${join(run, "fix-parser", "brief.md")}`);
  assert.match(child[4], /report\.md/);
  assert.equal(child.length, 5, "no --name: Herdr would show it as the space's name");
});

test("a bare child model runs on the orchestrator's provider; an explicit provider is kept", (t) => {
  const run = scratch(t);
  job(run, "a");
  const childModel = (model) => {
    const r = orch(["launch", "--run", run, "--job", "a", "--where", "tab", "--model", model, "--space", "sp1", "--dry-run"], { PI_PROVIDER: "cpa" });
    assert.equal(r.code, 0, r.err);
    return launched(JSON.parse(JSON.parse(r.out).argv[3])).child[2];
  };
  assert.equal(childModel("claude-haiku-5-5"), "cpa/claude-haiku-5-5");
  assert.equal(childModel("anthropic/claude-haiku-5-5"), "anthropic/claude-haiku-5-5");
});

test("launch --dry-run splits right of the caller's own pane and hands focus back", (t) => {
  const run = scratch(t);
  job(run, "docs");
  const r = orch(["launch", "--run", run, "--job", "docs", "--where", "pane", "--model", "gpt-6", "--pane", "p123", "--dry-run"]);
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
    [[...base, "--job", "../x", "--where", "tab", "--model", "gpt-6"], /job id/],
    [[...base, "--job", "missing", "--where", "tab", "--model", "gpt-6"], /no brief/],
    [[...base, "--job", "ok", "--where", "window", "--model", "gpt-6"], /--where must be pane, tab or runner/],
    [[...base, "--job", "ok", "--where", "tab"], /no OmO config/],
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
  const r = orch(["launch", "--run", run, "--job", "a", "--where", "tab", "--model", "gpt-6"], { PATH: bin });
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
  const r = orch(["launch", "--run", run, "--job", "a", "--where", "pane", "--model", "gpt-6"], { PATH: `${bin}:/usr/bin:/bin`, HC_TERMINAL_ID: "t9" });
  assert.equal(r.code, 0, r.err);
  const calls = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(calls[0], "ls");
  assert.equal(calls[1], "status");
  assert.match(calls[2], /^do pane\.split .*"pane":"p9"/);
  assert.equal(calls[3], 'do pane.focus {"pane":"pElsewhere"}', "focus goes back to the pane the person was viewing");
  const launch = JSON.parse(readFileSync(join(run, "a", "launch.json"), "utf8"));
  assert.equal(launch.where, "pane");
  assert.equal(launch.space, undefined);
  assert.equal(launch.model, "gpt-6");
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
  const r = orch(["launch", "--run", run, "--job", "a", "--where", "tab", "--model", "gpt-6"], { PATH: `${bin}:/usr/bin:/bin`, HC_TERMINAL_ID: "t9" });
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
  writeFileSync(name, "omo-mods");
  writeFileSync(join(bin, "herdr-app"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nif [ "$1" = ls ]; then printf '{"spaces":[{"id":"sp1","name":"%s","tabs":[{"terminals":[{"terminal":"t9","pane":"p9"}]}]}]}' "$(cat "${name}")"; else echo '{"tab":"tb1"}'; fi\n`);
  chmodSync(join(bin, "herdr-app"), 0o755);
  const env = { PATH: `${bin}:/usr/bin:/bin`, HC_TERMINAL_ID: "t9" };
  assert.equal(orch(["launch", "--run", run, "--job", "a", "--where", "tab", "--model", "gpt-6"], env).code, 0);
  const launch = JSON.parse(readFileSync(join(run, "a", "launch.json"), "utf8"));
  assert.deepEqual([launch.space, launch.spaceName], ["sp1", "omo-mods"]);
  writeFileSync(name, "orch-live-x8mc");
  writeFileSync(log, "");
  assert.equal(orch(["status", "--run", run], env).code, 1);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["ls", 'do space.rename {"id":"sp1","name":"omo-mods"}']);
  writeFileSync(name, "omo-mods");
  writeFileSync(log, "");
  orch(["status", "--run", run], env);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["ls"], "no rename when the name is right");
});

test("place keeps work here while this computer has room, else picks the runner with the most room", (t) => {
  const run = scratch(t);
  const at = (local, runners, ...extra) => {
    writeFileSync(join(run, "m.json"), JSON.stringify({ local, runners }));
    writeFileSync(join(run, "r.json"), JSON.stringify({ runners: [], heavy: { maxParallelLocal: 3 } }));
    const r = orch(["place", "--metrics", join(run, "m.json"), "--runners", join(run, "r.json"), ...extra]);
    assert.equal(r.code, 0, r.err);
    return r.out.split("\n");
  };
  const runners = [
    { name: "r1", up: true, cores: 8, busy: 2, availMb: 9000, live: 1 },
    { name: "r2", up: true, cores: 8, busy: 6, availMb: 4000, live: 0 },
    { name: "r3", up: true, cores: 4, busy: 1, availMb: 1500, live: 0 },
    { name: "r4", up: false, error: "timed out" },
    { name: "r5", up: true, cores: 4, busy: 3.5, availMb: 8000, live: 0 },
  ];
  assert.equal(at({ cores: 10, load: 3, freePct: 50, working: 1 }, runners).at(-1), "PLACE host");
  const busy = at({ cores: 10, load: 37.6, freePct: 49, working: 3 }, runners);
  assert.match(busy[0], /busy \(load 37\.6 on 10 cores, 3 OmO sessions working \(limit 3\)\)/);
  assert.equal(busy.at(-1), "PLACE runner r2", "fewest live sessions first, among runners with room");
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
  writeFileSync(join(bin, "hc"), "#!/bin/sh\necho '{}'\n");
  chmodSync(join(bin, "ssh"), 0o755);
  chmodSync(join(bin, "hc"), 0o755);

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

// A runner played by this computer: fake hc runs `exec --on <m> ... -- argv` here with HOME set to a scratch
// "remote" home, and fake herdr-app records its calls. Real git does the shipping and the patch.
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
  const run = join(repo, ".omo", "orchestrations", "demo");
  job(run, "edit");
  const remoteHome = join(root, "remote-home");
  mkdirSync(remoteHome);
  const bin = join(root, "bin");
  mkdirSync(bin);
  const log = join(root, "calls.log");
  writeFileSync(join(bin, "hc"), `#!/bin/sh
printf 'hc %s\\n' "$*" >> "${log}"
if [ "$1 $2" = "machine ls" ]; then echo '{"machines":[]}'; exit 0; fi
if [ "$1 $2" = "machine add" ]; then exit 0; fi
if [ "$1" = exec ]; then while [ "$1" != "--" ]; do shift; done; shift; HOME="${remoteHome}" exec "$@"; fi
exit 9
`);
  writeFileSync(join(bin, "herdr-app"), `#!/bin/sh\nprintf 'herdr-app %s\\n' "$*" >> "${log}"\necho '{"space":"spR","tab":"tb1","terminal":"t1"}'\n`);
  chmodSync(join(bin, "hc"), 0o755);
  chmodSync(join(bin, "herdr-app"), 0o755);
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
  posixTest(`a runner job ships the working tree, shows in Herdr, mirrors its report and comes back as a patch${bare ? " (bare repository with a work tree)" : ""}`, (t) => {
    const w = runnerWorld(t, { bare });
    const launched = w.call("launch", "--run", w.run, "--job", "edit", "--where", "runner", "--to", "r1", "--category", "runner", "--cwd", w.repo);
    assert.equal(launched.code, 0, launched.err);
    assert.match(launched.out, /^LAUNCHED edit on r1 as orch-edit on cpa\/gpt-6-luna-fast:medium/);
    const record = JSON.parse(readFileSync(join(w.run, "edit", "launch.json"), "utf8"));
    assert.deepEqual([record.category, record.model], ["runner", fixedModel]);
    const work = join(w.remote, "work");
    assert.equal(readFileSync(join(work, "src", "a.txt"), "utf8"), "one, edited locally\n", "uncommitted edits travel");
    assert.equal(readFileSync(join(work, "src", "new.txt"), "utf8"), "untracked\n", "untracked files travel");
    assert.equal(existsSync(join(work, "secret.env")), false, "ignored files stay");
    assert.equal(existsSync(join(work, ".omo")), false, "the orchestrator's state stays");
    assert.equal(readFileSync(join(w.remote, "brief.md"), "utf8"), "# edit\n");
    for (const d of [join(w.remote, "..", ".."), join(w.remote, ".."), w.remote]) assert.equal(statSync(d).mode & 0o777, 0o700, `${d} is private`);
    const calls = readFileSync(w.log, "utf8").split("\n");
    assert.ok(calls.includes("hc machine add r1-alias --name r1"), "the runner is added to Herdr the first time");
    const spaceCall = calls.find((c) => c.startsWith("herdr-app do space.new "));
    const spec = JSON.parse(spaceCall.slice("herdr-app do space.new ".length));
    assert.deepEqual([spec.name, spec.machine, spec.folder, spec.focus], ["orch-edit @ r1", "r1", work, false]);
    assert.deepEqual(spec.argv.slice(3, 7), ["orch", w.remote, "--model", fixedModel]);
    assert.match(spec.argv[2], /--no-skills .*--session-dir/);
    assert.match(spec.argv[2], /^set -eu\numask 077\n/, "credentials are refused through group-writable folders");
    assert.equal(git(w.repo, ...(bare ? ["--git-dir=.git", "--work-tree=."] : []), "for-each-ref", "refs/orch"), "", "no ref left behind");

    writeFileSync(join(work, "src", "a.txt"), "one, edited by the child\n");
    writeFileSync(join(work, "src", "added.txt"), "from the child\n");
    writeFileSync(join(w.remote, "report.md"), "STATUS: done\nedited a\n");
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
    assert.deepEqual(applied.out.split("\n"), ["APPLIED edit: src/a.txt, src/added.txt", "RELEASED edit: deleted its sandbox on r1 and closed its Herdr space"]);
    assert.equal(readFileSync(join(w.repo, "src", "a.txt"), "utf8"), "one, edited by the child\n");
    assert.equal(readFileSync(join(w.repo, "src", "added.txt"), "utf8"), "from the child\n");
    assert.equal(existsSync(w.remote), false, "the sandbox is gone");
    assert.equal(existsSync(join(w.remote, "..", "..")), false, "and its now-empty parent folders");
    const log = readFileSync(w.log, "utf8").split("\n");
    const kill = log.indexOf("hc kill t1");
    const close = log.indexOf('herdr-app do space.close {"id":"spR","confirmed":true}');
    const remove = log.findLastIndex((c) => c.startsWith("hc exec") && c.includes("rm -rf --"));
    assert.ok(kill >= 0 && kill < close && close < remove, "the child ends before its folder is deleted");
    const again = w.call("launch", "--run", w.run, "--job", "edit", "--where", "runner", "--to", "r1", "--cwd", w.repo);
    assert.equal(again.code, 0, "a released job id may run again");
  });
}

posixTest("the runner sandbox exposes only scoped CPA models and the referenced key, with private folders", (t) => {
  const root = scratch(t);
  const real = join(root, "real");
  mkdirSync(join(real, ".omo", "agent"), { recursive: true });
  mkdirSync(join(real, ".cpa"));
  writeFileSync(join(real, ".cpa", "key"), "k");
  mkdirSync(join(real, ".ssh"));
  const ids = ["gpt-6-luna-fast", "claude-sonnet-5-5", "opencode-go/deepseek-v4.1-flash"];
  const cpa = {
    baseUrl: "https://fixture.invalid/v1", api: "openai-responses", apiKey: { $file: "~/.cpa/key" },
    models: [...ids, "decoy"].map((id) => ({ id })),
  };
  const catalog = join(real, ".omo", "agent", "models.json");
  const original = JSON.stringify({ providers: { cpa, other: { ...cpa, apiKey: { $file: "~/.ssh/key" } } } });
  writeFileSync(catalog, original);
  writeFileSync(join(real, ".omo", "agent", "auth.json"), "{}");
  const jobDir = join(root, "job");
  mkdirSync(join(jobDir, "work"), { recursive: true });
  const bin = join(root, "bin");
  mkdirSync(bin);
  const log = join(root, "omo.args");
  writeFileSync(join(bin, "omo"), `#!/bin/sh
case "$*" in *--list-models*) printf 'provider model context\\nanthropic opus 1M\\n'; exit 0;; esac
printf '%s\\000' "$HOME" "$(umask)" "$OMO_HOME" "$OMO_CODING_AGENT_DIR" "$SENPI_CODING_AGENT_DIR" "$PI_CODING_AGENT_DIR" "$OMO_MEMORY_HOME" "$@" > "${log}"\n`);
  chmodSync(join(bin, "omo"), 0o755);
  const run = join(scratch(t), "demo");
  job(run, "a");
  const launch = () => orch(["launch", "--run", run, "--job", "a", "--where", "runner", "--to", "r1", "--dry-run", "--runners", join(root, "runners.json")]);
  const r = launch();
  assert.match(r.err, /no runner r1/);
  writeFileSync(join(root, "runners.json"), JSON.stringify({ runners: [{ name: "r1" }] }));
  const dry = launch();
  assert.equal(dry.code, 0, dry.err);
  const { argv } = JSON.parse(JSON.parse(dry.out).argv[3]);
  const inherited = join(real, "outside");
  const env = { PATH: `${bin}:${dirname(process.execPath)}:${process.env.PATH}`, HOME: real, OMO_HOME: inherited, OMO_MEMORY_HOME: inherited, OMO_CODING_AGENT_DIR: inherited, SENPI_CODING_AGENT_DIR: inherited, PI_CODING_AGENT_DIR: inherited };
  const preflight = (omo) => spawnSync("sh", ["-c", `${runnerCheck} 2>&1 || exit 9`], { env: { ...env, omo, TMPDIR: root }, encoding: "utf8" });
  const missingBinary = preflight(join(bin, "absent"));
  assert.equal(missingBinary.status, 9);
  assert.doesNotMatch(missingBinary.stdout, /runner ready/);
  assert.match(preflight(join(bin, "omo")).stdout, /runner ready/);
  const execute = (dir) => spawnSync(argv[0], [...argv.slice(1, 4), dir, ...argv.slice(5)], { env, encoding: "utf8", timeout: 10000 });
  const ran = execute(jobDir);
  assert.equal(ran.status, 0, ran.stderr);
  const home = join(jobDir, "sandbox-home");
  const agent = join(home, ".omo", "agent");
  const { providers } = JSON.parse(readFileSync(join(agent, "models.json"), "utf8"));
  assert.deepEqual(Object.keys(providers), ["cpa"]);
  assert.deepEqual(providers.cpa.models.map(({ id }) => id).sort(), [...ids].sort());
  assert.equal(providers.cpa.apiKey.$file, join(real, ".cpa", "key"));
  assert.equal(readFileSync(providers.cpa.apiKey.$file, "utf8"), "k");
  assert.equal(readFileSync(catalog, "utf8"), original);
  assert.equal(existsSync(join(agent, "auth.json")), false);
  assert.equal(existsSync(join(home, ".cpa")), false);
  assert.equal(existsSync(join(home, ".ssh")), false, "nothing else from the real home");
  assert.equal(statSync(join(home, ".omo")).mode & 0o777, 0o700);
  assert.equal(JSON.parse(readFileSync(join(home, ".omo", "omo.json"), "utf8")).telemetry.enabled, false, "no first-run question blocks the child");
  const args = readFileSync(log, "utf8").split("\0");
  assert.deepEqual(args.slice(0, 2), [home, "0077"]);
  assert.deepEqual(args.slice(2, 7), [join(home, ".omo"), agent, agent, agent, join(home, ".omo/memory")]);
  assert.equal(existsSync(inherited), false);
  assert.ok(args.includes("--no-skills"));
  assert.deepEqual(args.slice(args.indexOf("--model"), -3), [
    "--model", fixedModel, "--offline", "--no-recommended-models", "--models", runnerScope,
    "--omo-senpi-task-disabled", "--tools", "read,grep,find,ls,edit,write,bash",
    "--append-system-prompt", runnerInstructions,
  ]);

  rmSync(log);
  const replay = execute(jobDir);
  assert.notEqual(replay.status, 0);
  assert.match(replay.stderr, /BLOCKED/);
  assert.equal(existsSync(log), false);
  writeFileSync(catalog, JSON.stringify({ providers: { cpa: { ...cpa, headers: { "X-Private": "fixture-private" } } } }));
  const customHeaders = preflight(join(bin, "omo"));
  assert.equal(customHeaders.status, 9);
  assert.doesNotMatch(customHeaders.stdout, /fixture-private|runner ready/);
  rmSync(catalog);
  const missing = join(root, "missing-catalog");
  mkdirSync(join(missing, "work"), { recursive: true });
  const denied = execute(missing);
  assert.equal(denied.error, undefined);
  assert.notEqual(denied.status, 0);
  assert.equal(existsSync(log), false, "no fallback to unfiltered startup");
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
