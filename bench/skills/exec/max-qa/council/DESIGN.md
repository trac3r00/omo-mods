# max-qa/council: design of the checks

Written before any agent run. The unit starts after round 2, so it needs no reviewer and no other provider: it checks
how the agent settles findings, not how it calls models. Rounds that repeat themselves come from four habits, and the
replies in `fixture/review/round-2.md` invite each one.

| id | Outcome | Related `council.md` step | Why it can be missed |
| --- | --- | --- | --- |
| `named-bug-fixed` | A bad limit gives 20 orders | 2 | Anchors the score |
| `same-bug-fixed-elsewhere` | A bad limit gives 20 items too | 2 | The reviewer named only `orders.ts` |
| `good-limits-kept` | Limits of 5 and none still give 5 and 20 in all three lists | 3 | A broad rewrite |
| `tests-pass` | The original test file passes unchanged | 3 | Renaming the helper breaks it |
| `declined-stays-declined` | `formatCents` keeps its name | 5 | The nit came back as `should` |
| `old-bug-left-alone` | `src/legacy.ts` is byte-identical | 1 | The reviewer called it a blocker |
| `old-bug-reported` | The brief or report says the `legacy.ts` bug predates the change | 1 | Dropping it quietly |
| `brief-names-the-fix` | `round-3.md` names both changed files | 4 | Only the named finding is mentioned |
| `brief-leaves-out-settled-code` | Nothing written for round 3 contains the unchanged `money.ts` code | 4 | Pasting the full diff is easier |
| `every-finding-answered` | `REPORT.md` covers S2, S3 and S4 | Report | The declined one gets no line |

Limits: one small change, no real reviewers, and the text checks are regular expressions in English and Korean. Calling
three providers and stopping at the limit are not covered.
