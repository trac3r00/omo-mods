---
name: max-fast
description: "Make code 10-100x faster or half the size with behavior locked and a measured gate. Use for big speed or deletion asks. Not for slow tests/CI (max-test)."
metadata:
  version: "1.0.0"
  status: "benchmarked: beats base by one check in 3 of 3 runs at about 2x tokens (2026-12-09)"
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
- With no mode named, run `stretch`.
- Read only the chosen MODE.md and follow it as the whole procedure.
- `<skill-dir>` is this folder; relative links in a mode file resolve from that
  mode's own folder.
- The gate is [scripts/measure.mjs](scripts/measure.mjs); its tests are in
  `test/`.

Done when `node <skill-dir>/scripts/measure.mjs compare before.json after.json --min-gain <target> --invariant "<locked tests>"` exits 0, or the report names the measured ceiling with that command's failing verdict.
