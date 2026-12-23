---
name: orchestrations
description: "Plan jobs for child OmO sessions and runners. Use for $orchestrations <task> or runner dispatch, collection, setup. Not for supervising while away (watcher)."
version: 1.1.2
license: MIT
---

# Orchestrations

Two entry points:

- `$orchestrations <task>`: the planning flow, sections 1-6. It runs only when the
  user writes that.
- Runner work on its own (dispatch, result collection, pool setup, status,
  resume): follow [references/runners.md](references/runners.md), and read it
  before touching a runner. For pool setup also read
  [references/setup.md](references/setup.md). The example pool config is
  `config-omo-runner.example.json` in this folder.

In the planning flow, the parent writes briefs and verifies results. A cheaper
child OmO session owns each job. Only children edit the product.

`<skill-dir>` is this file's folder. `<run>` is `.omo/orchestrations/<slug>/` in
the project, with `<slug>` made of 2-4 words from the task.

## 1. Gate (always first)

```bash
node <skill-dir>/scripts/orch.mjs gate
```

It reads `PI_MODEL`. `ALLOW <model>` (exit 0): continue. `DENY <model>: ...`
(exit 2): print that line, tell the user to switch to an Astra, Fable or Mythos
model (`/model`) and rerun `$orchestrations`, then stop. Don't do the task
yourself on the smaller model.

## 2. Plan

1. Gather the facts the plan needs with cheap `explore` readers in parallel, for
   this repo and for outside docs. Read files yourself only to settle a
   decision, never whole trees.
2. Cut the task into jobs. A job has one goal, a file set only it owns, and
   checks a script can decide. Two jobs that would edit the same file become one
   job, or run in sequence. Note which job waits on which.
3. Choose where each job runs (section 3) and its category (Child models).
4. Write `<run>/plan.md`: the user's request verbatim, the job table (id, goal,
   owned files, depends on, where, model), and the checks that prove the whole
   task is done. Mirror the jobs in `todo`.
5. Write `<run>/<job>/brief.md` per job from
   [references/brief.md](references/brief.md). The child knows nothing you know,
   so the brief carries every fact it needs: paths, commands, and what you
   already ruled out.

Use `ask_user_question` only when a decision only the user can make would change
the jobs. Put the recommended option first, labeled `(Recommended)`.

## Child models

Local children use the coordinator's OmO categories. Remote workers always use
the bundled `runner` policy, not a local category or the coordinator's model.
Read `omo.jsonc`, then `omo.json` if absent, under `OMO_HOME` (default `~/.omo`).
`--config <file>` selects a specific file instead. Astra, Fable and Mythos are
never child models.

```bash
node <skill-dir>/scripts/orch.mjs categories
```

One line per category. `task=` is the model a native child task in that category
starts on (the chain's first). `child=` is what a local pane or tab child gets
(the chain's first model that isn't big). The launcher resolves legacy names in
memory only. An explicit current category wins; otherwise the first matching
legacy entry supplies the chain.

- Use `quick` for trivial edits, `unspecified-low` for moderate work including
  docs, and `visual-engineering` for UI and design. Use `deep` for a focused job
  requiring investigation, `architect` for system design or broad debugging,
  and `unspecified-high` for substantial cross-system work without a better fit.
- A native child task walks the whole chain itself, so only use a category whose
  `task=` isn't marked `(big)`. Otherwise run that job in a pane or tab, where the
  launcher skips big models.
- For a local pane or tab, `--model <alias or provider/id>`
  overrides the category for that job: an alias from the config's `models` map
  (`sonnet-medium`) or a literal id. A bare id (`claude-haiku-5-5`) runs on your
  own provider (`PI_PROVIDER`).

Check provider availability before launch. A child can start and then stall
at “No API key” without delivering a report.

Write each job's category or model in the `plan.md` job table.

## 3. Where each job runs

### This computer or a runner

Once before each wave:

```bash
node <skill-dir>/scripts/orch.mjs place [--exclude <runners already given a job this wave>]
```

It measures this computer (load per core, free memory, OmO sessions working) and
every runner in the omo-mods runner config
(`agent/omo-mods/config-omo-runner.json` under the same OmO home).
`--runners <file>` takes priority over `OMO_RUNNER_CONFIG`, then the default.
For runners it reads the CPU actually used from the cgroup,
since a Proxmox container's load average is the whole host's, plus free memory
and running sessions. `PLACE host` means this computer has room. `PLACE runner
<name>` means it's busy (load above its cores, under 20% memory free, or
`heavy.maxParallelLocal` sessions working) and names the runner with the most
room. Record the choice and reason in `plan.md`.

