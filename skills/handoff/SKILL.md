---
name: handoff
description: "Continue an explicitly delegated OmO task while the user is away from the desk: resolve reversible choices, report pending decisions as plain text, and finish all authorized independent work. Not for browser handoff, transferring work to another person, or expanding permissions."
compatibility: "Instruction-only. Uses the host's existing task, goal, monitor, permission, and session controls."
metadata:
  version: "1.0.1"
  evaluation: "scenario-checked; not a runtime enforcement hook"
---

# Handoff

Keep OmO responsible for the user's existing objective while the user is away.
Do not turn ordinary engineering choices into a queue of questions. This skill
changes how the agent works and reports; it does not disable the host's approval
controls or grant new authority.

## Activate

Use when the user explicitly invokes this skill or delegates continuation while
away. Take the current task, latest corrections, accepted plan, and existing
authorizations as the scope. Do not invent another project if no objective exists.

State a short receipt in ordinary output, as plain text (never a `>` quote:
OmO draws quotes in the same grey as thinking, so they read as unfinished):

```text
Handoff active: I will finish [objective] within [scope]. I will choose
reversible defaults, record decisions here, and leave approval-only actions
pending while completing everything independent of them.
```

Do not ask the user to confirm this receipt. If no actionable objective exists,
state that plainly and do not start speculative work.

## Establish the working state

Inspect the existing plan, todo list, working changes, running jobs, and relevant
project instructions. Keep other agents' and the user's changes intact.

For work that spans turns, use the host's existing goal/task mechanism. Keep
one concise checkpoint in the project's existing work log, or
`.omo/handoff/current.md` when no work log exists. Record:

- objective and observable completion condition;
- in-scope changes and current user authorizations;
- protected files, live sessions, budgets, and explicit exclusions;
- completed work and evidence, not just intended steps;
- active jobs and their actual handles/resumption conditions;
- chosen defaults, reversible changes, and pending approval-only branches.

Do not overwrite another task's checkpoint. Do not include credentials or
private source material that the work log does not need.

## Keep work moving

For each uncertainty, choose the appropriate branch:

| Situation | Action while the user is away |
| --- | --- |
| Repository, documentation, tests, or memory can answer it | Inspect the evidence and proceed. |
| Reversible engineering choice within scope | Choose the option best supported by existing conventions, record the assumption and reversal path, and implement it. |
| Missing preference with a reasonable reversible default | Use the default; report it as a decision, not a question requiring a reply. |
| One dependency is unavailable | Finish all independent branches, preserve progress, and report that dependency precisely. |
| Existing job will produce the answer | Subscribe to its completion/state event, retain the handle, and work on independent tasks. Yield only when the event is the next needed input. |
| Action needs new authorization, identity, login, or irreversible user choice | Leave that action pending and continue everything that does not depend on it. |
| No independent work or observable resumption channel remains | Deliver the completed work and a precise blocker ledger; do not fabricate completion or keep an idle retry loop running. |

Do not invoke `AskUserQuestions`, `request_user_input`, or equivalent interactive
question tools for ordinary decisions during this mode. Write the decision or
pending item in plain text instead. A higher-priority mandatory permission
mechanism still applies; never bypass or auto-approve it.

An unattended handoff is not blanket authorization to publish, deploy, commit,
merge, purchase, send messages, change accounts, expose private notes, install
software, or stop somebody else's sessions. Use only authorizations already
present for the particular action and target. Where approval is already explicit,
do not ask for it again solely because the user is away.

Do not reassign consequential product or business decisions to an invented
stakeholder. For conflicting requirements, take the latest explicit instruction;
if the conflict cannot be resolved safely within scope, isolate that branch and
state the conflict in the pending ledger.

## Execute and verify

Keep scope, evidence, and the stop condition together. Reproduce reported bugs,
make the smallest correct change, and validate through the real entry point.
Mark tasks complete only when their checks support completion. Treat an unknown,
skipped, blocked, or stale check as such.

Use subagents only for independent work the host permits. Collect their results,
check their claims, and integrate their changes before calling the task complete.
Do not spawn a child merely to wait for a job.

Respect the user's pause, cancellation, runtime limits, and spending limits.
Handoff does not override `/pause`, disable a watchdog, resume a stopped session,
or authorize unlimited provider retries. For rate limits, outages, and failed
jobs, use the host's supported recovery mechanisms; do not silently switch to a
paid account or weaker model to keep activity going.

## Plain-text reporting

Use short, actionable statements rather than unattended questionnaires, written
as plain lines (not `>` quotes and not code blocks):

```text
Decision: used [choice] because [evidence]. Reversible by [step].
Pending approval: [exact action and target]. Not performed. Completed [independent work] instead.
External wait: [handle] resumes on [event]. Completed [other work] meanwhile.
Blocked branch: [failure and evidence]. Remaining dependency: [specific input or capability]. No independent work remains for this branch.
```

Avoid repeating the same pending question on every wake. Update the checkpoint
only when state changes. Never describe an unapproved action as already done.

## Finish or return control

Stop when the objective and its checks are satisfied, the user returns and
redirects the work, the user cancels/pauses it, or a real dependency prevents all
remaining work. Do not continue polishing after completion.

On return, give a compact ledger: changes completed, checks run, decisions made,
active waits, unapplied drafts, and pending approvals. Include exact paths and
reproduction commands where relevant. If work is fully complete, say so; if not,
name precisely what is left and why. Resume normal interactive behavior when
the user returns; do not make unattended mode a permanent global setting.

## Verification status and maintenance

This is a procedural skill, not a scheduler, permission bypass, or tool blocker.
Host behavior remains authoritative. Review the
[scenario checks](references/scenarios.md) when changing this procedure or the
host's question, pause, goal, or background-task behavior.
