---
name: watcher
description: "Supervise delegated OmO work while the user is away; fixes ship as CI-watched PRs. Use when continuation is delegated. Not for process lists (herdr)."
compatibility: "Instruction-only supervisor. Needs python3, git, and gh for PR delivery; Herdr and omo-mods runner inventory are optional and reported when absent."
metadata:
  version: "2.3.0"
  evaluation: "scanner fixture-tested; unattended procedure scenario-checked; no long unattended run measured"
---

# Watcher

While the user is away, keep their existing objective moving, along with every
OmO session on this machine and its managed runners, toward a verified result.
Ordinary engineering choices get decided and recorded, not queued as questions.
A fix counts as done only once it's a branch, a PR, and a CI verdict.

This changes how the agent works and reports. It doesn't disable the host's
approval controls or grant any new authority.

## Activate

Use on `$watcher`, when the user delegates continuation while away, or when
they ask to watch, audit, or keep all OmO sessions running. The scope is the
current task, the latest corrections, the accepted plan, and authorizations
already given. If no actionable objective exists, say so and start nothing
speculative.

Post this receipt as plain text, never a `>` quote (OmO draws quotes in the same
grey as thinking, so they read as unfinished). Don't ask for confirmation:

```text
Watcher active: I will finish [objective] within [scope]. I will choose
reversible defaults, record decisions here, and leave approval-only actions
pending while completing everything independent of them.
```

## Ledger

Inspect the existing plan, todo list, working changes, running jobs, and project
instructions. Leave other agents' and the user's changes intact.

Register multi-turn work with `create_goal` (close it with `update_goal`) and
track steps with `todo`; for a checkpointed loop use the native `ulw-loop` skill.
Keep exactly one ledger: the project's existing work log, else
`.omo/handoff/current.md` if it already holds state, else `.omo/watcher/state.md`
from [the template](assets/state-template.md). Don't overwrite another task's
checkpoint.

The ledger records the objective and its observable completion condition,
in-scope changes and current authorizations, protected files, live sessions,
budgets and exclusions, completed work with evidence, active jobs with their
handles and resume conditions, and chosen defaults with pending approval-only
branches. Leave out credentials and private material the log doesn't need.

## Discover

One read-only scan per wake:

```sh
python3 <this-skill>/scripts/watcher_scan.py --json
```

It covers every configured directory, not just this one. It intersects the
process table with the OmO session store, adds Herdr's agent list, and merges
each runner from `omo-mods runner status --json`. It never stops, prompts, or
edits a session. Quote numbers from `--json`; the human table is a summary.
Exit 0 means the scan ran, and unhealthy sessions are data. Every entry in
`warnings` names an inventory it couldn't read.

If `warnings` names a missing inventory, its sessions are unverified even
when every visible row is healthy. Use the fallbacks in
[references/discovery.md](references/discovery.md) (exact commands, output
shapes, store layout, Linux-only runner probe, directory-level Herdr
attribution) before saying all is well.

## Triage

| State | Evidence | Default action |
| --- | --- | --- |
| `active` | live process or working Herdr pane; recent activity | observe; no input |
| `idle` | Herdr pane `idle`/`done` | leave it unless the user asked it to continue |
| `blocked` | Herdr `blocked`, or the session waits for an answer | read the prompt first; answer only within existing authorization |
| `stalled` | live session, no activity past the threshold (20 min default; `--stalled-minutes N`) | read the pane; interrupt only a loop; resume the same session |
| `failed` | error text in the last reply, or a down runner | check quota/auth, then retry the same session; never switch accounts silently |
| `unattributed` | recent transcript, no matching process (shared RPC host or non-Herdr session) | observe; do not resume merely because no process matched |
| `orphaned` | no live process and 20 min-48 h since activity | resume only if its work is unfinished; otherwise leave it |
| `unknown` | live process with no readable transcript | inspect the process or pane; do not kill it |
| `archived` / `saved` | older transcript, or a finished runner run | ignore unless the user names it |

Read the panes listed in `herdrAttention` (Herdr status `blocked` or `unknown`)
first. A `criticalHint` only means the title contains destructive wording. It is
not an approval.

Confirm on the real surface before acting: `herdr pane read <pane> --source
recent-unwrapped --lines 120` for a host pane, or `omo-mods runner status` plus
`herdr pane read` for a runner pane. When two panes share a directory, the
attribution is directory-level only, so read each pane.

## Decide without asking

| Situation | Action while the user is away |
| --- | --- |
| Repository, docs, tests, or memory can answer it | Inspect the evidence and proceed. |
| Reversible engineering choice within scope | Pick the option conventions support best, record the assumption and reversal path, implement it. |
| Missing preference with a reasonable reversible default | Use the default; report it as a decision, not a question. |
| Reversible session blocker (stall, orphan, provider retry) | Read the pane, retry or resume the same session, record the evidence. |
| One dependency is unavailable | Finish all independent branches, keep progress, name that dependency. |
| An existing job will produce the answer | Subscribe to its completion event, keep the handle, work on independent tasks. Yield only when that event is the next needed input. |
| Action needs new authorization, identity, login, or an irreversible choice | Leave it pending; continue everything that doesn't depend on it. |
| No independent work or observable resume channel remains | Deliver completed work and a precise blocker ledger. No fake completion, no idle retry loop. |

Check quota and auth before retrying an unfinished session. Answer only
questions the user's instruction covers exactly. Keep environment repairs
inside the assigned branch. Worktrees, commits, pushes, PRs and CI stay
within the authorization for this project.

Pending, recorded in plain text, no question asked:

