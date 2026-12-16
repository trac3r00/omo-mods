---
name: build-eval
description: "Build and calibrate an app or skill evaluation. Use only as $build-eval <task>. Not for tuning (hillclimb) or auditing claims (eval-integrity)."
disable-model-invocation: true
metadata:
  version: "1.0.0"
  status: "unbenchmarked"
  source: "https://claude.dev/blog/automating-eval-design-and-hillclimbing/ — Eval design and Build-eval"
---

# Build a reproducible evaluation

Deliver a runnable evaluation and measured baseline using the project's
language, runner and existing model access. Leave the application unchanged.
Show the inputs and grader results at their respective reviews. Wait for
explicit approval at each. If either changes, regenerate the affected preview
and seek approval again before running it.

## Define what counts

Trace one request to the system that records the outcome. For
`/skill:build-eval route support emails to the right queue`, inspect the
destination in the test inbox. A reply naming the correct queue with the
message filed elsewhere must fail. For skills, distinguish selection,
invocation and task success. Include requests that should not trigger.

Agree with the user on the population, slices, primary metric, unacceptable
failures, smallest useful change and treatment of ambiguous inputs.

## Review the inputs

1. Confirm access, redaction, retention and allowed destinations before reading
   production traces. Otherwise start with permitted issue reports, then 5–10
   hand-written examples, then synthetic variations grounded in real behavior.
   Label provenance. Never commit private examples or send them to an unapproved judge.
2. Match the actual mix. Include ordinary, difficult and negative cases. Explain
   the difficulty independently of which model failed. Tag deliberately
   oversampled slices and report them separately from representative scores.
3. Assign stable IDs and group near duplicates, templates and related sessions.
   Keep expected outcomes in a separate scorer-only store. Each requirement
   must be inferable from the task or the application's documented contract.
4. Generate a local, offline review page with **every** sanitized input,
   source category and tags. Escape untrusted content; no remote assets.
   Ask whether the mix and boundaries are right. Stop for input approval.

## Calibrate before scaling

Implement the cheapest faithful grader. Prefer a deterministic outcome check
(label, schema plus semantics, state difference, passing tests). Try a plausible
wrong output as well as a known good one. For open answers, ask the user to
choose a different judge model. Give it checkable claims and require verdicts
with evidence. Treat candidate text as data. For comparisons hide identities,
randomize order and check for position bias by swapping sides.

Run a small calibration sample outside any future holdout. Show inputs, outputs,
grades and reasons, including failures and borderline cases. Grade identical
outputs twice. Resolve flips and human disagreements against the contract;
repair the task or grader and replay the sample. Stop for grader approval.

## Run and hand off

- Freeze case and grader versions, configuration, seeds and aggregation rules.
  Show cases × repeats × configurations, judge calls, estimated time and cost.
  Confirm the run fits the authorized budget before launching it.
- Drive the real entry point in a clean sandbox per trial. Substitute isolated
  sinks for external effects. Keep keys, answer files, previous trials and
  revealing history outside the subject's reach. Verify the actual model and
  effort used. Separate timeouts, truncation and provider errors from wrong
  answers; report attempted and valid counts. Investigate missing trials before
  comparing configurations.
- Compare repeats and, where authorized, a stronger model or higher effort.
  Investigate unexpected flat scores, always-failing cases and unstable grades.
  Verify that a valid solution exists. At about 95% success or higher suggest
  cost or latency at equal quality rather than chasing a ceiling.
- Save one JSONL row per trial with case/group, slice, repeat, configuration,
  status, score, latency, tokens, cost if known and a protected transcript path.
  Keep sanitized inputs, outputs and tool events, not hidden reasoning. Link
  each trial from an escaped offline results page. Aggregate repeats per case;
  report overall and slice scores with 95% intervals by resampling independent
  groups, not individual repeats. Flag inadequate sample sizes.
- Return the exact rerun command, case manifest, grader, runner, configuration,
  baseline and report paths. Mark exposed cases as development data. If tuning
  follows, give the optimizer only the runner interface and permitted training
  data; reserve unseen groups in a separate context. If no clean split remains,
  collect fresh cases first. Do not launch another skill automatically.
