---
name: max-test
description: "Tests that prove they catch bugs: fixed-bug property tests, invariants, fuzzing, fast CI rebuild. Use for writing or hardening tests. Not for dogfood (qa)."
metadata:
  version: "1.0.0"
  status: "benchmarked: bugs mode ties base at full score in 3 of 3 runs at 1.5x tokens; fixture does not separate the arms (2026-12-09)"
---

# max-test

One entry point for tests that earn their keep. A test counts only when
breaking the code it guards turns it red, so every mode ends at the same
executable gate: a mutation run that re-breaks the code and expects the tests
to catch it.

## Pick a mode

| Mode | What it does and when | Procedure |
| --- | --- | --- |
| bugs | Turn every fixed bug into a property test that fails on the pre-fix code; list implicit invariants, each proven or refuted with a shrunk counterexample. Use for bug-history regression suites or invariant hunts. Not for one live crash (debugging). | [bugs/MODE.md](bugs/MODE.md) |
| fdd | Fuzz-driven development: generated inputs break invariants; shrunk repros become tests. Use for fuzzing parsers or state machines. Not for crashes (debugging). | [fdd/MODE.md](fdd/MODE.md) |
| ci-test-rebuild | Rebuild JS/TS tests and checks as a fast local Bun gate, proven by before/after metrics. Use for slow or bloated tests/CI. Not for one failing test (debugging). | [ci-test-rebuild/MODE.md](ci-test-rebuild/MODE.md) |

## Run a mode

- Explicit form: `$max-test <mode> <task>` or `/skill:max-test <mode> <task>`.
- With no mode named, choose the single row whose Use trigger matches the
  request. If none matches, say so and name the neighbor from its Not for
  clause; never force a mode. Speedups of product code go to `max-fast`.
- Read only the chosen MODE.md and follow it as the whole procedure.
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

Write the mutations from the claims the new tests make: one per fixed bug (the
fix reverted), one per kept invariant (a change that breaks it), one per
oracle the mode calibrates. Keep the file beside the tests or in the report;
paste the table into the report.

Done in every mode when `node <skill-dir>/scripts/mutate.mjs <mutations.json> --cmd "<focused test command>"` exits 0 with every mutant killed, or the report lists each survivor with the reason it stays.
