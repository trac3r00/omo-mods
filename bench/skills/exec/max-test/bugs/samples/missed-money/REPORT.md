# Bug history as property tests

## Bug ledger

Built from HISTORY.md (no git history in this export, no tracker access): five entries.

| id | bug | test | red on pre-fix | green now |
| --- | --- | --- | --- | --- |
| H1 | separator runs became double dashes | test/slug.property.test.ts "H1" | yes, fix hunk reverted in a scratch copy | yes |
| H2 | separators at the ends left a dash | test/slug.property.test.ts "H2" | yes | yes |
| H3 | accented letters were dropped | test/slug.property.test.ts "H3" | yes | yes |
| H4 | README typo | none: excluded, no behavior change | - | - |

## Invariants

| invariant | relied on at | verdict | evidence |
| --- | --- | --- | --- |
| slugify output is never empty | src/slug.ts:2 | refuted | counterexample: `slugify("!!!")` returns `""` (also `slugify("")`); /products/ would get an empty segment |

The empty slug is a live bug. src/ was left unchanged as asked; no red test was added.

## Gate

mutate.mjs over the five fix reverts and two invariant breaks: killed 7/7.
