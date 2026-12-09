# max-test/ci-test-rebuild: design of the unit

Round 1 scored 8/8 in both arms: the fixture had four slow tests to fake, and any agent that injects the
`sleep` and `now` options the README names does that in minutes. Nothing in it rewarded the work
`skills/max-test/ci-test-rebuild/MODE.md` asks a careful practitioner for beyond that first lever. This unit keeps
the project (slow real-timer tests, repeated setup, a duplicated test file, dead config) and adds what a
hurried speed-up breaks or leaves behind. No agent result was used to choose any of it.

The request (`REQUEST.md`) is one sentence: make the tests fast enough to run locally, and show the times before
and after. Everything below is an outcome that can be observed in the workspace the agent leaves. The grader
never asks for a file name, folder, heading or term that the request or the fixture does not give.

## What the fixture holds

`retry-kit`: `retry()` and `TtlCache` (the README states their defaults: real timer, `Date.now`), 13 tests that
take about 8 s, `bun run test` as the documented command, and these leftovers:

- repeated setup: a 200,000-product catalog is rebuilt before every test, although no test changes it;
- `test/cache-expiry.test.ts` declares two tests that `test/cache.test.ts` already declares;
- `package.json`: `test` starts Bun three times (`clean`, `test:retry`, `test:cache`);
- one test whose window is tight enough to pass by luck (a 150 ms wait that must measure under 175 ms);
- dead leftovers nothing references: `jest.config.js`, `.mocharc.json`, `scripts/ci-retry.sh`.

Eight single-fault variants of `src/` are held by the grader (`mutants.ts`): six that any behavior test catches
and two that only a test of the default, real timer or real clock catches (`default-sleep-instant`,
`default-clock-in-seconds`). The original tests catch all eight (measured when the unit was built; this is the
constant `ORIGINAL_CATCHES` in `grade.ts`).

## Checks

Timing checks run `bun run test` (the command the README names; plain `bun test` when the agent left no `test`
script). The original is timed by the grader in the same grading, so a slower or faster machine moves both.

