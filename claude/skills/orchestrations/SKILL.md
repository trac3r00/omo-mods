---
name: orchestrations
description: "Plan and verify isolated Claude Code jobs, local worktrees and optional SSH workers."
disable-model-invocation: true
---

# Orchestrations

For `/mods:orchestrations <task>`, the parent plans and judges. Only children edit
the product. For runner-only status, setup or collection, read the [runner contract](references/runners.md)
first and stop at the requested operation. No configuration means no runners: say so
and use local worktrees unless the user pinned a remote target.

Use `.claude/mods/orchestrations/<slug>/` as RUN in the target project. Pick a short
lowercase slug. In Bash set `orch="${CLAUDE_SKILL_DIR}/scripts/orch.mjs"` before each
command group and use the actual RUN and job ID in place of placeholders.

## 1. Gate (always first)

```bash
node "$orch" gate --model "$actual_model_id"
```

Supply the known current model ID, not a preferred model. Unknown means deny.
Only Astra, Fable or Mythos may plan. On exit 2 show the denial, ask the user to
switch to an eligible model and rerun the skill. Stop; do not substitute a smaller lead.

## 2. Plan

1. Gather the facts the plan needs with cheap `Agent` readers (`Explore`, model `haiku`) in parallel, for
   this repo and for outside docs. Read files yourself only to settle a
   decision, never whole trees.
2. Cut the task into jobs. A job has one goal, a file set only it owns, and
   checks a script can decide. Two jobs that would edit the same file become one
   job, or run in sequence. Note which job waits on which.
3. Choose where each job runs (section 3) and its model.
4. Write `<run>/plan.md`: the user's request verbatim, the job table (id, goal,
   owned files, depends on, where, model), and the checks that prove the whole
   task is done. Mirror the jobs in `TaskCreate`/`TaskUpdate` if available, otherwise a checklist.
5. Write `<run>/<job>/brief.md` per job from
   [references/brief.md](references/brief.md). The child knows nothing you know,
   so the brief carries every fact it needs: paths, commands, and what you
   already ruled out.

Use `AskUserQuestion` only when a decision only the user can make would change
the jobs. Put the recommended option first, labeled `(Recommended)`.

## 3. Where each job runs

Default local. Use Haiku or Sonnet only; verify availability and workspace trust.
Print mode skips trust prompts. Never bypass permissions. Run only approved briefs:
children can edit in their worktrees; commands needing approval may be denied and
must be reported as blocked. Keep private, quick, UI and machine-specific work here.

Before **any** SSH probe or remote job read [runners](references/runners.md) and
confirm authority. Config precedence: `--runners FILE`, `MODS_RUNNER_CONFIG`,
`mods/runners.json` under `CLAUDE_CONFIG_DIR` (default `~/.claude`). See [setup](references/setup.md).
`node "$orch" place --json` checks local load (> cores), free memory (<20%),
and working sessions (default limit 3), and probes configured workers. Record why.
Recheck with `--exclude` for every additional worker; never dispatch to self,
never give a worker two jobs in one wave. Queue excess or stay local when permitted.
For eligible heavy commands use the compute-only path first:
`node "${CLAUDE_SKILL_DIR}/scripts/compute.mjs" run --input relative-file -- command args`.
Only exit 75 allows local fallback. Never replay a started or uncertain command.

```sh
node "$orch" launch --run RUN --job ID --where local --model haiku --cwd REPO
node "$orch" launch --run RUN --job ID --where runner --to NAME --cwd REPO
```

Choose one per job. `--dry-run` previews without launch. Run independent launches
in parallel background `Bash` calls. Each local child runs `claude -p --output-format json`
in a fresh detached Git worktree with the current tracked and nonignored untracked
snapshot excluding root `.claude`, `.agents`, `.mcp.json`. No history in the snapshot;
no ignored dependencies. Record the path from launch.json. For requested Herdr
visibility substitute `pane` (right, at most two) or `tab` (own space, no focus).
Exit 3 means Herdr unavailable: explain and use local if allowed. Never silently
replace a pin. Release dependencies only after acceptance and integration.

## 4. Wait and collect

`node "$orch" status --run RUN` lists first-line states. Use `Monitor` if present or
background Bash with `node "$orch" status --run RUN --wait` for REPORTED and
ALL_REPORTED. Pending includes unlaunched jobs. TIMEOUT (124, default 7200 seconds)
means inspect launch.json, process or pane, and any partial output. Never start a
second writer on an uncertain exit. Claude's final response becomes report.md;
check result.json for errors, denials and session_id. A report is not acceptance.

Run `node "$orch" collect --run RUN --job ID` and read changes.patch against the
brief. Only after review repeat with `--apply` for integration. Exit 5 means stale
or conflicting: review again or re-brief, never force. Rerun acceptance on target.
For remote jobs repeat with `--release` after acceptance or rejection and permission.
Keep local worktrees until approved cleanup; report their paths.

## 5. Verify, then re-brief or accept

Check all reports with Read and Bash:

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
`herdr-app do pane.close '{"pane":"<p...>"}'` or `tab.close`. With approval release every
runner job (`collect --release`) before reporting so no sandbox is left behind;
list any you kept and why.

## Hard rules

- You never edit product files. Except applying reviewed patches, your writes stay inside `<run>`. Even a one-line
  fix goes to a child.
- Every child gets a written brief; no child inherits your chat.
- Never delegate recursively or type into user sessions. Use fresh briefs.
- Destructive, irreversible or outward actions (deleting data, force-pushing,
  publishing, messaging people, installs) need the user's yes in this session
  before any brief allows them.
