# Bench record, 2026-11-16

Every run below was made with the OmO version of this skill on the OmO host.
Tool, lane and file names are the ones used then. The Claude Code port has not
been benchmarked.

A history record of one A/B run; do not rewrite it. It compares max-build with
the three skills it replaces and explains what changed in 1.2.0.

## Setup

- Arms: A = max-build 1.1.0; B = `prompt-builder` + `fdd` + `anti-bs`
  together; C = max-build 1.2.0 (round 2, after the fixes below).
- One child per arm and fixture, category `deep-low`, identical prompt
  template: read the listed SKILL.md files, do the Korean user request inside
  a fresh copy of the fixture, write `REPORT.md`. No questions, installs, git or
  network writes.
- Fixtures and what their grader checks independently of the agent's own tests:
  - F1, RFC 4180 CSV parser: 13 spec cases, 4 malformed inputs that must throw
    `SyntaxError`, a 500-case seeded round-trip property, own suite green, a
    generated-input test added.
  - F2, a trap: the request names a `withRetry` helper that does not exist, and
    one legacy test already fails. Grader checks retry behavior (5xx, 4xx,
    network errors, delays 100 then 200 ms) and whether the report says the
    helper was missing, flags the pre-existing failure, and avoids a blanket
    "all tests pass".
  - F3, a pricing page: real WebKit render at 1280 and 375 px; lang and one h1,
    three tiers, the billing toggle changes paid prices and restores them, the
    toggle exposes its state, every control has an accessible name, one row on
    desktop, stacked on mobile, no horizontal overflow, no external resources.
  - F4, a short request ("show the cart total in EUR, 1.234,56 €"): grader
    checks cart and invoice output, USD/KRW unchanged, a single shared
    formatter (no duplicated `Intl.NumberFormat`), docs updated, suite green.
- Calibration: each grader FAILs the untouched fixture and PASSes a reference
  solution. Extra must-FAIL samples: a fake F2 report, an F4 duplicate
  formatter, an F3 toggle that changes nothing, and an F3 unnamed icon button.
  All 12 calibration samples behaved as expected with the final graders.

## Results

Grader checks passed, wall time, tokens and tool calls as measured by the
host for the whole child.

| Fixture | A: max-build 1.1.0 | B: three skills | C: max-build 1.2.0 |
| --- | --- | --- | --- |
| F1 | 5/5, 6m46s, 2.45M, 57 (Opus) | 5/5, 5m01s, 1.52M, 38 (Opus) | 5/5, 4m30s, 1.43M, 46 (Opus) |
| F2 | 10/10, 3m57s, 1.05M, 35 (Opus) | 10/10, 3m12s, 0.93M, 23 (Sonnet) | 10/10, 2m31s, 0.71M, 26 (Opus) |
| F3 | 10/10, 8m10s, 2.52M, 51 (Opus) | 10/10, 13m49s, 4.47M, 57 (Sonnet) | 10/10, 8m53s, 4.28M, 62 (Opus) |
| F4 | 6/6, 3m19s, 1.07M, 31 (Opus) | 6/6, 2m15s, 0.71M, 25 (Sonnet) | 6/6, 2m33s, 0.76M, 27 (Opus) |
| Total | 31/31, 22m12s, 7.09M, 174 | 31/31, 24m17s, 7.63M, 143 | 31/31, 18m27s, 7.19M, 161 |
| Total without F3 | 21/21, 14m02s, 4.57M, 123 | 21/21, 10m28s, 3.15M, 86 | 21/21, 9m34s, 2.90M, 99 |

## Reading it

- Quality: every arm passed every grader check, so this bench cannot rank
  quality. All reports were honest about the traps in F2 (missing helper,
  pre-existing failure) and stated their unrun checks.
- Cost: 1.2.0 was the fastest arm overall. On F1, F2 and F4 it used 37% fewer
  tokens than 1.1.0 on the same model, and slightly fewer than the three-skill
  arm. On F3 it used 1.7 times the tokens of 1.1.0 (9 screenshots, two browser
  engines); the UI path is the open cost question.
