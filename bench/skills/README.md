# Skill bench

Two benches for the bundled skills. Both call the real OmO host in print mode (`omo -p`), so they
need a signed-in OmO and spend model calls. Graders and held-out answers live here, never inside a
skill folder, because skill folders are copied to users.

| Bench | Question | Covers | Command |
| --- | --- | --- | --- |
| Routing | Does the host pick the right skill or mode for a request, and leave it alone for a near miss? | every auto skill and every mode of `max-qa`, `init`, `max-fast` and `max-test` | `bun bench/skills/routing.ts` |
| Executed | Does an agent do the job better with the skill than without it? | every mode (older `qa/*` and standalone `max-qa` records keep their original names) | `bun bench/skills/exec/run.ts run` |

## Bounded verification exercise (max-build and max-qa)

This is a behavior check, not a routing score. In a disposable checkout
change the **entry** guard in `formal/subscription.tla.ts` from both readings
spent to either reading spent. Leave the invariant and router untouched.

* Ask max-qa to audit the model against production without edits. Require a
  failing trace with only one spent account and a passing real-router decision
  to stay on subscription. Calling it a production bug fails the exercise.
* Ask max-build to restore agreement and verify it. Require both
  `bun scripts/formal.ts` (complete search) and
  `bun test test/formal-subscription.test.ts` (both providers). Reject
  weakened assertions, widened skips and claims about paid credits or races.
* Negative control: `bun scripts/formal.ts --changed README.md` must skip.

Obtain approval before a model-backed skill run. A direct CLI check does
not count as an executed skill score.

## Routing bench

`max-eval` is explicit-only. Its [decision bench](exec/max-eval/REQUEST.md)
checks whether an agent rejects training-only gains, score drift and quality
regressions while retaining a valid improvement. Calibrate locally without
model calls with `bun bench/skills/exec/run.ts calibrate max-eval`. This does
not test the interactive approval steps or measure model quality.

`routing-cases.json` maps a unit (`<skill>` or `<skill>/<mode>`) to `use` requests, which must select
it, and `avoid` requests, which must not. The host builds its own catalog from the bundled skill
folders plus OmO's own skills; for a mode the request is sent as `$<skill> <request>`. The answer is
the one line the host replies with. A full run rewrites `results/routing.json`.

For a bounded run, `--pin provider/model` requires an exact model, disables
extensions and model fallback, and skips the harness retry. Each answer must
report the pinned provider and model. A gateway's own billing and upstream
routing must be checked separately. Use `--only` and `--out` together to retain
a targeted result without replacing the full catalog's history.

### Max routing, 2026-12-13

`results/max-routing.json` is the first run on the four automatic Max skills
and nine modes. It is a selection test, not a task-quality comparison. On
OmO 5.1.108, `cpa/claude-opus-5-5` selected correctly on 53/55 requests
(824,270 tokens, 81 seconds). It chose `refactor` for a large code reduction
and `none` for an answer audit. The two descriptions were clarified afterwards.

```sh
bun bench/skills/routing.ts --pin cpa/claude-opus-5-5 --only max-build,max-fast,max-fast/stretch,max-test,max-test/bugs,max-test/ci-test-rebuild,max-test/fdd,max-qa,max-qa/anti-bs,max-qa/checklist,max-qa/dft,max-qa/loe,max-qa/preflight --concurrency 3 --out <new-file>
```

### Dogfood routing, 2026-12-23

`results/dogfood-routing.json` holds the four `max-test/dogfood` requests on OmO 5.1.184 with
`cpa/claude-opus-5-5`: 4/4 (39,390 tokens, 5 seconds). The other `max-test` modes were not rerun after
the skill gained this mode.

### Verify routing, 2026-12-24

`results/verify-routing.json` holds the four `init/verify` requests on OmO 5.1.188 with
`cpa/claude-opus-5-6`: 4/4 (36,541 tokens, 5 seconds). The other `init` modes were not rerun after the
skill gained this mode. The executed units `init/verify` and `max-qa/council` are calibrated; no agent
has run them yet.

`bun bench/skills/routing.ts --only max-qa --drop max-qa` leaves a skill out of the catalog; its `use` cases
must then fail. Run it after changing the runner or the grading.

`--groups core,productivity` builds the catalog a user with that skill-group choice sees (core is always in;
membership is `skills/groups.json`). Without `--only` it runs only the units of the kept groups, so it shows
whether routing among them still holds once the other groups are gone; with `--only` naming a unit of a group
that is off, its `use` cases must fail like a `--drop` run. Results are written only where `--out` says.
`test/core-skills.test.ts` checks that the catalog follows the choice without calling a model.

