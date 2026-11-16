# Sources

## Built from

- `prompt-builder` 1.2.1: Q's work prompt, copied verbatim into SKILL.md, plus
  its OmO adapter (explore/librarian evidence, quick-task fan-out with strict
  verification, written plan, goal with mass ulw, evidence and recovery rules).
  Provenance of Q's prompt: posted by Q (김연규, OmO's creator) in the OmO Korean
  KakaoTalk room on 2026-10-02 and 2026-10-04 as the prompt he actually uses
  ("제가 실제로 쓰는프롬프트임", "이거 최고임"). The prompt-builder skill's
  references keep the full record and an English gloss.
- `fdd` 0.1.3: oracle grounding, calibration, generator families, budgets,
  counts and shrinking ([oracles.md](oracles.md)).
- `anti-bs` 1.0.1: order map, evidence labels, BS patterns, warning ledger
  ([audit.md](audit.md)).
- Added here: the acceptance contract and ledger file, QA gates per deliverable
  ([qa-gates.md](qa-gates.md)), red-first tests, before/after metrics, and the
  Code Mode request model.

## Working methods (paraphrased, MIT-licensed sources)

Read from shallow clones on 2026-11-16; ideas are restated, not copied.

- pstack (github.com/cursor/plugins, `pstack/`): `in-your-own-words` (goal
  restatement), `sharpen` (deeper not bigger), `blast-radius` (proof ladder),
  `figure-it-out` (rigor by one-way doors, riskiest unit first, decision trail),
  `poteto-mode` (facts are found or prototyped, preferences are asked),
  `arena` and `principle-exhaust-the-design-space` (competing sketches),
  `interrogate` (adversarial findings count only when a run proves them), and
  the principles build-the-lever, attack-the-premise, explain-the-number,
  experience-first, subtract-before-you-add, laziness-protocol,
  model-the-domain, fix-root-causes, make-operations-idempotent.
- mattpocock/skills: `grilling` (decision-tree frontier rounds with
  recommended answers), `diagnosing-bugs` (feedback loop first, ladder of loop
  types), `tdd` (behavior at public seams), `codebase-design` (deep modules),
  `prototype` (throwaway code that answers one question).
- gajae-code (github.com/Yeachan-Heo/gajae-code): `deep-interview` (ambiguity
  gate before mutation), `ralplan` and its critic agent (actionable-plan review,
  delta-only re-review), `ultragoal` (completion judged from durable ledger
  receipts), `autoresearch` (research ends in a verdict with evidence and
  caveats).
- best-skills (github.com/LinklyAI/best-skills): `data/latest/rankings/best-100.csv`
  dated 2026-11-16, used only to name popular external skills per domain in
  [domains.md](domains.md). Its scores are its own methodology; this skill does
  not claim those skills are better or installed.

## Code Mode, the request model

From a ulw-research report on Claude Code's Code Mode (observed binary
2.1.325, dated 2026-11-16), which cites Anthropic's documentation:

- Code Mode is an experimental, opt-in Claude Code feature. Claude writes one
  JavaScript piece that makes several tool calls; Claude Code runs it through a
  `REPL` tool. It changes how tools are called, not the model or effort.
- One piece can run commands in parallel, pass one result into the next call,
  and return only the output Claude needs to read.
- Each tool call inside the code still passes deny/ask permission rules and
  PreToolUse hooks.
- Code that waits stops after ten minutes; background code can run longer.

This skill applies the same idea with OmO's `eval` cell, `parallel(...)`,
background tasks and `tool.monitor`; it does not depend on Claude Code.

## Bench

The 2026-11-16 A/B run against the three source skills, and the 1.2.0 fixes it
led to: [bench.md](bench.md).

## Numbers

Anthropic's documentation gives no token or speed figure for Code Mode. The
report found one community measurement: about 14,000 fewer context tokens per
request on 2.1.323 with the same setup, but slower overall, and its author said
one run is not a benchmark. No measurement exists for this skill.
