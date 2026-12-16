---
name: orchestrations
description: "Plan jobs for child OmO sessions and runners. Use for $orchestrations <task> or runner dispatch, collection, setup. Not for supervising while away (watcher)."
version: 1.1.0
license: MIT
---

# Orchestrations

Two entry points. Planning (sections 1-6) runs only when the user writes `$orchestrations <task>`. Remote
runner work on its own (dispatch, result collection, pool setup, status, resume) follows
[references/runners.md](references/runners.md); read it before touching a runner, and for pool setup also
[references/setup.md](references/setup.md). The example pool config is
`config-omo-runner.example.json` in this folder.

The big model is the planner and the judge, never the worker. It reads only what it needs to plan, writes
one brief per job, starts a cheaper child OmO session for each job, waits for the reports, checks them
against the brief's acceptance checks and reports to the user. Every product edit happens in a child.

`<skill-dir>` below is this file's folder. `<run>` is `.omo/orchestrations/<slug>/` in the project, where
`<slug>` is 2-4 words from the task.

## 1. Gate (always first)

```bash
node <skill-dir>/scripts/orch.mjs gate
```

It reads `PI_MODEL`. `ALLOW <model>` (exit 0): continue. `DENY <model>: ...` (exit 2): print that line, tell
the user to switch to an Astra, Fable or Mythos model (`/model`) and rerun `$orchestrations`, and stop. Do
not do the task yourself on the smaller model.

## 2. Plan

1. Find the facts the plan needs with cheap readers: `explore` for this repo, `librarian` for outside docs,
   in parallel. Read files yourself only to settle a decision; do not read whole trees.
2. Cut the task into jobs. A job has one goal, a file set it alone owns, and checks a script can decide.
   Two jobs that would edit one file are one job, or run one after the other. Note which job waits on
   which.
3. Choose where each job runs (section 3) and its OmO category (see "Child models" below).
4. Write `<run>/plan.md`: the user's request verbatim, the job table (id, goal, owned files, depends on,
   where, model) and the checks that prove the whole task is done. Mirror the jobs in `todo`.
5. Write `<run>/<job>/brief.md` for each job from [references/brief.md](references/brief.md). A child
   knows nothing you know: put every fact it needs in the brief, including paths, commands and what you
   already ruled out.

Ask the user with `ask_user_question` only when a decision only they can make would change the jobs; put
the recommended option first, labeled `(Recommended)`.

## Child models

Children run on efficient models picked through the user's OmO categories, never a hard-coded model, so
a change to `~/.omo/omo.jsonc` changes the children too. Astra, Fable and Mythos are never child models.

```bash
node <skill-dir>/scripts/orch.mjs categories
```

prints one line per category: `task=` is the model a native child task in that category starts on (the
chain's first), `child=` the model a pane or tab child gets (the chain's first that is not a big model).

- Default: `unspecified-low` (moderate work). Pick another category when the job's kind fits it better:
  `writing` for docs, `visual-engineering` for UI, `unspecified-high` or `deep-low` for a harder job.
- A native child task routes through the whole chain itself, so use only a category whose `task=` is not
  marked `(big)`; otherwise run that job in a pane or tab, where the launcher skips the big models.
- `--model <alias or provider/id>` overrides the category for one job when the user names a model
  ("use Sonnet"): an alias from the config's `models` map (`sonnet-medium`) or a literal id. A bare id
  (`claude-haiku-5-5`) runs on your own provider (`PI_PROVIDER`); a child on a provider without a login
  sits idle with "No API key" and never reports.

Write each job's category or model in the job table in `plan.md`.

## 3. Where each job runs

### This computer or a runner

Before each wave, once:

```bash
node <skill-dir>/scripts/orch.mjs place [--exclude <runners already given a job this wave>]
```

It measures this computer (load per core, free memory, OmO sessions working) and every runner in the
omo-mods runner config (`~/.omo/agent/omo-mods/config-omo-runner.json`, `OMO_RUNNER_CONFIG` overrides it):
the CPU it really uses (its cgroup, since a Proxmox container's load average is the whole host's), free
memory and OmO sessions running. `PLACE host` means this computer has room; `PLACE runner <name>` means it
is busy (load above its cores, under 20% memory free, or `heavy.maxParallelLocal` sessions working) and
names the runner with the most room. Write the choice and its reason in `plan.md`.

A job always stays on this computer when it needs local-only things: an app or browser here, files outside
the repository, private context, or skills and MCPs (runners have none). Give each runner one job per wave;
pass the runners already used to `--exclude` and run `place` again for the next job.

### On this computer

The user's words decide: "right pane" means pane, "new tab" means tab, "under this session" or "as a
child" means child. With no preference, use child.

| Place | How to start it | Use it when |
| --- | --- | --- |
| child | `task` with the brief as the prompt, `run_in_background: true`, a `task_summary`, and the job's category | default; the job shows under this session in the Agents sidebar |
| pane | `node <skill-dir>/scripts/orch.mjs launch --run <run> --job <id> --where pane --category <name> --cwd <dir>` (or `--model`) | the user wants to watch it beside this session; at most two panes, each split from your pane, and further jobs go to tabs |
| tab | the same with `--where tab` | long jobs, or more jobs than fit beside you |

For a child task, tell it in the prompt to read `<run>/<job>/brief.md` and write `<run>/<job>/report.md`.

