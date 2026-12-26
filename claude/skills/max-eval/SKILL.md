---
name: max-eval
description: "Build an evaluation or improve a measured outcome, with frozen cases, a locked grader and a budget. Modes build and tune. Not for auditing someone else's results."
disable-model-invocation: true
metadata:
  version: "1.3.0"
  status: "Offline replay and lock tested; agent performance unbenchmarked"
  source: "https://claude.dev/blog/automating-eval-design-and-hillclimbing/"
---

# Max Eval

Start with the outcome the user wants measured. For “resolve more support
tickets”, find how the system records a resolution. More replies could mean
more retries. Agree on the metric, direction, smallest useful gain, critical
failures and budget before running trials. If the goal is missing, ask and stop.

## Choose the stopping point

Invoke as `/mods:max-eval [build|tune] <goal>`.

| Request | Action |
| --- | --- |
| `build <task>` or measurement only | Follow [build](references/build.md) through the measured baseline. Leave the product unchanged. |
| `tune <goal>` | Use [tune](references/tune.md) only with a calibrated evaluation. If a prerequisite is missing, name it and stop. |
| `<improvement goal>` | Reuse a suitable evaluation or build one first. Then tune within the agreed limits. |

An evaluation is reusable when its runner command, versioned cases, calibrated
grader, configuration, baseline and trial records still measure this goal.
Have the evaluator verify those artifacts without exposing answers. A change
in metric, population or scoring starts a new baseline. Never compare across
versions. An audit alone is a claim check: `/mods:max-qa anti-bs`, with the
eval checks in [embedded-playbooks.md](../max-build/references/embedded-playbooks.md)
section 4.

When the candidate is instruction text (a skill, rules, CLAUDE.md or AGENTS.md),
include an arm without it. Extra text can lower scores, so a kept rule
must beat its absence.

For a new evaluation, stop separately for the user's **input review** and
**grader review**. Show the current offline artifact at each stop. Revisions
invalidate the affected approval. Before any model run, including calibration,
show the trial count, judge calls, estimated time and cost. Stay within the
approved budget. Explicit invocation alone does not approve spending.

## Separate evaluation from optimization

Before viewing cases, assign the evaluator a separate context and protected
workspace. It owns the raw cases, labels, grading, split assignments and
trial records. The subject receives one task input at a time. The optimizer
receives only the runner interface, training traces and aggregate validation
results. A second agent with the same unrestricted workspace is not isolation:
an `Agent` call has a fresh context but can still read every file you can. Keep
the protected workspace where the optimizer's sandbox or permission rules deny
reads, or run the evaluator under another account or machine. If neither is
possible, stop before tuning and say so.

For tuning, prepare the [comparison protocol](references/protocol.md) and
[grouped splits](references/tune.md#fix-the-rules-before-the-first-edit)
before freezing the baseline. Cases the optimizer already saw belong in
training. If no clean validation groups remain, stop for fresh cases.
Never use the final test to choose a candidate.

## Freeze the evaluation

The evaluator runs [eval-lock.mjs](scripts/eval-lock.mjs) with Node.js 24+
from the same evaluation root each time.
Replace the example paths with the actual scoring inputs, including labels,
seeds, aggregation rules and split assignments. Use closed input directories
so newly added cases count. Keep candidate files and run outputs elsewhere.

```sh
node "${CLAUDE_SKILL_DIR}/scripts/eval-lock.mjs" freeze --lock locks/v1.json cases labels grader runner protocol.json
node "${CLAUDE_SKILL_DIR}/scripts/eval-lock.mjs" check --lock locks/v1.json
```

Freeze once per version, after approvals and before baseline trials. For an
existing lock, check it rather than replacing it. Without a trusted lock,
freeze the reviewed inputs and remeasure the unchanged baseline. Never
attribute old measurements to a newly created lock.

Check before and after each comparison and before reporting. Exit 0 means
the listed files match, not that the evaluation is fair. Exit 1 identifies
added, missing or changed files. Exit 2 means the check could not run reliably.
On either failure discard the affected comparison. Restore the reviewed inputs
and rerun, or start a new version. The lock detects drift, not tampering by
someone who can rewrite it. Keep it under evaluator control.

## Gate each tuning batch

The evaluator starts with an empty `trials.jsonl` in a fresh run directory.
Run [evaluate.mjs](scripts/evaluate.mjs) before the first batch and after
each complete batch. It reads local files, makes no model calls and prints
the JSON report. Keep the original ledger and each report with the evaluator.

```sh
node "${CLAUDE_SKILL_DIR}/scripts/evaluate.mjs" --lock locks/v1.json --protocol protocol.json --trials trials.jsonl
```

Proceed only with a stage listed in `next` with `allowed: true` and within
the user's approval. Stage 0 measures baseline noise. Numbered stages compare
one candidate against the last accepted version. `test` is the one final
confirmation, not another optimization round. Use the runner's own limits
to enforce the quoted maximum cost and time. Stop if it cannot bound them.

## Decide and report

For each [hypothesis](references/tune.md#one-round-one-hypothesis), use the
reported `decision` and `selected` version, not the process exit code or a
single average. On `invalid`, fix the evidence, not the threshold. If a test
fails, restore the original. Without `confirmed: true`, label tuning results
exploratory and recommend against merging.

Return the baseline or tuning report with the exact rerun command, artifact
paths, evaluation version, final lock result, isolation limits and spend.
Distinguish a blocked run from a measured loss. Do not publish, merge or deploy.
