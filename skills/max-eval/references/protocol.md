# Evaluator protocol v1

Use this for tuning. The evaluator alone reads the files below. Keep them
outside the optimization workspace. The CLI validates supplied records; it
does not launch jobs, authorize spending, enforce OS isolation or attest
that a reported model actually ran.

## Before freezing

Record the agreed comparison in `protocol.json`. Example format:

```json
{
  "version": 1, "seed": 19, "repeats": 2,
  "original": "v1", "environment": "runner-3-grader-2",
  "metric": "cost", "minGain": 5, "margin": 0.01,
  "criticalSlices": ["urgent"],
  "budget": {
    "rounds": 3, "trials": 120, "cost": 12000, "ms": 120000,
    "perTrialCost": 100, "perTrialMs": 1000
  },
  "cases": [
    {"id":"a","group":"a","input":"Refund pending","slice":"urgent","split":"train","exposed":true},
    {"id":"b","group":"b","input":"Cancel renewal","slice":"urgent","split":"train","exposed":false},
    {"id":"c","group":"c","input":"Incorrect tax","slice":"urgent","split":"validation","exposed":false},
    {"id":"d","group":"d","input":"Duplicate charge","slice":"urgent","split":"validation","exposed":false}
  ]
}
```

Use a fixed integer seed and at least two repeats per arm. Identify immutable
configurations by revision or digest. `environment` identifies everything
held fixed across arms. Lock the actual runner, grader, settings, inputs,
labels and assignments with the protocol. Never include secrets.

- `score` maximizes mean quality in [0,1]. `cost` and `latencyMs` minimize
  means. `costPerSuccess` divides all costs by successes, requiring binary
  scores. Use measured integer cost units such as microdollars throughout.
  Zero means measured free, not unknown. Do not substitute tokens for cost.
- `minGain` is an absolute change in metric units, not a percentage.
  `margin` is the maximum quality loss versus the original, in score units.
  Score differences are rounded to 12 decimal places before comparison.
  Each critical slice must exist in every split. Use `[]` if none.
- `input` is the sanitized input, not its answer. Group related users,
  sessions, templates and near duplicates before the seeded split. The CLI
  rejects duplicate IDs, groups crossing splits, exposed holdouts and matching
  inputs in different groups after Unicode NFC and whitespace normalization.
  It cannot recognize semantic paraphrases. Review grouping independently.
- Include `train`, `validation` and optionally `test`. Use at least two
  independent groups per required population. That is a computational minimum,
  not an assurance of statistical power. Without `test`, no confirmed claim.
- Budgets cover this run, not previous calibration. Deduct earlier spend first.
  `ms` counts cumulative trial milliseconds, not wall-clock time. Enforce an
  agreed wall deadline separately. Reserve enough for final confirmation.

## Collect one batch

Run the [entry command](../SKILL.md#gate-each-tuning-batch) on the empty
ledger. Use its `lock` digest and `next` reservation. One evaluator owns the
append-only ledger. Never start concurrent batches against one reservation.
The reservation covers both arms, every eligible case and every repeat at
the per-trial maxima. Enforce those bounds in the runner, including judge
calls and retries. A preflight is not a payment cap.

Append one JSON object per trial to `trials.jsonl`:

```json
{"stage":0,"run":"trial-001","id":"a","arm":"left","repeat":0,"config":"v1","environment":"runner-3-grader-2","lock":"<digest>","status":"ok","score":1,"guardrail":true,"cost":83,"latencyMs":400,"tokens":209}
```

Use a unique `run` ID linked to a protected trace with actual settings.
`repeat` starts at 0. Use `status: "ok"` for a completed, scored trial
including a wrong answer. Record infrastructure errors with another status
and their actual usage. `guardrail` is the independent pass/fail result for
non-negotiable constraints. Record every attempt; never drop failed costs.

| Stage | Cases | Left / right |
| --- | --- | --- |
| `0` | train + validation | Original vs independent repeat of original |
| `1`, `2`, … | train + validation | Current incumbent vs candidate |
| `"test"` | sealed test only | Original vs selected incumbent, once |

Keep rows for each stage contiguous. Within a batch interleave arms and
balance order. Store outputs and reports outside frozen directories. Do not
reopen an exposed final split after a failed or interrupted confirmation.

## Interpret the JSON report

Exit 0 means a report was computed, not a win. Exit 1 invalidates evidence;
exit 2 indicates unreadable inputs or bad invocation. Neither permits a next
batch. Keep the failed ledger, account for its usage and correct the cause
before a separately budgeted rerun. Never truncate history to reset limits.

`rounds[].results` contains split and slice aggregates. The evaluator averages
matched repeats per case, resamples independent groups together across arms
4,000 times with the frozen seed, and reports percentile 95% intervals.
Cases have equal weight. Positive gain is better. An undefined ratio or too
few groups in a required population blocks selection.

- `ready`: baseline drift and interval half-width are below the target.
- `keep`: both development splits meet the target with lower bounds above
  zero. Critical slices cannot regress. The quality lower bound must clear
  the agreed floor against the **original**, including on critical slices.
- `discard`: retain the incumbent. Two consecutive discards stop tuning.
- `stop`: do not make another edit. Inspect the reasons and data sufficiency.
- A sealed comparison uses the same criteria on test alone. Only a passing
  confirmation sets `confirmed`. Failure selects the original.

Keep the protocol, ledger and lock digests with the report. Replaying the
same files gives the same numbers. Share aggregate results only, and suppress
small slices that could reveal individual cases. These intervals describe
the sampled groups, not a guarantee about future traffic.
