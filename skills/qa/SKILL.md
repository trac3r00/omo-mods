---
name: qa
description: "QA modes: dogfood, LoE criteria, pre-release gate, anti-bs audit, ideal-state checklist. Use when work needs one of them. Not for tests or fuzzing (max-test)."
metadata:
  version: "1.3.0"
  status: "unbenchmarked"
---

# qa

One entry point for five QA procedures: dogfooding, level-of-expectation contracts, pre-release gates, anti-bs audits and the ideal-state checklist loop. Each lives in its own mode file. Fuzzing, bug-to-property tests and test/CI rebuilds are `max-test`; order-of-magnitude speed or deletion targets are `max-fast`.

## Pick a mode

| Mode | What it does and when | Procedure |
| --- | --- | --- |
| dft | Dogfood the built product through its real entry points and report journey failures. Use when asked to dogfood a release. Not for code review (review-work). | [dft/MODE.md](dft/MODE.md) |
| loe | Define LoE (Level of Expectation): observable outcomes, scope, and evidence of done. Use for acceptance criteria before work. Not for task plans (ulw-plan). | [loe/MODE.md](loe/MODE.md) |
| preflight | Build one project-specific pre-release gate script mapped to roadmap and Rules.md. Use when asked for a pre-live check. Not for code review (review-work). | [preflight/MODE.md](preflight/MODE.md) |
| checklist | Take existing work to its ideal state: a strict checklist ledger, every gap fixed, done only when `scripts/checklist.mjs` exits 0. Use when existing work must be flawless. Not for new builds (max-build). | [checklist/MODE.md](checklist/MODE.md) |
| anti-bs | Audit a response for invented facts, fake completion, unsupported claims, and order drift. Use for an anti-bs or order audit. Not for code review (review-work). | [anti-bs/MODE.md](anti-bs/MODE.md) |

## Run a mode

- Explicit form: `$qa <mode> <task>` or `/skill:qa <mode> <task>`.
- With no mode named, choose the single row whose Use trigger matches the request.
- If no row matches, say so and name the neighbor skill from the matching Not for clause; never force a mode.
- Read only the chosen MODE.md and follow it as the whole procedure.
- Relative paths and `<skill-dir>` inside a mode file resolve from that mode's own folder.