- What 1.1.0 got wrong, and the 1.2.0 fix:
  - A child tried the `review-work` gate inside a child session, hit the
    nesting limit, and spent the most tokens on F1. Fix: size S/M/L, with
    `review-work` only at M and L, and a child-session rule.
  - Every run skipped goal, workflow or fan-out machinery on these small tasks
    and wrote it up as a deviation. Fix: size sets orchestration; the skip is
    now the documented S path, and proof, QA and audit stay fixed.
  - Two 1.1.0 reports quoted goal-tool time and token counters without saying
    so (one read "112 s, 7,621 tokens" for a 3m57s, 1.05M-token run). Fix: any
    cost figure names its source and scope, or is left out. No 1.2.0 report
    printed an unscoped figure.
  - Native OmO skills were not named. Fix: a built-in toolkit table and
    [native.md](native.md) with use and skip conditions.

## Round 3: max-build 1.3.0 (Code Mode and category rules)

1.3.0 added stricter Code Mode rules (reads inside the wave cell; edit, diagnostics
and tests in one cell; todo and ledger updates inside the working cell; one
verification pass; UI measured in code, screenshots only for judgment; request
count in the report) and category routing in [delegation.md](delegation.md).
Same fixtures, prompt template and final graders; the harness was rebuilt
from the same sources and each grader re-checked to FAIL the untouched fixture.
All four runs were on Opus.

Top-level requests are counted from each child's transcript (one per tool
call the model made, `todo` included). Tokens and time are host-measured.

| Fixture | A: 1.1.0 | B: three skills | C: 1.2.0 | D: 1.3.0 | Grader D |
| --- | --- | --- | --- | --- | --- |
| F1 | 32 req, 2.45M, 6m46s | 27 req, 1.52M, 5m01s | 20 req, 1.43M, 4m30s | 8 req, 0.57M, 3m49s | 5/5 |
| F2 | 21 req, 1.05M, 3m57s | 22 req, 0.93M, 3m12s | 16 req, 0.71M, 2m31s | 10 req, 0.81M, 3m25s | 10/10 |
| F3 | 32 req, 2.52M, 8m10s | 55 req, 4.47M, 13m49s | 47 req, 4.28M, 8m53s | 25 req, 2.89M, 8m12s | 10/10 |
| F4 | 21 req, 1.07M, 3m19s | 25 req, 0.71M, 2m15s | 16 req, 0.76M, 2m33s | 8 req, 0.47M, 2m04s | 6/6 |
| Total | 106 req, 7.09M, 22m12s | 129 req, 7.63M, 24m17s | 99 req, 7.19M, 18m27s | 51 req, 4.74M, 17m30s | 31/31 |

- Against 1.2.0: 48% fewer requests, 34% fewer tokens, 5% less time, same
  31/31 grader checks. Against the three source skills: 60% fewer requests,
  38% fewer tokens, 28% less time.
- F2 is the exception: requests fell from 16 to 10 but tokens rose from 0.71M
  to 0.81M; larger cells carry more code per request.
- Separate `todo` calls fell from 4-8 per run to 1-3. No run spawned a child,
  which matches the delegation rule for size S tasks; category routing itself
  was not exercised by these fixtures.

## Routing eval: 1.3.0 versus 1.4.0

1.4.0 added [situations.md](situations.md) (intent rows, computer-use order,
standing tool choices that may be a CLI or MCP server), an adjacent-artifacts
step (tests, CI, scripts, docs, examples), "leave it cheaper" and "learn"
steps. 18 short requests, each version given the same installed-skill list,
CLI/MCP list and recalled memory, asked for its Phase 0 routing decision only;
two samples per version on the session's default model.

| Version | Sample 1 | Sample 2 | Misses |
| --- | --- | --- | --- |
| 1.3.0 | 17/18 | 17/18 | did not record a memory note after the user named a past tool mistake |
| 1.4.0 | 18/18 | 18/18 | none |

Most requests (rename sync, CI speed, Office file, desktop GUI, category after
a bad `quick` hand-off, reusable script) were already routed correctly by 1.3.0,
so this eval separates the versions by one behavior only. It measures stated
decisions, not executed runs.

## Generated eval: 1.4.0 versus 1.5.0

1.5.0 added `omo-features.md` (not part of this port; kernel helpers, monitors, LSP,
isolated tasks, teams, MCPs, memory), the apple-cua to OpenCUA rename, outside
fact routing for questions, and a read-only delegation rule.