A job stays here when it needs anything local: an app or browser on this
machine, files outside the repository, private context, or skills and MCPs
(runners have none). One job per runner per wave; pass used runners to
`--exclude` and run `place` again for the next job.

### Heavy commands (no AI)

Builds, full test suites and local CI go to available compute first:

```bash
node <skill-dir>/scripts/compute.mjs run [--input <relative-file> ...] -- <command> [args...]
```

This runs one command, not a job: `place` and `launch` never use `computeVia`
runners. See [compute runners](references/runners.md#compute-runners) for what
is eligible and when to fall back.

### On this computer

The user's words pick the place: "right pane" means pane, "new tab" means tab,
"under this session" or "as a child" means child. With no preference, use child.

| Place | How to start it | Use it when |
| --- | --- | --- |
| child | `task` with the brief as the prompt, `run_in_background: true`, a `task_summary`, and the job's category | default; the job shows under this session in the Agents sidebar |
| pane | `node <skill-dir>/scripts/orch.mjs launch --run <run> --job <id> --where pane --category <name> --cwd <dir>` (or `--model`) | the user wants to watch it beside this session; at most two panes, each split from your pane, further jobs go to tabs |
| tab | the same with `--where tab` | long jobs, or more jobs than fit beside you |

A child task's prompt tells it to read `<run>/<job>/brief.md` and write
`<run>/<job>/report.md`.

The launcher opens a real `omo` session with the brief attached and its first
message passed as a launch argument, so nothing is typed into a running session.
A pane splits to the right of yours and focus returns to whichever pane the
person was viewing (Herdr moves focus to a new split). A tab opens in your own
space, not the one the window shows, without taking focus. The launcher records
`<run>/<job>/launch.json` with the space's name and the space, tab and terminal
Herdr returned. Herdr renames a space after its newest session's folder, so
`status` (including `--wait`) restores the recorded name each time it runs.
Exit 3 means Herdr isn't reachable: run that job as a child task and say so once.

### On a runner

```bash
node <skill-dir>/scripts/orch.mjs launch --run <run> --job <id> --where runner --to <runner> --category runner --cwd <repo>
```

Use the [runner contract](references/runners.md) for every remote brief. Decide
the plan, file ownership, allowed actions and verification locally. A worker
returns evidence or `BLOCKED`; do not let it choose a new scope or a bigger model.
`runner` is a dispatch category, not a local `task` category. See `/runner policy`.

The runner appears in Herdr.app as a machine, and the child in its own space,
`orch-<job> @ <runner>`, where the person can watch and step in. The first job on
a runner adds it to Herdr (`hc machine add`). If that fails because its hc is too
old, tell the person (`hc machine update <runner>`) and pick another runner.

The launcher snapshots the working tree as it is now: tracked and untracked
files, minus ignored files, `.omo`, `.senpi`, `.agents` and `.mcp.json`. It
unpacks that on the runner in `~/orch/<run folder name>/<job>/`, where the child
runs with its own `HOME`, private `OMO_HOME`, temp files and sessions, and no skills, extensions, MCPs,
memory or subagents (the same sandbox omo-mods runner jobs use). Uncommitted
secrets that aren't ignored travel too, so check `git status` first. Your
branches, index and stash aren't touched.

`status` copies its report into `<run>/<job>/report.md`, so you wait for it like
any other job. Then:

```bash
node <skill-dir>/scripts/orch.mjs collect --run <run> --job <id>                     # changes.patch, and whether it applies
node <skill-dir>/scripts/orch.mjs collect --run <run> --job <id> --apply --release   # apply it here, delete the sandbox, close the space
```

Applying a child's patch is the only write you make to product files. Read the
patch against the job's owned files first, then run the acceptance checks here.
Exit 5 means the patch no longer applies because this checkout changed under it:
re-brief the job from the current tree. Release only after the patch is applied
or the job is rejected, because a released job's sandbox is gone.

Launch every job whose dependencies are done in one step. A waiting job starts
only after the jobs it depends on report `done` and pass your checks.

## 4. Wait for the reports

- Child tasks: results arrive as completion notifications. With nothing else to
  do, end the turn.
- Panes, tabs and runners: subscribe once; never sleep or poll yourself.

  ```js
  tool.monitor({ description: "orchestrations reports", command: "node <skill-dir>/scripts/orch.mjs status --run <run> --wait", filter: "^(REPORTED|ALL_REPORTED|TIMEOUT)" })
  ```

  Each landed report prints `REPORTED <job> <state>` and wakes you: verify that
  job and launch the jobs waiting on it, keeping the same watch. Jobs not yet
  launched still count as pending. `ALL_REPORTED n/n` comes last. `TIMEOUT
  pending: ...` (exit 124, default 2 hours, `--timeout <s>`) means a child went
  quiet: look at it with `hc read` or the pane, then re-brief it or tell the user.
- Print mode (`omo -p`) ends the process when your turn ends, so background
  children never report back. There, start child tasks with
  `run_in_background: false` and skip panes, tabs and runners.

`node <skill-dir>/scripts/orch.mjs status --run <run>` prints each job's state at
any time.

## 5. Verify, then re-brief or accept

Check all reports in one `eval` cell:

1. The first line must be `STATUS: done`, `STATUS: blocked` or `STATUS: failed`.
   Anything else is malformed, and the job goes back.
2. Run every acceptance check from the brief yourself and compare with the
   report's claims.
3. Compare the changed files (`git status --short`, the diff, or a runner job's
   `changes.patch`) with the job's owned files. Reject out-of-scope changes
   even when the child reported `STATUS: done` and every check passed.

A job that fails, is malformed, or is blocked on something you can settle goes
back as a new job `<id>-r2`: the same brief plus the failing output and what to
change. Don't type into the old session. After two re-briefs the job is blocked;
report it to the user with the evidence. When every job passes, run the
whole-task checks from `plan.md` once.

## 6. Report to the user

In the user's language, short:

```text
<one sentence: what now works, what does not>
Jobs:
- <id>: <goal> -> <where (this computer or the runner), model> -> <done | blocked: why> (<the check that proves it>)
Checked: <the whole-task checks and their result lines>
Open: <blocked jobs, anything unverified>
```

Leave panes and tabs open so the user can read the children, and list their
names (`orch-<job>`). Close one only when asked:
`herdr-app do pane.close '{"pane":"<p...>"}'` or `tab.close`. Release every
runner job (`collect --release`) before reporting so no sandbox is left behind;
list any you kept and why.

## Hard rules

- You never edit product files. Your writes stay inside `<run>`. Even a one-line
  fix goes to a child.
- Every child gets a written brief; no child inherits your chat.
- Only local children may use cheap subagents. Remote workers never delegate.
- Never type into the user's own OmO sessions. Steer a child task with
  `task_send`; replace a pane or tab child with a new brief.
- Destructive, irreversible or outward actions (deleting data, force-pushing,
  publishing, messaging people, installs) need the user's yes in this session
  before any brief allows them.
