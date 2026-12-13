---
name: max-fast
description: "Speed up code or shrink it without breaking behavior. Use for latency, throughput or deleting half the code. Not for slow tests or CI (max-test)."
metadata:
  version: "1.1.0"
  status: "1.0 speed benchmark only; new selection behavior not yet compared"
---

# max-fast

One entry point for order-of-magnitude work on a codebase: "make this 100x
faster", "delete half of this without breaking anything". It aims an order of
magnitude past the ask, locks behavior first, and accepts only a result that a
script measured.

## Pick a mode

| Mode | What it does and when | Procedure |
| --- | --- | --- |
| stretch | Raise speed (10x-100x) or cut size (half the lines, files, deps) under locked tests and the measure gate. Use for any big speed or deletion ask. Not for a minimal patch or slow CI (max-test). | [stretch/MODE.md](stretch/MODE.md) |

Speed and deletion share one mode: both run the same lock, contract, gate and
report, and the mode's axis table picks the target and proof bar.

## Run a mode

- Explicit form: `$max-fast <mode> <task>` or `/skill:max-fast <mode> <task>`.
- For plain requests and `$max-fast <task>`, identify the costly user operation
  and what must not change. Select the available profiler, domain skills and
  correctness tests that observe that operation. Slow tests/CI go to `max-test`.
  For diagnosis only, report a measured baseline and bottleneck without editing.
  For safety alone with no performance goal, use `max-qa` or `max-test` instead.
- Otherwise run `stretch` without asking for a mode. Keep the user's target
  distinct from a more ambitious experiment. Never trade correctness for speed.
- Read only the chosen MODE.md and follow it as the whole procedure.
- `<skill-dir>` is this folder; relative links in a mode file resolve from that
  mode's own folder.
- The gate is [scripts/measure.mjs](scripts/measure.mjs); its tests are in
  `test/`.

For optimization, finish when `node <skill-dir>/scripts/measure.mjs compare before.json after.json --min-gain <target> --invariant "<locked tests>"` exits 0, or report the measured ceiling with that command's failing verdict.