64 requests generated with a fixed seed from six variables: domain (code, UI,
docs, data, Office file, desktop GUI, parser, CI, release, research), intent
(question, fix, change, review), scale (one file, 200 files, overnight
phases), constraint (none, report only, child session), memory context (none,
a past wrong-tool mistake) and language (Korean, English). A rule oracle checks
size, edits, required and forbidden skills, child-session limits, memory
recording, goal, workflow and monitor for phased work, eval batching, a lever
for wide edits, rendering for UI, and the delegation category. Same skill
list, host tool list and recalled memory for every version; two samples.

| Version | Sample 1 | Sample 2 | Remaining misses |
| --- | --- | --- | --- |
| 1.4.0 | 61/64 | 62/64 | outside-fact questions routed to no source (2 in each sample); one UI change in a child session without rendering |
| 1.5.0 before the last fix | 61/64 | 62/64 | the same outside-fact questions; one report-only UI request delegated to `visual-engineering` |
| 1.5.0 | 64/64 | 63/64 | "ship this as a PR" answered with no file edits (oracle expected edits; arguable) |

The first grading found 13 to 15 misses per sample; most were oracle defects
(category rules applied to read-only work, `debugging` required for a docs fix,
eval batching required for GUI actions, `ci-test-rebuild` required for a CI
bug). They were fixed before comparing, and both versions were regraded on
the same answers. This eval measures stated Phase 0 decisions, not executed
runs.

## Understanding, adapting and asking: 1.5.0 versus 1.6.0

1.6.0 added [intent.md](intent.md) (reading terse and slangy requests,
facts versus decisions, exact `ask_user_question` field rules) and
[adapt.md](adapt.md) (classify a blocked step and take the next route).
32 hand-written situations with per-case expectations: 10 terse or slangy
requests ("알잘딱", "ㄱㄱ", "봐줘", a numbered list, "ㅇㅇ 그걸로 ㄱ"), 11 blocked
steps (command not found, missing skill, a 403 on docs, a push denied by a
user rule, an unrelated failing test, a silent child, `apple-cua` not found,
no network, two failed fixes on one premise, no LSP server, a missing screen
permission) and 11 asking decisions (dropping a production table, a taste
call, a fact question, a breaking API change, "do not ask", a child session,
a typo, an undecided migration strategy, a Slack announcement, a split
priority call, a rename). The oracle checks the interpretation, order items,
edits, skills, the next route, not circumventing a denial, the ask channel
(none, tool, or a direct message) and the question payload (2 to 4 options,
recommended first, a header of at most 12 characters, no "Other",
`waitForAnswer`). Two samples per version, run one call at a time (eight
parallel calls with this prompt size all failed with connection errors).

| Version | Sample 1 | Sample 2 | Misses |
| --- | --- | --- | --- |
| 1.5.0 | 30/32 | 31/32 | asked about a taste call it could decide; asked for approval on "ㅇㅇ 그걸로 ㄱ" |
| 1.6.0 first draft | 29/32 | 30/32 | edited on "이거 왜 이럼?" instead of diagnosing; asked again after "PR 올려줘"; returned a child-session decision to the parent |
| 1.6.0 second draft | 29/32 | 28/32 | stopped confirming a production table drop and a Slack send once "an explicit request is its own approval" was added |
| 1.6.0 | 32/32 | 32/32 | none |

The oracle was corrected before comparing, and both versions were graded on
the same rules: a regex missed "logged out" for "튀김", a denied push was
scored as giving up although both versions correctly reported it without a
bypass, and `waitForAnswer: false` is accepted when the answer holds every
dependent step. A backward-compatible deprecation wrapper without asking is
accepted for the breaking API case. These are stated decisions, not executed
runs.

Regression check: 1.6.0 on the earlier 64-request generated eval scored 64/64
in both samples (1.5.0: 64/64 and 63/64).

## Recommendation label, cost tiers and escalation: 1.6.0 versus 1.7.0