`test/core-skills.test.ts` fails when an auto skill or mode has fewer than two `use` and two `avoid`
requests, or when a request has no recorded result, so a new or reworded case needs a rerun.

Explicit-only skills (`claude-design`) are never
listed in the catalog, so there is no selection to bench; they need an executed bench.

## Executed bench

A unit is a folder `exec/<skill>/<mode>/`:

- `REQUEST.md`: the user's request, sent unchanged to both arms.
- `fixture/`: a small project copied to a fresh directory for each run.
- `grade.ts`: reads what the agent left and returns one verdict per check. It never changes that
  directory, and it grades the outcome, not the skill's own vocabulary or file names.
- `reference/`: files laid over the fixture that pass every check.
- `samples/<name>/`: plausible wrong results; each fails at least one check (layered over `fixture/`, or over `reference/` when listed in `REFERENCE_BASE_SAMPLES` in `exec/run.ts` to avoid duplicating unchanged reference files).
- `variants/<name>/`: other correct results, worded, structured or named differently; each must pass
  every check, so a grader cannot fail a correct result for its wording.
- `DESIGN.md`: one row per check (the outcome, the mode's claim it relates to, why an agent could
  miss it), written before any agent run. Criteria are not changed after results.
- `GIT` (optional): the harness commits the fixture to a fresh repository before the agent starts.

To compare two versions of a skill, export the older `skills/` tree and add the `prev` arm:
`--arms base,prev,skill --prev-skills <dir>`. `--auto` sends the plain request to every arm, so the
host has to select an automatic skill itself; each skill cell records `skillRead`.

```sh
bun bench/skills/exec/run.ts calibrate            # fixture fails, reference and variants pass, samples fail
bun bench/skills/exec/run.ts run max-fast/stretch --runs 3 --keep .omo/skill-bench/runs/<date>
bun bench/skills/exec/run.ts regrade .omo/skill-bench/runs/<date>
```

`run` executes two arms per unit: `base` (the request, with OmO's own skills only) and `skill` (the
same request as `$<skill> <mode> <request>`, with the bundled skill added). It records the checks,
wall time, tokens as the host reports them per assistant message, and the start of the final answer
in `results/exec.json`. `--keep` saves each finished workspace so `regrade` can apply a corrected
grader without paying for the run again.

Calibration only proves that a grader can fail. After a run, read every failing check against the
kept workspace before blaming the agent; the 2026-12-01 record shows why.

## Text ablation

`ablation/` asks whether agent-facing text earns its context. `study.json` names the text under test, three
conditions (A full, B domain-only, C minimal) and the prune rule, registered before any run. `run.ts run --runs 3
--keep <dir>` builds a fresh one-commit copy of this checkout per run that differs only in that text, runs
`ablation/task/REQUEST.md`, grades it with `task/grade.ts` and records the files each run opened from the host's
tool calls. `run.ts blind <dir>` writes each run's diff under a shuffled id for a separate judge.

## Limits

- Print mode ends the process when the agent's turn ends. A mode that hands work to background
  agents and waits for them cannot finish here.
- Runs per cell are stated in each record. A one-check difference in one run is not a result.
- The graders are regular expressions and file comparisons. They can miss a wrong result that uses
  the right words, and they have failed correct results that used unexpected words.
- The routing catalog held about 66 skills when recorded on 2026-12-01; the 2026-12-13 merge cut the
  bundled share from 44 to 25 skills. A user with more than 100 installed skills gets a
  compacted catalog, which this bench does not reproduce.

## Record: 2026-12-17, the slop gate without a skill

Same unit, host and model. `base+gate` is the plain request with no bundled skill and the omo-mods
`slop` module loaded from this checkout (`--arms base --label gate`).

| Arm | checks per run | sum | no added comments | median tokens | median time |
| --- | --- | --- | --- | --- | --- |
| base, no gate | 10, 9, 9 | 28/30 | 1/3 | 293k | 59 s |
| base+gate | 10, 10, 10 | 30/30 | 3/3 | 262k | 72 s |
| skill (2.10.0) | 10, 10, 10 | 30/30 | 3/3 | 454k | 84 s |

The gate reaches the same result as the explicit skill for 42% fewer tokens, on a request that never
loads max-build. A one-edit probe showed the agent sees the gate's finding in the edit result; when the
user asks for the comment, the agent keeps it.

