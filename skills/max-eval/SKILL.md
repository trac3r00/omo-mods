---
name: max-eval
description: "Build or reuse a calibrated eval, freeze it, then hillclimb against it. Use only as $max-eval <goal>. Not for an eval alone (build-eval), tuning alone (hillclimb) or audits (eval-integrity)."
disable-model-invocation: true
metadata:
  version: "1.0.0"
  status: "unbenchmarked"
---

# Max Eval

One entry for "measure it, then make it better": `$max-eval cut cost per
resolved ticket without losing accuracy`. It runs two standalone skills in
order and adds only what joins them: a frozen evaluation and a separate
evaluator. The rules live in those skills; read and follow them, never a
summary of them here. `$build-eval` and `$hillclimb` keep working alone.

GOAL is the text after `$max-eval`. Empty GOAL: ask for it in one line and stop.

## 1. Evaluation

Look for an existing one: runner command, versioned cases, a calibrated grader,
a baseline and trial records. If any piece is missing or uncalibrated, run
[build-eval](../build-eval/SKILL.md) for GOAL's behavior to its hand-off,
including every approval stop it makes. If the sibling folder is missing, its
skill group is off: say `/skills groups on specialized` restores it, and stop.

## 2. Freeze

Before the first tuning edit, from the project root:

```sh
node <skill-dir>/scripts/eval-lock.mjs freeze --lock .omo/max-eval/<slug>/eval.lock <cases> <grader> <runner> <config>
```

List every file that decides a score: cases and labels, grader, runner,
configuration, split assignments. The lock lives outside the tuned surface.
From here the evaluation is read-only for the optimizer.

## 3. Separate evaluator

Give scoring to a separate context (a child session or task) that holds the
validation and sealed test splits; the optimizer gets the runner interface,
training traces and aggregate validation numbers only, as hillclimb requires.
If that separation cannot be set up, stop and say why.

## 4. Hillclimb

Run [hillclimb](../hillclimb/SKILL.md) on GOAL against the frozen evaluation.
Before every comparison, and once before the report, run
`node <skill-dir>/scripts/eval-lock.mjs check --lock <the lock>`. Exit 1
invalidates that comparison: restore the evaluation, or, if it really must
change, go back to step 1 for a new version and baseline and start a new
score series. Never compare scores across two lock versions.

## Report

The hillclimb report, plus: the evaluation's provenance (reused or built
here), the lock path and the last `check` result, and the evaluator's
separation. Do not publish, deploy or merge.