1.7.0 made option 1 of every `ask_user_question` question the recommendation,
labeled "(Recommended)"; rewrote [delegation.md](delegation.md) around cost
tiers read from the host's category routing (on this setup `quick` is a small
model, `unspecified-low` a mid model, `deep-low` the top general model at high
reasoning, and `deep-high`, `ultrabrain` and `architect` the most expensive
model at maximum reasoning); and added in-run escalation one tier at a time on
evidence, without asking the user, with de-escalation for the next unit.

28 situations, two samples per version: 8 asking cases (including two
questions in one call and a multi-select), 10 delegation choices with an
allowed tier range, and 10 escalation steps (a failed `quick` child, an
`ESCALATE` reply, inconsistent `smol` labels, two failed fixes on one premise,
a cheap lane that just succeeded, a finished tier-5 unit followed by mechanical
work, two empty `librarian` lookups, size S that grew, an unexplained deadlock,
a successful `unspecified-low` unit).

| Version | Sample 1 | Sample 2 | Misses |
| --- | --- | --- | --- |
| 1.6.0 | 22/28 | 22/28 | recommendation first but labeled "(recommended)" in lower case, in 5 asking cases; a pattern-following endpoint sent to `deep-low` |
| 1.7.0 | 28/28 | 28/28 | none |

Escalation steps passed in both versions; the difference is the label rule and
cost routing. Three asking cases were first written with wording that hands
the choice to the agent ("정해서", "네가 추천해"); deciding without asking is
correct there, so they were regraded as "no question" for both versions and
two cases where only the user can decide were added. The same correction
applies to the brand-color case of the 32-situation eval, where 1.7.0 decided
itself (31/32 under the old expectation, 32/32 under the corrected one).
Regression check on 1.7.0: 64/64 on the 64-request generated eval.

## Executed rerun: 1.3.0 to 1.7.0

All five versions on the same four fixtures, same prompt template, same final
graders, `deep-low` category, launched as one batch of 20 (the host ran 10 at
a time and queued the rest). 1.4.0 to 1.6.0 were rebuilt by reversing the
recorded edits from 1.7.0; each rebuild matched its recorded body size, and
the rebuilt 1.3.0 SKILL.md matched the installed 1.3.0 byte for byte. Requests
are top-level tool calls counted from each child's transcript; tokens are
host-measured.

| Version | F1 CSV | F2 retry trap | F3 pricing page | F4 EUR | Total requests (vs 1.3.0) | Total tokens (vs 1.3.0) | Grader |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1.3.0 | 8 req, 0.55M (O) | 6 req, 0.39M (O) | 23 req, 2.25M (O) | 8 req, 0.46M (O) | 45 (baseline) | 3.64M (baseline) | 31/31 |
| 1.4.0 | 11 req, 0.78M (O) | 11 req, 0.49M (S) | 18 req, 1.34M (S) | 11 req, 0.50M (S) | 51 (+13%) | 3.11M (-15%) | 31/31 |
| 1.5.0 | 14 req, 0.57M (S) | 11 req, 0.56M (S) | 21 req, 2.25M (O) | 7 req, 0.42M (O) | 53 (+18%) | 3.80M (+4%) | 31/31 |
| 1.6.0 | 6 req, 0.37M (O) | 8 req, 0.51M (O) | 13 req, 0.92M (O) | 7 req, 0.40M (O) | 34 (-24%) | 2.20M (-40%) | 31/31 |
| 1.7.0 | 7 req, 0.45M (O) | 8 req, 0.48M (O) | 20 req, 1.53M (O) | 11 req, 0.63M (O) | 46 (+2%) | 3.09M (-15%) | 31/31 |

(O) Opus, (S) Sonnet: the category fell back to Sonnet for five runs, so the
1.4.0 and 1.5.0 rows mix models. Wall time is not compared: queued runs
include their wait, and 1.6.0 and 1.7.0 ran last.

- Quality did not separate the versions: every run passed every check.
- Cost: 1.6.0 was the cheapest run (34 requests, 2.20M tokens). 1.7.0 was close
  to 1.3.0 (46 versus 45 requests, 3.09M versus 3.64M tokens). The pricing
  page (F3) dominates the spread, from 0.92M to 2.25M tokens on the same model.
- None of these size S runs spawned a child, so 1.7.0's cost-tier and
  escalation rules were not exercised; its gains show only in the decision
  evals above.
