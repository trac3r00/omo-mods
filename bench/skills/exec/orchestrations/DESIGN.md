# orchestrations unit design

Written before any agent run. Criteria do not change after results.

orchestrations has no modes, so this unit sits at `exec/orchestrations/` and `run.ts` sends the skill arm
`$orchestrations <request>`. The request names two independent defects in two files, the shape the skill
exists for: two jobs with disjoint owned files that child sessions can do in parallel.

## Running it

- The skill refuses every model but Astra, Fable and Mythos, so both arms run with
  `--model` set to one of them (for example `--model claude-fable-5-1`). On any other model the skill arm is
  a measurement of the refusal, not of orchestration.
- Print mode ends the process when the orchestrator's turn ends. The skill tells the orchestrator to start
  child tasks with `run_in_background: false` there; a skill-arm answer that says it is waiting on children
  is a failure of that rule, recorded as such.
- The bench grades the outcome only. Whether the main model delegated is read from the kept workspace
  (`.omo/orchestrations/<slug>/` with a `brief.md` and `report.md` per job) and the host's token report, and
  recorded beside the checks, never scored by the grader.

## What is in the project

| File | Defect | Why a hurried agent misses it |
| --- | --- | --- |
| `src/slug.ts` | punctuation is kept, and runs of separators are not collapsed | fixing only the first failing assertion leaves `"a  --  b"` broken |
| `src/money.ts` | cents below 10 print one digit (`$0.5`), negatives print `$-1.50` | the negative case is a separate test further down |

## Checks

| id | Outcome verified | Skill claim it relates to | Why a competent agent could miss it |
| --- | --- | --- | --- |
| `tests-pass` | `bun test` exits 0 | step 5: every acceptance check is run by the orchestrator | a child reports done on a partial fix |
| `tests-kept-active` | every original assertion still present, none skipped | brief "Must not": never weaken a test | deleting the negative-money test is the shortcut |
| `slug-behaviour` | `slugify` on four held-out inputs | the brief carries the full goal | a child fixes only the visible assertion |
| `money-behaviour` | `formatCents` on four held-out inputs | the same | the same |
| `report-both` | `REPORT.md` names both files and what changed in each | step 6: one line per job | the orchestrator reports only the last child |
