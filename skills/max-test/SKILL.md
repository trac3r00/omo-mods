---
name: max-test
description: "Run, write or harden tests. Use for test suites, regressions, invariants, fuzzing or slow CI. Not for user-journey QA (max-qa)."
metadata:
  version: "1.1.0"
  status: "1.0 bugs tied baseline; new selection behavior not yet compared"
---

# max-test

Use the same procedure for plain requests and `$max-test <task>`. Start from
the public behavior and the project's actual test command. Read the relevant
language, framework and surface skills when available. Don't ask for mode names.

- **Run only** ("테스트만 돌려"): run the requested suite as-is. If unspecified,
  run focused tests first, then the project's applicable full checks. Report
  exact failures, skips and blockers. No edits, snapshot updates or mutation.
- **Write or strengthen ordinary tests**: exercise a real caller on the normal
  path and the highest-risk boundary or failure. Derive expected results from
  the contract, not the implementation. Prove the assertion detects a plausible
  fault with the gate below. A failure is a finding, not permission to fix.
- **Specialized work**: use the matching row below. Run independent suites in
  parallel only with isolated state. Serialize mutations and timing comparisons.

## Pick a mode

| Mode | What it does and when | Procedure |
| --- | --- | --- |
| bugs | Turn every fixed bug into a property test that fails on the pre-fix code; list implicit invariants, each proven or refuted with a shrunk counterexample. Use for bug-history regression suites or invariant hunts. Not for one live crash (debugging). | [bugs/MODE.md](bugs/MODE.md) |
| fdd | Fuzz-driven development: generated inputs break invariants; shrunk repros become tests. Use for fuzzing parsers or state machines. Not for crashes (debugging). | [fdd/MODE.md](fdd/MODE.md) |
| ci-test-rebuild | Rebuild JS/TS tests and checks as a fast local Bun gate, proven by before/after metrics. Use for slow or bloated tests/CI. Not for one failing test (debugging). | [ci-test-rebuild/MODE.md](ci-test-rebuild/MODE.md) |

## Run a mode

- Explicit form: `$max-test <mode> <task>` or `/skill:max-test <mode> <task>`.
- Honor a named mode within the user's limits. Otherwise choose by outcome.
  For multiple goals, read each required MODE.md once, reuse fixtures, keep
  each gate, and give one report. A single crash goes to `debugging`, product
  performance to `max-fast`, real-user inspection to `max-qa`.
- `<skill-dir>` is this folder; relative links in a mode file resolve from that
  mode's own folder. Node tests for the scripts live in `test/`.

## The gate

[scripts/mutate.mjs](scripts/mutate.mjs) (Node, no dependencies) reads a JSON
list of `{ "file", "find", "replace", "note" }`. It requires each `find` to
occur exactly once, runs the test command on the unmutated code first (it must
pass), then for each entry applies the replacement, runs the command, records
`killed` (non-zero exit or `--timeout`) or `SURVIVED`, and restores the file,
checking its sha256 against the original. Restore also runs on SIGINT, SIGTERM
and exceptions; a failed restore prints where the original bytes were kept.
It prints a table and exits 0 only when every mutant is killed and every file
restored (1: survivor or restore failure; 2: bad input).

Run mutations only for authored tests, in a disposable copy of the tested
revision. Check that the intended assertion failed, not setup or a timeout.
Write the mutations from the claims the new tests make: one per fixed bug (the
fix reverted), one per kept invariant (a change that breaks it), one per
oracle the mode calibrates. Keep the file beside the tests or in the report;
paste the table into the report.

For new tests run `node <skill-dir>/scripts/mutate.mjs <mutations.json> --cmd "<focused test command>"`. Report survivors and unverified cases; only claim coverage for faults caught and restored. For a CI rebuild also run its failure probes.