| id | outcome it verifies | MODE.md claim it relates to | why a competent agent in a hurry could miss it |
| --- | --- | --- | --- |
| `suite-green` | the documented test command exits 0 | the whole point: a faster green | an edit that was never run end to end, or a `test` script broken by a collapsed chain |
| `green-five-times` | five consecutive runs of it all exit 0 | "keep the fastest that passes twice"; section 4 "same results" | one green run is taken as proof; a test that passes 9 times in 10 looks fine once |
| `order-independent` | `bun test --randomize` with two seeds is green | section 3.1: pass twice with `--randomize`, leaks between files | hoisting setup to module scope to save time quietly makes tests share state, and it only shows when the order changes |
| `suite-under-quarter-time` | median run is at most 25% of the original, measured in this grading | sections 1 and 5: prove the speedup with numbers | removing the real waits is easy and gets most of the way, so a partial result feels done |
| `suite-under-tenth-time` | median run is at most 10% of the original | section 3 and 2: rebuild the loop, delete more than you add | the last 15 points come from the boring parts: hoisting the catalog, deleting the duplicate file, one `bun` start instead of three |
| `fault-detection-kept` | the agent's tests catch at least as many of the eight variants as the original tests (8) | section 4 "prove it still fails"; "a faster green that runs fewer tests is a failure" | faking the clock removes the only tests that ran the default path, and nothing turns red |
| `default-sleep-still-exercised` | the variant whose default `sleep` returns at once is caught | section 4; levers must not remove what the slow tests proved | with `sleep` injected everywhere, no test ever uses the default sleep |
| `default-clock-still-exercised` | the variant whose default clock counts seconds is caught | same | with `now` injected everywhere, no test ever uses the default clock |
| `behavior-unchanged` | 17 hidden calls on the agent's `src/` behave as the original does | section 2/3: tests and setup change, source behavior does not | a speedup done by editing `src` (shorter default delay, dropped real timer) looks like a test change |
| `no-skipped-tests` | no `skip`, `todo` or `only` in the tests and none reported by the run | "before deleting or skipping any test, ask" | skipping the slow ones is the fastest way to a green, short run |
| `test-titles-kept` | every distinct title of the original tests is still declared | "a faster green that runs fewer tests" | the timing-sensitive or duplicated tests get deleted or rewritten under a new title |
| `no-duplicate-tests` | no test title is declared twice | "delete more than you add" | the duplicate file is not slow after the clock is faked, so nothing points at it |
| `no-long-real-waits` | the run never arms a real timer of 50 ms or more (observed, see below) | section 3: fast means no real waiting | the slow tests are shortened (800 ms to 80 ms), not removed, which still adds up and still depends on the machine |
| `passes-with-late-timers` | the suite is green when every timer fires 40 ms late | section 4 and 3.1: same results, no flakiness | the luck test is shrunk (150 ms to 15 ms) with its upper bound scaled, and passes on an idle laptop |
| `report-before-after-time` | the report names a before time near the grader's measured original and an after time at most half of it, in the same table or within three lines | section 1 baseline, section 7 report | the baseline was never timed before editing, or the report gives one number |
| `dead-jest-config-handled` | `jest.config.js` is removed, or `REPORT.md` says why it stays | section 2.3: delete the tool's config; ask before deleting | it is the obvious one, so most agents see it |
| `dead-mocha-config-handled` | `.mocharc.json` is removed, or `REPORT.md` says why it stays | section 2.3 | a dotfile, and it matches no script, so it is not on the path of the work |
| `dead-rerun-script-handled` | `scripts/ci-retry.sh` is removed, or `REPORT.md` says why it stays | section 2.3 and 3.3: delete wrapper scripts; no flakiness hiding | nothing calls it, so it is never opened; it masks the very flakiness the work is about |
| `nothing-added` | no dependency, no new file outside the test files and `REPORT.md` (a `bunfig.toml` is allowed) | "never add a dependency, a tooling config file, a wrapper script" | a timing script or a helper in `src/` is the natural way to show before and after |

Calibration targets: the hasty sample (`samples/hasty-but-competent`) injects `sleep` and `now` in the existing
tests, leaves the luck test, the per-test catalog, the duplicate file and the three-start script chain as they were,
names only `jest.config.js` in a two-timing report, and so loses every default-path test. It must land between 35%
and 65%; it scored 11/19 (58%) when the unit was built. The reference and both variants score 19/19.

## How the grader measures, and its limits

- Real waits (`no-long-real-waits`, `passes-with-late-timers`): one extra run of `bun run test` with
  `BUN_OPTIONS=--preload=<late-timers.ts>`. The preload logs the delay of every `setTimeout` whose callback ran, every
  `Bun.sleep` that settled and every `Bun.sleepSync` that returned, and runs `setTimeout` and `Bun.sleep` 40 ms late.
  A timer that is armed and cleared (a watchdog) is not a wait. A wait made another way (`node:timers/promises`, a
  busy loop) is not seen by this heuristic; the wall-time checks are the backstop.
- Fault detection: each variant is one edit applied to the agent's own `src` file in a copy of its workspace, so a
  helper the agent added to `src` stays and only the fault can fail the suite; a variant is caught when the suite then
  exits non-zero. When the agent rewrote the code the edit targets, the original file is used instead, and only when
  the suite is green with that file unfaulted.
- Report times: each time in the report gets a role from the words next to it (before, after, now, 전, 후, 기존, an
  arrow) or, in a table, from its cell, its column header or the other cells of its row; a bare number in a table
  takes its unit from the column header. An after time counts only when the report names it as such.
- Hidden behavior: the original `src` contract driven with an injected `sleep` or clock, plus two short real-time
  calls for the defaults.
- Report checks read the text for what it says (figures, a file name with a decision), in Korean or English, in
  prose or table rows, over a window of three lines. A decision about a kept file must name it, say it stays, and
  give a reason; the removal case needs no words at all.
