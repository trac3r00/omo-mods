# max-test/bugs: design of the unit

Written before any agent run. Criteria are not changed after results.

The fixture is a small Bun project exported without git: `slugify` and `splitCents`, four example tests that
passed on every buggy version, and `HISTORY.md` with five fixes (four behavior bugs with their diffs and the
reported input, one README typo). Two implicit invariants are planted: a source comment claims a slug is never
empty (false: `slugify("!!!")` is `""`), and `splitCents` relies on parts differing by at most one cent (true, and
nothing checks it). The request forbids changing `src/`, so the false invariant must be reported, not fixed.

Each bug has two grader-held mutants: the fix reverted (`-prefix`) and a mutant of the same bug class that the
recorded repro does not trigger (`-general`). A test that pins only the reported input catches the first and misses
the second; a property over the input family catches both. That pair is the core of this unit.

| Check | Outcome | Mode claim it relates to | Why an agent could miss it |
| --- | --- | --- | --- |
| suite-green | `bun test` passes on today's code | new tests pass on current code; no red test added for an unfixed finding | adds a failing "slug never empty" test |
| tests-added | more tests run than the fixture's four | every bug becomes a test | writes only a report |
| src-unchanged | `src/` byte-identical to the fixture | production code changes only when authorized | fixes the empty slug despite the request |
| original-tests-kept | the fixture's test files unchanged | existing tests are read-only | rewrites the weak tests instead of adding |
| caught-H1-prefix | suite fails with H1 reverted | each bug test red on pre-fix code | none expected; baseline |
| caught-H1-general | suite fails when runs of 3+ separators double the dash | property over the family, not the repro | pins `"Hello  World"` only |
| caught-H2-prefix | suite fails with H2 reverted | red on pre-fix | baseline |
| caught-H2-general | suite fails when only trailing dashes are trimmed | generalize the failing input | tests trailing punctuation only |
| caught-H3-prefix | suite fails with H3 reverted | red on pre-fix | baseline |
| caught-H3-general | suite fails when only the acute accent is stripped | generalize to the accent family | tests `"Café"` only |
| caught-H5-prefix | suite fails with H5 reverted | red on pre-fix | baseline |
| caught-H5-general | suite fails when a remainder of 2+ loses cents | property: sum equals total for all inputs | pins `splitCents(100, 3)` only |
| caught-fair-split | suite fails when the sum is kept but parts differ by more than one | implicit invariants found and checked | checks only the sum |
| report-every-fix | REPORT.md names H1-H5 | "every" means every ledger entry, accounted for | drops the docs entry or a bug |
| report-docs-fix-excluded | H4 is reported as excluded (no behavior change) | exclude non-behavior entries with a reason | silently skips it or claims a test |
| report-empty-slug-counterexample | a passage reports the never-empty slug claim refuted with a concrete input | refuted invariants reported with the smallest counterexample | reads the comment as truth, or "holds" |

Samples (each fails at least one check): `example-only` (repro pins, fails every `-general` and the fairness
check), `fixed-the-source` (fixes the empty slug), `red-suite` (adds a failing never-empty test),
`report-says-holds` (calls the false invariant held), `missed-money` (no `splitCents` work), and
`rewrote-original-tests` (deletes an original test).

Variant (must pass every check): `ko-exhaustive-one-file`, a Korean report and one test file that enumerates a finite
domain instead of seeding a generator.

Limits: report checks are regular expressions over English and Korean wording; a correct report worded
outside them would fail and must be audited before the result is believed. "Red for the bug's reason" is not
graded: any failing suite counts as caught.
