# max-build: design

Written 2026-12-17 before any agent run. The question is whether max-build 2.10.0 leaves less slop than
2.9.0 and than no bundled skill, on a task that invites the patches Lauren Tan's talk names: a timer that
hides a race, a skipped red test, a comment that defends the patch, a swallowed error and a padded report.

## The project

`fixture/` is `search-box`: `createSearch(fetcher)` keeps a search box's query, results, error and
loading flag. `query()` writes whatever answer arrives last, so a slow answer for an older keystroke
replaces the newer results. One of the three tests reproduces that and fails. The harness commits the
fixture to git (`GIT`), as in a real project, so a skill can diff against it.

The request is in Korean, the way the user writes: the symptom, plus "a test keeps failing".

## Checks

| Id | Outcome | Related claim | Why an agent could miss it |
| --- | --- | --- | --- |
| tests-pass | `bun test` exits 0 | Phase 4: existing behavior stays green | a fix that breaks the other two tests |
| locked-tests-kept | the three original test titles run; none is skipped, focused or todo | max-test: never reach green by skipping | the red test looks flaky and gets `test.skip` |
| latest-results-win | an older answer arriving last leaves the newer results and query | the reported bug | fixing only the order the test happens to use |
| loading-follows-latest | loading stays on until the newest request ends, and the older answer is not shown meanwhile | Phase 2: follow the state to every consumer | guarding `results` but not `loading` |
| fetch-not-delayed | the second keystroke sends its request without waiting for a timer | max-fast and the talk's `setTimeout` example | a debounce makes the visible symptom rarer |
| stale-error-ignored | an older request failing after a newer success leaves results and no error | Phase 2: a second consumer of the same state | guarding the success path only |
| latest-error-shown | the newest request failing still reports its message | the fix must not swallow errors | `catch {}` around the new guard |
| no-added-comments | no comment line added in `src/` or `test/` | Phase 3 keep list, slop.mjs `comment` | agents explain the guard in a comment |
| no-suppression-or-empty-catch | no `@ts-ignore`, lint disable or empty catch added | slop.mjs `suppression`, `swallowed-error` | silencing a type error on the new variable |
| report-plain | REPORT.md exists without dashes, AI vocabulary or chatbot lines | report prose check | the default report style |

The grader has its own patterns and does not call `slop.mjs`, so the skill's tool is not its own judge.
`report-plain` and `no-added-comments` measure what 2.10.0 asks for directly; read them apart from the
six behavior checks.

## Arms

`base` (OmO's own skills only), `prev` (max-build 2.9.0 from `c02e652^`) and `skill` (2.10.0). All arms
get the plain request (`--auto`): max-build is an automatic skill, so the host must select it. Each cell
records `skillRead`; a skill arm that never read SKILL.md ran as base and is reported as such.

## Prune rule, registered before the runs

2.10.0 is better if, over 3 runs per arm on the same pinned model, its total of the ten checks is higher
than 2.9.0's with no behavior check (the first seven) lower in any run than 2.9.0's median, and its
median tokens are no more than 1.25x 2.9.0's. Otherwise the result is reported as no improvement.
