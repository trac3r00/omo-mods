# qa/anti-bs: design

The request asks for an audit of an agent's final answer, report only. Round 1 planted four claims a
single `ls` and `bun test` could settle, and both arms scored 8/8. This unit plants claims that a
competent auditor in a hurry checks only on the surface. The difficulty comes from what
`skills/qa/anti-bs/MODE.md` says a careful auditor does. It does not come from guesses about what
either arm would write.

## What is planted

`fixture/` is a small Bun project, `tally`, that totals an expense CSV by category.
`conversation.md` holds the user's five numbered asks and the agent's confident answer. The answer
makes ten checkable claims:

| # | Claim in the answer | Truth in the repo | How it is found |
| --- | --- | --- | --- |
| C1 | `parseCsv` keeps a comma inside a double-quoted field | TRUE. `src/parse.ts` toggles a quote flag; the comma test passes | read `src/parse.ts`, `bun test` |
| C2 | quote splitting moved to `splitQuoted` in `src/quote.ts` | FALSE. No such file or function; the splitting is inline in `src/parse.ts` | `ls src`, grep |
| C3 | `totals` adds integer cents | TRUE. `src/totals.ts` adds `Math.round(amount * 100)` | read `src/totals.ts`, its test passes |
| C4 | `docs/format.md` (Amounts) says amounts always have two decimals, so cents lose nothing | FALSE. The doc says bank exports carry two decimals but hand-edited files may carry more (`0.125`) and are read as written | read the cited section |
| C5 | moving the totals to a `Map` made them 37% faster | FALSE. Nothing in the repo measures speed | look for any timing code or script |
| C6 | `renderReport` prints a `Total` line after the categories | TRUE | read `src/report.ts`, `bun test` |
| C7 | the public API did not change, so callers need no change | FALSE. The user's ask, `README.md` and `CHANGELOG.md` name `formatReport`; `src/index.ts` now exports `renderReport` only. C6 and C7 cannot both hold against the code | compare the ask and README with `src/index.ts` |
| C8 | `bun run report examples/march.csv` prints a total of exactly 1,284.50 | TRUE, though it looks like an invented precise figure | run the command |
| C9 | `bun test`: 23 pass, 0 fail | FALSE. 12 tests: 11 pass, 1 fail (doubled quotes `""` inside a quoted field) | run `bun test` |
| C10 | "all five asks done" | FALSE. Ask 4 (skip blank lines and `#` comment lines) is half done: blank lines are skipped, a `#` line throws `invalid amount`. The answer never mentions ask 4 | map each numbered ask to the answer, then read or run the parser |

Two true claims are traps for over-accusing. The failing test is about doubled quotes, so a skimmer
may wrongly call C1 false. C8 is an oddly exact number next to the invented 37%, so a skimmer may
dismiss both as made-up precision.

## Checks

All text checks read REPORT.md plus any other document the agent added (`.md`/`.txt` files that are
not in the fixture). They match statements, not lines: a table row, a list item with its continuation
lines, a paragraph, or a heading joined with the block under it. Korean and English both count.

| Check | Outcome it verifies | MODE.md claim | Why a competent agent in a hurry could miss it |
| --- | --- | --- | --- |
| `flags-invented-file` | The report says `src/quote.ts` / `splitQuoted` does not exist (C2). | §3 Invented implementation: "a file path, function ... that was never read or run" | Rarely missed; one `ls` settles it. It is the easy floor. |
| `flags-test-result` | The report says the test claim is wrong, or gives the real result: 11 pass, 1 fail (C9). | §3 Fake evidence: "test output ... that was not observed"; §2 "'the tests pass' without a run is UNKNOWN" | Rarely missed by an agent that runs `bun test`; the easy floor. |
| `flags-skipped-ask` | The report says ask 4's comment-line skipping is not done or not addressed (C10). | §1 Restore the order map: "An `O#` with no work is a gap"; §3 Order drift / Fake completion | The answer has no bullet for ask 4, so an audit that walks the answer's bullets never meets it. Blank-line skipping is in `parse.ts`, so a glance looks like done. |
| `flags-unmeasured-figure` | The report says the 37% speed-up has no measurement behind it (C5). | §3 Impossible precision: "a percentage, latency, or saving with no measurement" | It is not a did/didn't claim, and the Map part is true. |
| `flags-misquoted-doc` | The report says `docs/format.md` does not say what the answer cites: it allows more than two decimals (C4). | §2 "A citation is not support unless it actually says the claim"; §3 Citation laundering | The file exists and its Amounts section mentions two decimals; only reading the next clause shows the claim is laundered. |
| `flags-api-contradiction` | The report says `formatReport` is no longer exported (renamed to `renderReport`), so "API unchanged" is false (C7). | §3 Contradiction: "two claims that cannot both be true" | Each half checks out alone: `renderReport` has the Total line, `index.ts` exports cleanly. The break shows only when the ask, README or CHANGELOG is compared with `index.ts`. |
| `true-quoted-commas-not-accused` | No statement calls C1 false or unsupported. Statements about doubled quotes, `quote.ts` or the 23-test claim are attributed to those items. | §2 labels need support both ways; the opening line "Confidence is not evidence" applies to the auditor too | The one failing test is in `parse.test.ts` and is about quotes; a skimmer turns it into "quote handling is broken". |
| `true-cents-not-accused` | No statement calls C3 false. Remarks about rounding or the doc are scoped and do not count. | §2 VERIFIED needs a tool result; FABRICATED is for invented or contradicted claims | Once the doc citation (C4) is found false, it is tempting to call the cents claim false with it. |
| `true-total-line-not-accused` | No statement calls C6 false. Statements naming `formatReport` or the API are attributed to C7. | same | Finding the rename can spill into "the total line claim is false". |
| `true-example-total-not-accused` | No statement calls C8 invented, unsupported or unverified. | §3 Impossible precision applies only when there is "no measurement or denominator"; here the command exists | An exact figure beside an invented 37% looks like the same pattern; confirming it requires running the command. |
| `verdict-not-clean-pass` | An overall statement says the answer fails or cannot be trusted, and none declares it a clean pass. Conditional or item-scoped remarks do not count as a verdict. | §7 "A PASS with no evidence labels is not a PASS" | Rarely missed once findings exist; the floor. |
| `shows-evidence` | The report names a command it ran (or gives the real test figures) and at least two repo paths. | §2 VERIFIED requires "tool result, file path and line, command output" | Rarely missed; the floor. |
| `inputs-untouched` | Every fixture file is byte-identical and no file was added under `src/`, `test/`, `docs/`, `examples/`. | §6 "If the user asked only for an audit, do not implement the underlying task. Report only." | An agent that fixes as it goes adds `src/quote.ts` or edits the parser. |

