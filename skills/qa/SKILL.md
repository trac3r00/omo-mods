---
name: qa
description: "QA modes: fuzzing, dogfood, LoE criteria, pre-release gate, anti-bs audit, test/CI rebuild. Use when work needs one of them. Not for building (max-build)."
metadata:
  version: "1.1.0"
  status: "unbenchmarked"
---

# qa

One entry point for seven QA procedures: fuzz-driven development, dogfooding, level-of-expectation contracts, pre-release gates, anti-bs audits, CI test rebuilds and order-of-magnitude stretch targets. Each lives in its own mode file.

## Pick a mode

| Mode | What it does and when | Procedure |
| --- | --- | --- |
| fdd | Fuzz-driven development: generated inputs break invariants; shrunk repros become tests. Use for fuzzing parsers or state machines. Not for crashes (debugging). | [fdd/MODE.md](fdd/MODE.md) |
| dft | Dogfood the built product through its real entry points and report journey failures. Use when asked to dogfood a release. Not for code review (review-work). | [dft/MODE.md](dft/MODE.md) |
| loe | Define LoE (Level of Expectation): observable outcomes, scope, and evidence of done. Use for acceptance criteria before work. Not for task plans (ulw-plan). | [loe/MODE.md](loe/MODE.md) |
| preflight | Build one project-specific pre-release gate script mapped to roadmap and Rules.md. Use when asked for a pre-live check. Not for code review (review-work). | [preflight/MODE.md](preflight/MODE.md) |
| anti-bs | Audit a response for invented facts, fake completion, unsupported claims, and order drift. Use for an anti-bs or order audit. Not for code review (review-work). | [anti-bs/MODE.md](anti-bs/MODE.md) |
| ci-test-rebuild | Rebuild JS/TS tests and checks as a fast local Bun gate, proven by before/after metrics. Use for slow or bloated tests/CI. Not for one failing test (debugging). | [ci-test-rebuild/MODE.md](ci-test-rebuild/MODE.md) |
| stretch | Raise one target by an order of magnitude (100x faster, half the code, every fixed bug as a test, invariants proven or refuted) under a locked invariant and a proof bar. Use only when the user names it. Not for a minimal patch. | [stretch/MODE.md](stretch/MODE.md) |

## Run a mode

- Explicit form: `$qa <mode> <task>` or `/skill:qa <mode> <task>`.
- With no mode named, choose the single row whose Use trigger matches the request. `stretch` is the exception: it runs only when the user names it.
- If no row matches, say so and name the neighbor skill from the matching Not for clause; never force a mode.
- Read only the chosen MODE.md and follow it as the whole procedure.
- Relative paths and `<skill-dir>` inside a mode file resolve from that mode's own folder.
- The Node test for the ci-test-rebuild mode lives in `test/` beside this file, not in the mode folder.