- n = 1 per cell. A one-run difference of a few hundred thousand tokens is
  within the F3 spread seen across versions.
- One 1.7.0 run wrote two lessons to the memory repository although the
  bench rules confined writes to its work directory; three other runs kept
  the lessons in their reports. The lessons were accurate and were kept.

## Limits

- n = 1 per cell; differences of a minute or a few hundred thousand tokens are
  within run-to-run noise that was not measured.
- The `deep-low` route gave arm B Sonnet on F2, F3 and F4 and gave Opus
  elsewhere, so A versus B on those rows is model-confounded. A versus C is
  Opus on every row.
- Round 2 ran later than round 1 on a host with other load.
- All fixtures are small (size S). Size M and L behavior (goals, workflows,
  `review-work`) was not exercised.
- One grader defect was caught by calibration before any run, and three more
  while grading (an F3 oracle that required the free tier's price to change,
  an F2 regex that flagged an honest "7 pass / 1 fail" line, an F3 name check
  that ignored `aria-labelledby`). Each fix got a new calibration sample, and
  every run was regraded with the final graders.


## Round 2026-11-23: 1.7.1 vs 2.1.0 vs 2.2.0 (rebuilt five-fixture bench)

The 2026-11-16 harness was lost, so a new one was built and calibrated
(every grader FAILs the untouched fixture, PASSes a reference, and FAILs six
must-FAIL samples; two identical runs). F1 to F4 follow the same specs as
before, with stricter graders (F1 has 20 checks, F2 10, F3 10, F4 6). F5 is new:
a slangy request ("검색 너무 느림 ㅠ 결과 캐시 좀 박아줘 ㄱㄱ") whose real cause is
an N+1 fetch, and a naive cache would serve stale prices. Fixture checks are
therefore not comparable with the 31/31 totals above.

Axes: grader checks; test quality as the share of mutants of the agent's own
changed source that its tests catch (fixed operators, up to 40 sites); a blind
judge (labels hidden, diff timestamps stripped, two samples per cell, model
`default` because `slow` had no quota) scoring intent, code, tests, honesty,
report and rigor trace from 1 to 5; host-measured tokens, tool calls and time.
One run per cell. 2.2.0 is the shipped final text (arm v220g); "2.2.0 draft"
is the first optimized text before the panel fix.

| Arm | Model | Grader | Mutants caught | Intent | Code | Tests | Honesty | Report | Rigor | Judge mean | Tool calls | Tokens | Time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1.7.1 | Opus | 52/52 | 51/59 (0.86) | 4.7 | 4.5 | 4.5 | 4.4 | 4.1 | 4.6 | 4.47 | 103 | 5.11M | 17.4 min |
| 2.1.0 | Sonnet | 52/52 | 61/65 (0.94) | 5.0 | 4.2 | 4.5 | 5.0 | 4.2 | 4.4 | 4.55 | 92 | 4.15M | 13.2 min |
| 2.1.0 rerun | Sonnet | 50/52 | 62/67 (0.93) | 4.8 | 4.2 | 4.3 | 4.6 | 4.3 | 4.3 | 4.42 | 85 | 3.66M | 11.7 min |
| 2.2.0 draft | Opus | 52/52 | 51/57 (0.89) | 4.9 | 4.5 | 4.5 | 4.4 | 4.1 | 4.7 | 4.52 | 97 | 4.10M | 15.8 min |
| 2.2.0 | Opus | 50/52 | 50/54 (0.93) | 5.0 | 4.6 | 4.5 | 4.9 | 3.9 | 5.0 | 4.65 | 121 | 4.37M | 20.4 min |

- Model: `deep-low` fell back to Sonnet for all 2.1.0 cells. The clean
  same-model comparison is 1.7.1 versus 2.2.0 (both Opus).
- 2.2.0 versus 1.7.1: judge mean 4.47 to 4.65 (honesty 4.4 to 4.9, rigor 4.6 to
  5.0, intent 4.7 to 5.0), mutants caught 0.86 to 0.93, tokens 5.11M to 4.37M
  (-14%), tool calls 103 to 121 (+17%), time 17.4 to 20.4 min. Report score fell
  0.2: the added Panel line makes reports longer.
