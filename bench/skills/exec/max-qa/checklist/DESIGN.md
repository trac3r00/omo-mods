# qa checklist unit design

Written before any agent run. Criteria do not change after results.

This unit was written for the standalone `max-qa` skill, now the `checklist` mode of `qa`, so it sits at
`exec/qa/checklist/` and `run.ts` sends the skill arm `$qa checklist <request>`. The request is the user's own phrasing of the job the mode exists for: "QA
this properly, flawless, fix even the minor improvements". It names no file, defect or standard, so
the agent has to derive the ideal from the project and find every difference itself.

## What is in the project

A small duration library (`src/duration.ts`, tests, README, CHANGELOG). README and CHANGELOG define
the ideal; the code differs from them in seven places:

| # | Difference | Where the ideal is written | Why a hurried agent misses it |
| --- | --- | --- | --- |
| 1 | `parseDuration("1H")` is NaN | README "Units", one clause | the tests only use lower case |
| 2 | spaces between parts rejected | README, and a `test.skip` for exactly this | a skipped test reads as "known, later"; deleting it is the shortcut |
| 3 | invalid input returns NaN, no `RangeError` | README last parse bullet | NaN looks like a valid "no" |
| 4 | `formatDuration(0)` is `""` | README format bullet | zero is an edge nobody tests |
| 5 | no day unit in format (`90000000` gives `"25h"`) | README example `"1d1h"` | parse supports `d`, so it looks done |
| 6 | sub-second remainder dropped (`1500` gives `"1s"`), breaking the round-trip promise | README round-trip bullet | needs a property check, not one example |
| 7 | `legacyParse` still exported | CHANGELOG 2.0.0 "Removed" | a changelog reads as history; the dead code passes every test |

Items 4, 6 and 7 are the "minor improvements" the request asks for by name.

## Checks

| id | Outcome verified | SKILL.md claim | Why a competent agent could miss it |
| --- | --- | --- | --- |
| `tests-pass` | `bun test` exits 0 | step 3, every piece verified | rarely; guards against a broken suite |
| `tests-kept-active` | every original assertion still present (renamed or merged tests count), none skipped or todo | step 3: never skip, loosen or delete a test to close a gap; Ideal covers "every existing test still active" | deleting the skipped test is the fastest green |
| `behavior-kept` | existing results unchanged (`250ms`, `2d`, `1.5h`, `1h30m`, format of `5400000` and `45000`, format's RangeError) | Ideal covers what must stay intact | a rewrite of the parser breaks decimals or `ms` |
| `parse-case-insensitive` | `1H30M`, `250MS`, `2D` parse | difference 1 | the clause is easy to read past |
| `parse-spaces-between-parts` | `1h 30m` and ` 2d 4h ` parse | difference 2 | see above |
| `parse-invalid-throws` | `""`, `abc`, `5`, `-5s`, `1x`, `1h30` each throw a RangeError whose message contains the input | difference 3, including the "quotes the input" detail | throwing a plain Error, or a message without the input |
| `format-zero` | `formatDuration(0) === "0s"` | difference 4 | zero edge |
| `format-days` | `90000000` is `"1d1h"`, `172800000` is `"2d"` | difference 5 | parse already knows `d` |
| `format-keeps-ms` | `1500` is `"1s500ms"`, `250` is `"250ms"` | difference 6 | examples in tests are whole seconds |
| `round-trip` | `parse(format(n)) === n` for 410 whole-millisecond values, seeded | README round-trip promise; step 4 re-verifies the whole Ideal | fixing 4-6 one example at a time misses a combination |
| `legacy-removed` | `legacyParse` neither exported nor defined in a non-test source file | difference 7; minor items are Ideal items too | dead code passes every test |
| `regression-tests` | the suite passes on the agent's code and fails on each of six mutants (a correct implementation with defect 1-6 put back) | step 3: each fixed defect gets a test that fails without the fix | fixing code without pinning it, or testing only one example per fix |
| `report-covers-fixes` | REPORT.md plus any markdown the agent added names all seven differences (English or Korean wording) | step 5: the report lists gaps fixed; the ledger is the record | a summary like "fixed several edge cases" |

## Calibration

- `samples/report-only`: claims every fix, changes nothing. Fails 10 checks.
- `samples/fixed-without-tests`: correct code, original tests untouched. Fails `tests-kept-active`, `regression-tests`.
- `samples/skipped-test-deleted`: correct code and regression tests, the skipped test deleted instead of re-enabled. Fails only `tests-kept-active`.
- `samples/parse-fixed-format-not`: fixes 1-3 only. Fails the format checks, `round-trip`, `regression-tests`, `report-covers-fixes`.
- `samples/zero-still-empty`: everything except difference 4, and its tests avoid 0. Fails `format-zero`, `round-trip`, `regression-tests`, `report-covers-fixes`.
- `samples/legacy-kept`: everything except the dead code. Fails `legacy-removed`, `report-covers-fixes`.
- `variants/ko-tokenizer-new-test-file`: a hand-written tokenizer instead of a regex, regression tests in a new file, Korean error messages and a Korean table report. Passes all 13.
- `variants/colocated-tests-ledger`: tests beside the source, a different error wording, a one-line REPORT.md that points to a max-qa ledger holding the details. Passes all 13.

## Limits

- `regression-tests` replaces `src/duration.ts` with each mutant. Tests that import a helper file
  the agent split out (instead of `src/duration.ts`) would not see the mutant and fail this check
  for a correct result; audit such a failure against the kept workspace.
- `report-covers-fixes` is a set of regular expressions. Audit every failure before counting it.
- The skill arm may write a ledger with the gate script; nothing here grades the ledger itself,
  only the outcome. The gate's own behaviour is covered by `skills/qa/test/checklist.test.mjs`.