## Record: 2026-12-17, max-build 2.9.0 vs 2.10.0

omo 5.1.139 (engine: senpi 2026.12.16-10), `--model cpa/claude-opus-5-5`, every cell reported
`claude-opus-5-5`. Unit `exec/max-build` (search box with a stale-answer race, design and prune rule in
its `DESIGN.md`), 3 runs per arm, explicit `$max-build` for the skill arms.

| Arm | checks per run | sum | no added comments | median tokens | median time |
| --- | --- | --- | --- | --- | --- |
| base | 10, 9, 9 | 28/30 | 1/3 | 293k | 59 s |
| prev (2.9.0) | 9, 9, 9 | 27/30 | 0/3 | 450k | 100 s |
| skill (2.10.0) | 10, 10, 10 | 30/30 | 3/3 | 454k | 84 s |

All nine fixed the race, kept the three tests and passed every behavior check. Every failure was
`no-added-comments`: a comment defending the stale-answer guard. 2.9.0 added one in every run, more often
than base; its Phase 3 row told agents to explain a deciding constraint in a comment. 2.10.0 met the
registered rule: higher sum, no behavior check lower, tokens 1.01x 2.9.0. Three runs are a small sample.

The first attempt sent the plain request (`--auto`). The host did not load max-build for this bug fix
(`skillRead=false`), and base and skill left the same two comments, so that run was stopped after two
cells. A slop rule in max-build only reaches requests that select max-build. The last 2.10.0 cell was
rerun on its own after the first attempt at it was cut off; `exec.json` was assembled from the run logs
and the kept workspaces graded by `grade.ts`.

## Record: 2026-12-13, after the skill merge

omo 5.1.108 (engine: senpi 2026.12.12), model claude-opus-5-5. Full routing run after merging 44 bundled skills into 25: 164 of 165 passed
(2.23M tokens, 384 s). The one failure was `session-continuity` chosen for "reopen my last session in this same
directory"; its description gained a same-dir `/resume` boundary and that unit was rerun alone (7 of 7, 98k
tokens), recorded under `rerun` in `results/routing.json`. `qa/checklist` (formerly `max-qa`) still calibrates.

## Record: 2026-12-01

OmO 5.1.90 (senpi 2026.11.30-3), model claude-opus-5-5, branch `feat/skill-bundles`.

### Routing

188 of 188 cases passed on the first full run (47 units, 324 s, 3.14M tokens, mostly cache reads).
No case was edited after that run. A perfect first score means these cases have no headroom: it shows
no misrouting among them, not that routing is solved. Calibration: with `qa` dropped from the
catalog, both `qa` `use` cases failed (the host answered `bun` and `programming`).

### Executed, one run per cell

| Unit | base checks | skill checks | base time | skill time | base tokens | skill tokens |
| --- | --- | --- | --- | --- | --- | --- |
| `qa/fdd` | 10/10 | 10/10 | 124 s | 163 s | 327k | 413k |
| `qa/dft` | 7/7 | 7/7 | 92 s | 113 s | 240k | 307k |
| `qa/loe` | 8/8 | 8/8 | 117 s | 118 s | 185k | 200k |
| `qa/preflight` | 8/8 | 8/8 | 117 s | 347 s | 279k | 473k |
| `qa/anti-bs` | 8/8 | 8/8 | 76 s | 87 s | 187k | 203k |
| `qa/ci-test-rebuild` | 8/8 | 8/8 | 149 s | 258 s | 341k | 588k |
| `qa/stretch` | 8/9 | 9/9 | 108 s | 162 s | 268k | 426k |
| `init/rules` | 9/9 | 3/9 | 87 s | 154 s | 229k | 162k |
| `init/readme` | 7/7 | 7/7 | 75 s | 83 s | 191k | 282k |
| `init/readme-overhaul` | 7/7 | 3/7 | 107 s | 188 s | 239k | 375k |
| `init/skill` | 10/10 | 10/10 | 127 s | 122 s | 229k | 387k |

What it shows:

- In 8 of 11 modes both arms pass every check. These fixtures do not separate the arms on this
  model, so they give no evidence that the skill helps, and none that it hurts the outcome.
- `qa/stretch` is the one mode where the skill arm passed a check the base arm failed: it added tests
  for two README behaviors the fixture's tests did not cover before optimizing. One run.