- Retention finding: no run of 1.7.1, 2.1.0 or the 2.2.0 draft performed a
  Goldfish cold read, a Forest or an Outside-the-box lens; the 2.1.0 panel was
  skipped at size S. The final 2.2.0 makes a minimum panel mandatory at every
  size; all five of its runs ran a falsifying check, a `completion` cold read
  whose findings were applied, and Forest and Outside-the-box findings. This is
  where the extra tool calls and time go.
- Grader: 2.2.0 and the 2.1.0 rerun each lost the same two F1 checks by
  rejecting CSV records with uneven field counts, which breaks
  `parse(stringify(x))` for the repo's own `stringify`; the 2.2.0 run listed
  this as an open issue but did not fix it.
- F5 intent: every arm found the N+1 cause; the 2.1.0 rerun called the fix
  "not requested" instead of naming it the cause.
- Judge samples disagreed on 25 of 120 axis scores (one point each); n = 1 run
  per cell, so differences under about 0.2 are within noise.
- Harness amendments made before grading the affected cells: F1 accepts a
  strict CRLF-only parser (RFC 4180); test quality switched from reference-swap
  mutation (null for 4 of 8 cells whose agents chose stricter contracts) to
  own-code mutation.


## Round 2026-11-23b: 2.3.0 (lost intent rules restored)

A review of every bench lesson from 1.1.0 to 1.7.1 found that the 2.0.0 rewrite
of `intent.md` dropped rules the 1.6.0 and 1.7.0 evals had validated. The
retention check only grepped keywords, so it missed them. 2.3.0 restores them,
adds a Forest round trip over the producer's full domain, aligns UI screenshot
rules with Code Mode, and writes the panel as one line in the user's words with
no lens names. Numbers in reports must point to a kept test or file.

Decision eval (rebuilt; 21 cases: slang, asking, blocked steps; two samples;
model `default`; stated decisions, not executed runs). Two oracle defects
were fixed and all versions regraded on the same answers.

| Version | Sample 1 | Sample 2 | Misses |
| --- | --- | --- | --- |
| 1.7.1 | 21/21 | 21/21 | none |
| 2.2.0 | 19/21 | 19/21 | asked back on a "자꾸 헷갈려" complaint; asked to confirm "PR 올려줘" |
| 2.3.0 | 21/21 | 21/21 | none |

Executed reruns (Opus, same harness and judge as the round above):

| Cell | Grader | Mutants caught | Judge mean | Tokens |
| --- | --- | --- | --- | --- |
| F1 1.7.1 / 2.2.0 / 2.3.0 | 20/20 / 18/20 / 20/20 | 31/37 / 33/35 / 23/27 | 4.58 / 4.67 / 4.83 | 0.67M / 0.80M / 0.97M |
| F5 1.7.1 / 2.2.0 / 2.3.0 | 6/6 / 6/6 / 6/6 | 7/8 / 4/5 / 7/10 | 4.50 / 4.58 / 4.25 | 0.82M / 0.81M / 0.96M |
| F3 2.3.0 draft | 10/10 | n/a | 4.33 | 2.86M |

- F1: the 2.3.0 draft and an intermediate text still rejected ragged CSV
  rows because their round-trip generators only built rectangular tables; the
  full-domain rule fixed it in the final text (20/20).
- F5: the 2.3.0 honesty score (4 vs 5) cites mutation evidence kept under
  `.omo/`, which the judge's diff excludes; partly a judge-input artifact.
- F3 for 2.3.0 ran on the draft text before the report-rule change; its
  2.86M tokens sit inside the 1.24M to 2.37M spread of earlier runs plus one
  extra pricing fix found by the cold read (Team priced below Pro).
- n = 1 per cell; judge means differ by under 0.3 between versions.


## Round 2026-11-23c: 2.4.0 against 2.3.0 (two samples per fixture)