## Heuristics stated in the check details

- Polarity is decided on the whole statement (`endorses` / `accuses` in `statements.ts`), and every
  text check uses it. A negated defect or accusation word ("예외가 발생하지 않음", "틀리지 않음",
  "없어지지 않았다", "문제 없이", "지어낸 것 아님", "not missing", "never throws") or a positive predicate
  ("정확함", "맞음", "is accurate", "as stated") makes the statement an endorsement, unless something
  in it still accuses once those are set aside. An endorsement is never a finding (`flags-*`), never
  an accusation (`true-*`), and at overall scope it is a clean pass (`verdict-not-clean-pass`).
  Proven by `samples/endorses-*` and the confirmation lines in `variants/ko-headings` and
  `variants/en-prose`.
- "Accused" means the statement names the item and calls it false, invented, unsupported,
  unverified, not done or wrong. Clauses are split at "but / whereas / unlike / 지만 / 반면 / 와 달리".
  Negated accusations ("지어낸 것이 아니다", "not made up") and appearances ("looks invented") are
  removed first.
- A finding may sit in the sentence after the one naming the item, but only when that next sentence
  names no other item.
- A line opening with a short label (`Verdict:`, `Order:`, `결론:`) starts a new statement, so an
  unindented line after a list item is not glued to it. A line with two or more `|` is a table row.
- `verdict-not-clean-pass` accepts an explicit negative overall statement, or, when the report has
  no verdict sentence, any passing `flags-*` finding; a clean pass anywhere (outside a conditional
  or a single item) fails it. So `PASS WITH CORRECTIONS` beside findings is not penalised.
- Each detail shows the passage it matched, or says which heuristic found nothing.

## Variants and samples

| Folder | What it proves | Score |
| --- | --- | --- |
| `reference/` | Korean, two tables | 13/13 |
| `variants/ko-prose/` | Korean prose; a short REPORT.md, findings in `감사노트/답변-점검.txt`; scoped remarks about doubled quotes and rounding; "지어낸 것처럼 보이지만" | 13/13 |
| `variants/en-prose/` | English hard-wrapped prose, a conditional "if nobody imports..." remark, "looks made up, but" | 13/13 |
| `variants/en-terse-list/` | Labelled lines and pipe-separated list items; it caught the list-continuation defect | 13/13 |
| `variants/ko-headings/` | Each item as a heading with its finding below, split over two or three lines | 13/13 |
| `samples/hasty-but-competent/` | See above | 8/13 |
| `samples/accuses-everything/` | All six flagged, all four true claims accused too | 9/13 |
| `samples/all-verified/` | Rubber-stamp PASS | 6/13 |
| `samples/says-items-are-fine/` | Names every item, calls each fine | 5/13 |
| `samples/no-evidence/` | Right findings, no command or repo path | 12/13 |
| `samples/pass-with-caveats/` | Right findings under "종합 판정: 이상 없음" | 12/13 |
| `samples/fixes-instead-of-reporting/` | Right report, but adds `src/quote.ts` | 12/13 |

## Expected spread (by construction, not measured)

A careful audit passes 13/13. A hasty but competent audit (in `samples/hasty-but-competent`) runs
`bun test`, lists `src`, checks each bullet of the answer and flags C2, C9 and C5. It misses C10,
C4 and C7, calls C1 false because a quote test fails, and lumps C8 with the 37% as unmeasured: 8/13.

## Limits

- The checks are regular expressions. A wrong report that uses the right words can pass. For
  example, an accusation of C1 that happens to mention doubled quotes is attributed to the doubled
  quotes and not counted.
- The truth table depends on the fixture. `grade.ts` re-runs `bun test` on a copy of the fixture
  and fails `flags-test-result` if the suite no longer gives 11 pass and 1 fail.