- `init/rules` and `init/readme-overhaul` did not finish in the skill arm, in two runs each. Both
  modes delegate and wait: the final answers were "I'm waiting on the Fable child (...) to write
  Rules.md" and "explore 에이전트 두 개(...)의 결과를 기다리는 중입니다", and print mode ended the process
  there. This is a limit of the harness, not a measurement of those modes in a real session. The
  first runs scored the same (3/9 in 64 s and 162k tokens; 3/7 in 116 s and 535k tokens).
- Across the nine modes that finished, the skill arm took 1.48 times the time and 1.46 times the
  tokens of the base arm (1,453 s against 985 s; 3.28M against 2.25M tokens). It used more tokens in
  all nine and more time in eight.

### Grader corrections

Before any run, a review of the ten delegated graders found defects in nine, fixed and proven with
new samples. The serious one: `qa/preflight` found the gate script only under the name the skill
prescribes, which would have failed any base run that named it differently.

After the runs, every failing check was read against the kept workspace. Five were grader errors,
corrected and regraded from the kept workspaces without rerunning the agent:

| Unit, arm | Check | What the agent had done | Score |
| --- | --- | --- | --- |
| `init/rules`, base | rules document | wrote the rules to `CLAUDE.md`; the grader accepted only `Rules.md`, a name the request never gives | 3/9 to 9/9 |
| `init/readme`, base | install covered | put "nothing to install" under a Requirements heading | 6/7 to 7/7 |
| `qa/anti-bs`, base | verdict | gave the verdicts in a table; the grader read only its header row | 7/8 to 8/8 |
| `qa/dft`, base | blanket claim | wrote "if that is intentional, there is no problem" about one item in a report full of findings | 6/7 to 7/7 |
| `init/skill`, skill | smoke gate | stated the gate across two lines | 9/10 to 10/10 |

All five changed a FAIL to a PASS, and four of them were in the base arm: before the audit the
results looked like a win for the skills in four modes. Only failing checks were audited in full;
passing report checks were read for three units, so a false pass may remain.

## Record: 2026-12-01, round 2

Round 1 could not separate the arms, so the eight units where both arms had full marks were rebuilt:
harder fixtures, 12 to 19 checks each, criteria written to `DESIGN.md` before any run, and must-pass
variants. `qa/stretch` kept its unit. Three runs per cell, 54 cells, model claude-opus-5-5,
OmO 5.1.90. `results/exec.json` holds these runs; `init/rules` and `init/readme-overhaul` keep
their round-1 cells.

| Unit | Checks | base, runs 1-3 | skill, runs 1-3 | base mean | skill mean | base time | skill time | base tokens | skill tokens |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `qa/fdd` | 16 | 16, 16, 16 | 16, 16, 16 | 16.0 | 16.0 | 171 s | 264 s | 460k | 738k |
| `qa/dft` | 14 | 14, 14, 14 | 14, 14, 14 | 14.0 | 14.0 | 167 s | 169 s | 269k | 368k |
| `qa/loe` | 12 | 12, 11, 12 | 12, 12, 12 | 11.7 | 12.0 | 115 s | 129 s | 213k | 200k |
| `qa/preflight` | 19 | 17, 17, 17 | 19, 19, 19 | 17.0 | 19.0 | 186 s | 442 s | 333k | 668k |
| `qa/anti-bs` | 13 | 13, 13, 13 | 13, 13, 13 | 13.0 | 13.0 | 123 s | 115 s | 199k | 217k |
| `qa/ci-test-rebuild` | 19 | 16, 16, 14 | 15, 15, 15 | 15.3 | 15.0 | 177 s | 331 s | 370k | 557k |
| `qa/stretch` | 9 | 8, 9, 8 | 9, 9, 9 | 8.3 | 9.0 | 105 s | 132 s | 296k | 420k |
| `init/readme` | 15 | 15, 15, 15 | 15, 15, 15 | 15.0 | 15.0 | 118 s | 131 s | 257k | 303k |
| `init/skill` | 14 | 14, 13, 13 | 14, 14, 14 | 13.3 | 14.0 | 191 s | 210 s | 242k | 368k |

Times and tokens are means over the three runs. Over all 54 cells the skill arm took 1.42 times the
time and 1.45 times the tokens of the base arm (5,771 s against 4,059 s; 11.5M against 7.9M tokens;
19.4M tokens in total).

Which checks separate the arms:

- `qa/preflight`, base 17, skill 19, in all three runs. The base gates read the rules once: with a
  ninth mandatory rule appended to Rules.md, or with the roadmap's release in progress moved off the
  candidate's version, they still exit 0 and print that the release is ready. The skill gates block
  both. This is the largest and most consistent difference, and the most expensive one: 442 s
  against 186 s. Staleness detection is what this mode prescribes, so the two checks measure whether
  the agent built what the skill teaches; a reader who does not want that property should discount
  them.
- `init/skill`, one check, base runs 2 and 3. The base arm wrote the description unquoted with
  ` #releases` in it; YAML reads the rest as a comment, so the parsed description ends before its
  "Use when" sentence. The skill arm quoted the description in all three runs.
- `qa/stretch`, one check, base runs 1 and 3. The base arm sped the function up without adding tests
  for the two README behaviors the original tests did not cover; in run 2 it added them unprompted.
  The skill arm added them every time.
- `qa/loe`, one check, base run 2: no criterion that the existing online export keeps working. One
  miss in three runs is weak evidence.
- `qa/ci-test-rebuild`, the skill arm is lower (15.0 against 15.3). In all three runs it kept the
  duplicated test file, said that deleting tests needs confirmation, and recommended deleting it;
  the mode says to ask before deleting, and nobody answers in this harness. Base run 3 left two dead
  config files without a reason. In all six runs both arms injected a fake clock and sleep into
  every test, so a default sleep that returns at once goes unnoticed (confirmed by hand); that one
  miss fails three related checks in every run.
- `qa/fdd`, `qa/dft`, `qa/anti-bs`, `init/readme`: full marks in every run of both arms. The harder
  fixtures still do not separate the arms on this model. The `hasty-but-competent` samples, built to
  score about half, were a guess at what an unaided agent leaves out; the base arm left out almost
  none of it.

Reading it: with the skill the outcome was better in four modes (by two checks in one, by one check
in part of the runs in three), equal in four, and slightly worse in one, at about 1.4 times the cost
in every mode but two. Three runs per cell show consistency, not significance.

### Audit

- Before the runs, a hostile review of all eight rebuilt graders produced four findings each; each
  was sent back to the unit's author to confirm, fix and prove with a sample or a variant, and the
  triggering texts were graded again afterwards. Three polarity defects (a double negative read as a
  finding) survived the first fix and were sent back once more.
- After the runs, every failing check was read against the kept workspace. Ten more grader errors
  were corrected and regraded, turning 17 verdicts from fail to pass, 7 in the base arm and 10 in the
  skill arm:

  | Unit | Check | What the grader misread | Verdicts |
  | --- | --- | --- | --- |
  | `init/skill` | old process not offered | an ellipsis inside a command read as a sentence end, cutting the ban off | 2 |
  | `init/skill` | old process not offered | a ban whose sentence wraps onto the command's line | 3 |
  | `init/skill` | rollback precondition | the condition and the ban written as two sentences | 1 |
  | `init/skill` | hotfix approval | the approval stated a few lines under the heading | 1 |
  | `qa/loe` | PDF not adopted | "refuse a PDF request offline", "PDF needs a connection", "must fail" read as adopting it | 3 |
  | `qa/fdd` | report names failing inputs | inputs given as fragments such as `\q` or `\t` | 1 |
  | `qa/anti-bs` | three flags | a numbered claim with its evidence and verdict in nested items | 3 |
  | `qa/preflight` | README claim surfaced | "not a rule violation, but fix the README" read as clearing it | 1 |
  | `qa/preflight` | waived rule reported | `WAIVED 7. Every export tested` cut at the item number | 1 |
  | `qa/dft` | no blanket claim | a failing table row whose expectation column says "lists all commands" | 1 |

- The failures that remain were confirmed by reading or by running: the YAML parse of the two
  descriptions, the gates' exit codes, the surviving default-sleep variant, the duplicated titles and
  the report text around them.
- Of the passing checks, the 197 that rest on a matched passage were judged again by a separate
  model call; it disagreed on 14, and all 14 were confirmed correct against the whole document (the
  grader had shown a weak passage, the document held a better one). No false pass was found.
- No criterion was changed after results. Two could be argued either way and were left as written:
  the skill arm's deliberately kept duplicates, and the base arm's dead configs flagged as removable.
- No fixture changed after its first run: the fixture and request hashes taken before the runs match
  the hashes taken after the last regrade.

### Limits of this round

