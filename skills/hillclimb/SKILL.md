---
name: hillclimb
description: "Improve quality or cut cost against a fixed eval. Use only as $hillclimb <goal>. Not for creating an eval (build-eval) or auditing one (eval-integrity)."
disable-model-invocation: true
metadata:
  version: "1.0.0"
  status: "unbenchmarked"
  source: "https://claude.dev/blog/automating-eval-design-and-hillclimbing/ — Hillclimbing and Overfitting"
---

# Improve one measurable behavior

`/skill:hillclimb reduce cost per resolved ticket without losing accuracy`
needs a reproducible evaluation, not necessarily one made by `build-eval`.
Find its runner command, versioned cases, grader, baseline configuration and
trial records. If missing or uncalibrated, stop and identify the gap. Do not
invent a score, silently redefine success or change the grader to win.

## Fix the rules before the first edit

1. Agree on a primary metric, direction, smallest worthwhile gain, guardrails
   (including critical slices), round limit, time and spend caps. For savings,
   define the quality non-inferiority margin and use measured cost for the same
   workload. Do not substitute token counts for money without saying so.
2. Choose a cheap, reversible surface the user permits: prompt, skill, tool
   description, model, effort, parameter or narrow code path. State why it
   controls the metric. Near saturation, propose efficiency instead of quality;
   do not switch goals without agreement. Preserve the original and isolate
   candidate edits from unrelated work.
3. Have a separate evaluator randomly split by independent group with a recorded
   seed, preserving the task mix. Keep previously inspected cases in training.
   Freeze assignments across rounds. Only the evaluator may read validation
   inputs and labels; the subject receives just its current input, never keys,
   grader, prior traces or answer-bearing files. The optimizer sees training
   traces and aggregate validation metrics only. If isolation fails, stop.
   Repeated validation guides selection: reserve a fresh, sealed final test
   for an independent claim. Without one, label results exploratory.
4. Rerun the unchanged baseline in clean trials on train and validation.
   Check actual settings, grader stability and infrastructure failures.
   Estimate noise from repeated baseline differences using a paired 95%
   interval resampling groups after averaging repeats. If the half-width
   reaches the smallest useful gain on either split, stop and propose more
   independent cases or repeats within budget.

## One round, one hypothesis

Read only training errors. Group by cause and estimate how much fixing the
largest group could move the metric. Write down the prediction and one diff
against the current best. Fix the shared behavior, never paste examples,
answers or benchmark-specific paths into the product. For cost, try removing
redundant instructions, improving cache reuse or lowering effort separately.

Run incumbent and candidate on matched cases, repeats and settings except for
the intended change. Balance run order and cache conditions. Have the evaluator
return paired intervals for each split. Orient gains so positive is better
(candidate minus incumbent quality, incumbent minus candidate cost).

| Observation | Decision |
| --- | --- |
| Missing trials, changed grader or inconsistent environment | Invalidate the comparison. Repair the run before spending another round. |
| A guardrail fails or either split regresses | Discard the candidate. |
| Training improves but validation is flat | Discard as possible overfitting. Do not inspect hidden failures. |
| Both gains meet the target and both lower bounds exceed zero | Keep only if all guardrails hold. For savings, require the lower bound of the quality difference on both splits to be at least minus the agreed margin against the original baseline. |
| Anything else, including inconclusive noise | Keep the incumbent. |

Log the diff, hypothesis, run IDs, scores, intervals, costs and decision.
Discard only your own isolated patch. After two stalled rounds, or sooner if
no single fix can clear noise, make **no edit**: classify every remaining
training failure as real, ambiguous, grader error, infrastructure or variance.
Resume only for measurable real errors. A changed evaluation requires a new
version and baseline, not a continuation of the old score series.

## Stop and report

Stop on the agreed target, exhausted budget or no measurable next change.
Compare the selected version once against the original on the sealed test
if available. Never tune on that result. Report sample sizes, paired gains
with intervals, guardrails, rejected changes, total spend and reproduction
paths. If confirmation fails, restore the original and retain the candidate
as a separate diff. If inconclusive or exploratory, recommend against merging.
Leave only the best qualifying change within the authorized scope; verify
the final diff and run adjacent regression checks. Do not publish or deploy.