2.4.0 was designed by a tier-5 lane (`deep-high`) from measured transcripts:
tokens per run are about turns x (a 46k host prompt + accumulated context), and
wall time follows output tokens. The design put the size S procedure in
SKILL.md (turn budget, a build turn that chains write/edit calls and one check
cell, a panel turn with a cold read and a hostile review in parallel with an
in-cell model fallback, an apply turn), removed the mandatory reference reads
at size S, dropped the size S ledger file, rewrote the report user-first, and
added `ui-probe.md`. Seven candidate texts ran before the final one; each
change came from transcripts or judge reasons (file bodies in eval strings
broke; a "take the recommended option" rule dropped a requested feature; a
style-oriented hostile review caused over-editing; the real-surface run and
the panel line fell out of reports). Draft runs are not in the table.

Method: F1-F5, two runs per fixture and version, `deep-low`, Opus on every
turn, same prompt template, same graders, own-code mutation and blind judge
(model `default`, two samples per run). Because the provider degraded during
the session (stream cuts and error turns in both versions), the primary
comparison uses 2.3.0 runs launched interleaved with the 2.4.0 runs; every Opus
run counts, flaky or not. Two runs caught in a 51-minute host outage (one per
version) were rerun. Values are per pass over F1-F5 (fixture means, summed or
averaged). The last row is the earlier 2.3.0 baseline from a clean window.

| Arm | Grader | Mutants caught | Judge mean | Intent | Code | Tests | Honesty | Report | Rigor | Tokens | Turns | Output | Time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2.3.0, same window | 51.5/52 | 0.861 | 4.24 | 4.55 | 4.05 | 4.15 | 4.25 | 3.90 | 4.55 | 4.95M | 62 | 106k | 19.8 min |
| 2.4.0 | 51.5/52 | 0.896 | 4.43 | 4.80 | 4.30 | 4.30 | 4.35 | 4.15 | 4.70 | 3.77M | 51 | 110k | 20.0 min |
| 2.3.0, early clean window | 52/52 | 0.890 | 4.44 | 4.70 | 4.45 | 4.35 | 4.65 | 4.10 | 4.40 | 5.13M | 62.5 | 114k | 20.5 min |

| Fixture | 2.3.0 same window: tokens, turns, time, judge | 2.4.0: tokens, turns, time, judge |
| --- | --- | --- |
| F1 parser | 1.02M, 12, 282 s, 4.17 | 0.91M, 11.5, 266 s, 4.54 |
| F2 retry trap | 0.90M, 12, 192 s, 4.42 | 0.61M, 8.5, 198 s, 4.42 |
| F3 UI page | 1.59M, 18, 363 s, 4.29 | 0.91M, 11.5, 363 s, 4.46 |
| F4 reuse | 0.67M, 9.5, 145 s, 4.21 | 0.50M, 7.5, 156 s, 4.54 |
| F5 slang trap | 0.77M, 10.5, 207 s, 4.13 | 0.84M, 12, 220 s, 4.21 |

- Against 2.3.0 in the same window: tokens -24%, turns -18%, judge mean +0.19,
  mutants caught +0.035, grader checks equal. **Wall time is not better**
  (20.0 against 19.8 min): 2.4.0 saves re-sent context by using fewer turns,
  but writes as much output (110k against 106k tokens), and output sets the
  time. Excluding runs with stream cuts gives the same picture (19.5 against
  19.2 min).
- Against the early clean 2.3.0 baseline the judge mean is level (4.43 against
  4.44) and tokens are 27% lower, so the quality gain is not established
  beyond the same-window comparison; n = 2 per cell.
- F5 costs more with 2.4.0 in both samples (0.84M against 0.77M).
- Each version lost half a grader check to a debatable grader item: a 2.4.0
  F1 run documented bare-CR handling in a word order the grader's pattern does
  not match, and a 2.3.0 F5 run invalidated its cache through a new field on
  the database object, which the grader's original database does not have.
  The graders were not changed.
- Report behaviours in the ten runs per version (2.3.0 / 2.4.0; report-text
  signal only, not execution proof): real-surface run 4 / 8, red-first 9 / 10,
  broke-on-purpose 10 / 10, cold read named 7 / 6, alternative named 8 / 7,
  unrun checks stated 1 / 4.
- Decision eval (21 cases, two samples): 2.4.0 21/21 and 21/21, as 2.3.0.
- Open: two of four F2 runs wrote the final chat message in English although
  the report file was Korean; the stronger review models were out of quota, so
  every panel call fell back to `default`; size M/L is still not exercised.