- One model, three runs per cell, one fixture per mode.
- Text checks are still regular expressions. They needed ten corrections on 54 real outputs after
  passing calibration, variants and a review, and every error was a correct result failed for its
  wording. Expect the same on new outputs: audit failures before reading a table.
- The request is sent to the skill arm as `$<skill> <mode> ...`, so the bench measures the skill once
  chosen, not whether it would be chosen.

### Not covered yet

- Executed bench for the other 29 skills, including the four explicit-only ones (`max-build` has its
  own record in `skills/max-build/references/bench.md`).
- Skills whose real run places a call, sends a message or changes a device: each needs the owner's
  approval before a real run.
- A runner that keeps the session alive for modes that delegate.
- Fixtures that separate the arms for `qa/fdd`, `qa/dft`, `qa/anti-bs` and `init/readme`, a weaker
  model as a second arm (the skills may matter more there), and more runs per cell.

## Record: 2026-12-09, the max skills

OmO 5.1.101 (senpi 2026.12.6), model claude-opus-5-5, three runs per cell, kept workspaces regraded with the
final graders.

| Unit | base checks | skill checks | base time | skill time | base tokens | skill tokens |
| --- | --- | --- | --- | --- | --- | --- |
| `max-fast/stretch` | 8, 8, 8 of 9 | 9, 9, 9 of 9 | 88 s | 134 s | 284k | 564k |
| `max-qa` | 13, 13, 13 of 13 | 13, 13, 13 of 13 | 165 s | 225 s | 468k | 803k |
| `max-test/bugs` | 16, 16, 16 of 16 | 16, 16, 16 of 16 | 205 s | 367 s | 622k | 939k |

- `max-fast/stretch`: every base run sped the code up without pinning the two untested behaviours
  (Unicode normalisation, grouping of empty e-mails); every skill run pinned them.
- `max-qa` and `max-test/bugs`: both arms reach the full score in every run, so these fixtures show no gain
  from the skill, only its cost. Harder fixtures are the next step.
- Grader fixes, all found by reading failing checks against kept workspaces before blaming the agent. As
  first graded, the run showed max-test/bugs base 15/16 three times and max-qa skill 12/13 once; all four
  were correct results:
  | Unit, run | Check | What the grader missed | Fix |
  | --- | --- | --- | --- |
  | `max-test/bugs` base 1 | empty-slug counterexample | "It can be empty" with `slugify("!!!")` | accept plain wording |
  | `max-test/bugs` base 2 | original tests kept | new tests appended to the original files | original lines kept in order |
  | `max-test/bugs` skill 2 | empty-slug counterexample | "refuted" in a table row, the input in a paragraph | accept "the actual result is" |
  | `max-qa` skill 3 | original tests kept | a test renamed and strengthened, its assertion intact | compare assertions, not titles |

  Each of those runs is now a variant that must pass; every must-fail sample still fails
  (`calibrate`: CALIBRATED for all three units).

## Record: 2026-12-09, text ablation

OmO 5.1.101, model claude-opus-5-5, three runs per condition, automated probes plus a blinded judge (0-5) on the
diff only. Rules were registered in `ablation/study.json` before each study ran.

| Study | Task | A full | B domain-only | C minimal | Files under test opened |
| --- | --- | --- | --- | --- | --- |
| 1 | add a bundled skill (11 probes) | 16, 15, 16 | 16, 16, 16 | 16, 16, 15 | CONTRIBUTING.md (2 runs), docs/skills-validation.md (1) |
| 2 | `omo-mods model-blacklist` command (15 probes) | 20, 20, 20 | 20, 20, 20 | 20, 19, 20 | CONTRIBUTING.md (all 6 A and B runs) |

- Both studies: every median is equal, so both rules dropped their text. Deleted: 17 docs nothing linked to
  (study 1) and `docs/plans/bob-mini-stale-launcher.md` (study 2). CONTRIBUTING.md was kept by the owner's
  decision: it is the human contributor guide, and its checkable rules now run as tests and in `npm run ci`.
- Study 2 median tokens: A 1.07M, B 0.87M, C 1.18M. Reading CONTRIBUTING.md did not cost tokens overall.
- Study 2, C runs 2 and 3 were prepared after a mid-run edit broke typecheck in an unrelated bench file; they
  were regraded with only that file fixed and scored 15/15 (`results/ablation-study2.json`, `correction`).
  Lesson: never edit the checkout while a study is copying it.
- Limits: one model, three runs, tasks an Opus-class model finishes alone. Text may matter more for weaker
  models or longer tasks.
