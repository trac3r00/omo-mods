# Improve one measurable behavior

Find the existing evaluation's runner command, versioned cases, grader,
baseline configuration and trial records. If anything is missing or the grader
is uncalibrated, identify the gap and stop. Keep the scoring rule fixed.

For `/skill:max-eval tune reduce cost per resolved ticket without losing accuracy`,
check how the evaluator counts a resolution and charges retries. Dropping
expensive failures from the numerator can make a worse system look cheaper.
Use the same accounting for the baseline and every candidate.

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
3. Have a separate evaluator reuse the frozen split or, for a new evaluation,
   randomly split by independent group with a recorded seed, preserving the
   task mix. Keep previously inspected cases in training.
   Freeze assignments across rounds. Only the evaluator may read validation
   inputs and labels; the subject receives just its current input, never keys,
   grader, prior traces or answer-bearing files. The optimizer sees training
   traces and aggregate validation metrics only. If isolation fails, stop.
   Repeated validation guides selection: reserve a fresh, sealed final test
   for an independent claim. Without one, label results exploratory.
4. [Check the lock](../SKILL.md#freeze-the-evaluation) and run stage 0 of the
   [protocol](protocol.md) on the unchanged baseline in clean trials. Check
   actual settings, grader stability and infrastructure failures. If noise
   blocks the run, propose more independent groups or repeats within budget.
   Changing the design starts a new version.

## One round, one hypothesis

Group training errors by the first wrong decision. A missing tool result and
a correct result ignored by the model call for different changes. Estimate
how much fixing the largest group could move the metric. Predict the gain and
change one thing against the current best. Fix the shared cause, never paste
examples, answers or benchmark-specific paths into the product. For cost,
try fewer instructions, cache reuse or lower effort separately.

Balance order and cache conditions across matched trials. Change only the
intended variable. Have the evaluator [replay the ledger](protocol.md)
and return the aggregate decision. A training gain with flat validation
suggests overfitting. Do not inspect hidden failures or override a discard.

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