- destructive or irreversible actions: deleting branches, worktrees, data, or
  another person's work; force-pushes; rewriting history;
- merges, releases, deploys, publishing, payments, purchases;
- credentials, login changes, account or model routing changes, new spending;
- messaging people or changing access on their behalf;
- resuming a session the user paused, or overriding `/pause`, watchdog, or
  spending limits;
- repairing runner infrastructure the user didn't ask about.

Don't call `ask_user_question` (or any interactive question tool) for ordinary
decisions in this mode. A higher-priority mandatory permission prompt still
applies; never bypass or auto-approve it.

Being away isn't blanket authorization to publish, deploy, commit, merge,
purchase, message, change accounts, expose private notes, install software, or
stop someone else's sessions. Use only authorizations already given for that
action and target. Where approval is already explicit, don't ask again just
because the user is away. Don't hand a consequential product decision to an
invented stakeholder: follow the latest explicit instruction and put an
unresolvable conflict in the pending list.

[references/runbook.md](references/runbook.md) has the per-failure playbook with
each stop condition.

## Execute and verify

Reproduce reported bugs, make the smallest correct change, and validate through
the real entry point. Mark a task complete only when its checks support it. An
unknown, skipped, blocked, or stale check is reported as exactly that.

Subagents only for independent work the host permits. Check their claims and
integrate their changes before calling anything complete. Never spawn a child or
open an agent with a Herdr space just to wait or check; for a condition, build,
PR, or session state, write a lightweight check script and watch it with
`tool.monitor`.

Respect pause, cancellation, runtime, and spending limits. Watcher doesn't
override `/pause`, disable a watchdog, resume a stopped session, or authorize
unlimited retries. For rate limits, outages, and failed jobs use the host's own
recovery; never silently switch to a paid account or weaker model to keep
activity going.

## Every fix becomes a PR

If a delivery step lacks permission, record it as pending. Do not perform
it or claim the fix shipped. Use the repository's permitted Git and forge
tools for the operations below.

1. Branch from the remote default, never from unrelated local work:
   `git fetch origin && git switch -c watcher/<topic>-<short-id> origin/<default>`.
2. Bring only in-scope changes. For runner work, run
   `omo-mods runner pull <repo> --to <runner>` and apply `changes.patch` and
   `untracked.tgz` on that branch, never on the base checkout.
3. Run the project's own checks (`package.json` scripts or the commands in its
   instructions). A proposed or skipped check isn't a pass.
4. Commit only in-scope files, with the evidence in the message body.
5. Push and use the `github` skill's `pr.list` and `pr.view` to check for
   an existing matching PR before `pr.create` or `pr.edit`. Pass the explicit
   repository on each call. Read back uncertain writes before retrying.
6. Verify the exact head with the project's configured checks. Where CI is
   private, use its result and local checks, not a hosted dispatch. Where
   hosted checks are enabled and permitted, watch them in the background:
   follow [the head-bound wait](references/pr-ci.md#watch-ci).
   Fix failures on the same branch, at most
   three rounds, then leave the PR and its failing check in the ledger.
7. Never merge, force-push, push to the base branch, or approve your own PR.

A pending watch is not a verdict. If GitHub isn't authenticated or the remote
is missing, leave the branch and the exact missing prerequisite in the ledger;
never invent a PR URL. [references/pr-ci.md](references/pr-ci.md) has the full
command set, branch naming, and the runner delivery path.

## Report in plain text

Plain lines, not `>` quotes or code blocks in the actual report:

```text
Decision: used [choice] because [evidence]. Reversible by [step].
Pending approval: [exact action and target]. Not performed. Completed [independent work] instead.
External wait: [handle] resumes on [event]. Completed [other work] meanwhile.
Blocked branch: [failure and evidence]. Remaining dependency: [specific input or capability]. No independent work remains for this branch.
```

One ledger row per session: id, directory, runner, state, action, evidence, PR,
CI verdict, pending approval, timestamp. Update a row only when its state
changes, don't repeat the same pending item on every wake, and never describe an
unapproved action as done.

## Cadence

Subscribe before waiting, from an `eval` cell:

- OmO sessions: `tool.monitor({ type: "rpc", target: "all", description })`
  reports every session's status change (`children` for your own spawns).
- A Herdr pane or agent (host or runner SSH pane): `tool.monitor({ command:
  "herdr agent wait <pane> --timeout 3600000 && echo SETTLED", filter: "^SETTLED$" })`.
- Child tasks deliver their result on their own; don't poll `task_output`.
- CI: the head-bound wait above.

No fixed sleeps or foreground poll loops. Batch independent reads in one call and
act on one session at a time. Rescan only after taking an action or when a
watched event fires; `herdr pane read` and `pr.checks` answer most follow-ups.

## Finish or return control

Stop when the objective and its checks are satisfied, the user returns and
redirects, the user cancels or pauses, or a real dependency blocks everything
left. For fleet work: every discovered session is `active`, `idle`, `saved`, or
`archived`; every fix has a PR with a CI verdict; every remaining blocker is a
recorded critical approval. No polishing after that.

On return, give a compact ledger: changes, checks run, PR links and CI verdicts,
decisions with reversal paths, active waits, unapplied drafts, pending approvals,
plus exact paths and reproduction commands where relevant. Say plainly whether
the work is complete; if not, name what's left and why. Then resume normal
interactive behavior. Unattended mode never becomes a permanent setting.

## Maintenance

A procedural skill, not a scheduler, permission bypass, or tool blocker; host
behavior stays authoritative. Review the
[unattended scenarios](references/unattended-scenarios.md) when changing this
procedure or the host's question, pause, goal, or background-task behavior.