The launcher opens a real `omo` session with the brief attached and its first message given as a launch
argument, so nothing is typed into a running session. It splits to the right of your own pane and hands
focus back to whichever pane the person was viewing (Herdr moves focus to a new split); a tab opens in your own space, not the one the
window shows, without taking focus. It records `<run>/<job>/launch.json` with the space's name and the
space, tab and terminal Herdr returned. Herdr renames a space after its newest session's folder, so
`status` (and its `--wait` watch below) puts that recorded name back whenever it runs. Exit 3 means Herdr is not reachable here: run that job as a child task instead
and say so once.

### On a runner

```bash
node <skill-dir>/scripts/orch.mjs launch --run <run> --job <id> --where runner --to <runner> --category <name> --cwd <repo>
```

The runner shows in Herdr.app as a machine, and the child in its own space, `orch-<job> @ <runner>`, so the
person can watch and step in there. The first job on a runner adds it to Herdr (`hc machine add`); if that
fails because its hc is too old, tell the person (`hc machine update <runner>`) and use another runner.

The launcher snapshots the working tree as it is now (tracked and untracked files, without ignored files,
`.omo`, `.senpi`, `.agents` or `.mcp.json`) and unpacks it on the runner in
`~/orch/<run folder name>/<job>/`. The child runs there with its own home, temp files and sessions and no
skills, extensions, MCPs, memory or subagents, the same sandbox omo-mods runner jobs use. Uncommitted
secrets that are not ignored travel too: check `git status` first. Your branches, index and stash are not
touched.

Its report is copied into `<run>/<job>/report.md` by `status`, so you wait for it like any other job. Then:

```bash
node <skill-dir>/scripts/orch.mjs collect --run <run> --job <id>                     # changes.patch, and whether it applies
node <skill-dir>/scripts/orch.mjs collect --run <run> --job <id> --apply --release   # apply it here, delete the sandbox, close the space
```

Applying a child's patch is the one write you make to product files; do it only after reading the patch
against the job's owned files, then run the acceptance checks here. A patch that no longer applies (exit
5) means this checkout changed under it: re-brief the job from the current tree. Release only after the
patch is applied or the job is rejected; a released job's sandbox is gone.

Start every job whose dependencies are done in one step; start a waiting job only after the jobs it
depends on report `done` and pass your checks.

## 4. Wait for the reports

- Child tasks: their results arrive as completion notifications. With nothing else to do, end the turn.
- Panes, tabs and runners: subscribe once, never sleep or poll yourself:

  ```js
  tool.monitor({ description: "orchestrations reports", command: "node <skill-dir>/scripts/orch.mjs status --run <run> --wait", filter: "^(REPORTED|ALL_REPORTED|TIMEOUT)" })
  ```

  It prints `REPORTED <job> <state>` as each report lands, which wakes you: verify that job and launch
  the jobs that waited on it, keeping this one watch. A job you have not launched yet still counts as
  pending. `ALL_REPORTED n/n` comes at the end. `TIMEOUT
  pending: ...` (exit 124, default 2 hours, `--timeout <s>`) means a child went quiet: look at it with
  `hc read` or the pane, then re-brief it or tell the user.
- Print mode (`omo -p`) ends the process when your turn ends, so background children never report back.
  There, start child tasks with `run_in_background: false` and do not use panes, tabs or runners.

`node <skill-dir>/scripts/orch.mjs status --run <run>` prints each job's state at any time.

## 5. Verify, then re-brief or accept

For each report, in one `eval` cell for all of them:

1. Its first line is `STATUS: done`, `STATUS: blocked` or `STATUS: failed`. Anything else is malformed,
   and the job goes back.
2. Run every acceptance check from that job's brief yourself and compare with what the report claims.
3. Check the changed files (`git status --short`, the diff, or a runner job's `changes.patch`) against the
   job's owned files. A change outside them is a failure even if the checks pass.

A job that fails, is malformed or is blocked on something you can settle goes back as a new job
`<id>-r2`: the same brief plus the failing output and what to change. Do not type into the old session.
After two re-briefs the job is blocked: report it to the user with the evidence. When every job passes,
run the whole-task checks from `plan.md` once.

## 6. Report to the user

In the user's language, short:

```text
<one sentence: what now works, what does not>
Jobs:
- <id>: <goal> -> <where (this computer or the runner), model> -> <done | blocked: why> (<the check that proves it>)
Checked: <the whole-task checks and their result lines>
Open: <blocked jobs, anything unverified>
```

Leave panes and tabs open so the user can read the children; list their names (`orch-<job>`). Close one
only when the user asks: `herdr-app do pane.close '{"pane":"<p...>"}'` or `tab.close`. Release every
runner job (`collect --release`) before reporting, so no sandbox is left on a runner; list any you kept
and why.

## Hard rules

- You never edit product files. Your writes stay inside `<run>`. A one-line fix still goes to a child.
- Every child gets a written brief; a child never inherits your chat.
- Children never orchestrate further big-model sessions; they may use their own cheap subagents.
- Never type into the user's own OmO sessions. Steer a child task with `task_send`; replace a pane or tab
  child with a new brief.
- Destructive, irreversible or outward actions (deleting data, force-pushing, publishing, messaging people,
  installs) need the user's yes in this session before any brief allows them.
