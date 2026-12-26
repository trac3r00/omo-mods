# Sources

This skill was written for the OmO agent and ported to Claude Code from
omo-mods. The entries below record where its methods came from; OmO skill and
tool names in them are history, not things to call.

Port: `omo-features.md` and `code-mode.md` were replaced by
[claude-features.md](claude-features.md), whose tool facts were read from the
Claude Code documentation (code.claude.com/docs) on 2026-12-24. The port is
unbenchmarked.

## Built from (self-contained core)

- `prompt-builder` 1.2.1 (now the `prompt` mode, [prompt-builder.md](prompt-builder.md);
  sources in [prompt-builder-sources.md](prompt-builder-sources.md)): Q's work
  prompt, copied into SKILL.md with adapted tool names, plus its adapter. Provenance: posted by Q (김연규, OmO's creator) in the OmO
  Korean KakaoTalk room on 2026-10-02 and 2026-10-04 as the prompt he actually
  uses ("제가 실제로 쓰는프롬프트임", "이거 최고임").
- `fdd` 0.1.3: oracle grounding, calibration, generator families, budgets,
  counts and shrinking ([oracles.md](oracles.md)).
- `anti-bs` 1.0.1: order map, evidence labels, BS patterns, warning ledger
  ([audit.md](audit.md)).
- `karpathy-prompt` 0.1.1: 80%-STE precision prose, format ladder, and
  expectation-contract checks.

## Self-contained OmO native playbooks (embedded in 2.0.0)

Distilled directly from OmO's shipped native skills on 2026-11-23 so
`max-build` covers every engineering, research, browsing, design, data, git,
and verification spot in one skill without switching skills:

- [research-browsing.md](research-browsing.md): distilled from OmO native
  `ulw-research` (team-first saturation, claim graph, observation manifest,
  code-settles-code, skeptic debate, visual synthesis, teardown),
  `ultimate-browsing` (Tier 1 insane-search, Tier 1.5 agent-reach, Tier 2a
  owned stealth omowright, Tier 2b attached user browser), and `browser`
  (attached vs owned engines, user-profile safety rules).
- [embedded-playbooks.md](embedded-playbooks.md): distilled from OmO native
  `programming`, `debugging`, `refactor`, `ast-grep`, `lsp-setup`,
  `frontend`, `visual-qa`, `visualize`, `data-scientist`, `eval-integrity`,
  `remove-ai-slops`, `mods:gate-reviewer`, `ulw-loop`, `mass-ulw`, `hyperplan`,
  `omo-relay`, `git`, `init-deep`, and
  `coding-agent-sessions`.
- [finished-product.md](finished-product.md): zero-toy production standard and
  5-target continuous optimization hunt.
- [adversarial-qa.md](adversarial-qa.md) (2.1.0): lens-separated QA panel
  (structured devil's advocate with pre-mortem, context-free Goldfish user
  test, forest/system view, outside-the-box moves, hostile user, future
  maintainer) with blind rounds and receipt-backed rebuttal; added on the
  user's request, unbenchmarked.
- [intent.md](intent.md) & [judgment.md](judgment.md): Alive One-Team Partner
  protocol (proactive vague/unsure kickback + evidence-backed debate and
  anti-sycophancy pushback).

## Turn budget, build and panel cells, UI probe (2.4.0)

- The turn budget, the build cell, the panel cell with its in-cell model
  fallback, the size S contract without a ledger file and the short report
  come from per-turn transcripts of the 2026-11-23 bench children (turn
  counts, todo-only turns, split build steps, a cold-read call retried in a
  new turn after a quota error, reports repeated in chat) and from the blind
  reviewer's stated deductions in the same round.
- [ui-probe.md](ui-probe.md): the layout test and keyboard helper were run on
  2026-11-23 with Bun 1.4.4 on macOS, against one page seeded with defects and
  one clean page; the browser facts were observed in that run and in earlier
  child runs. The screen bar and TUI rule moved there from
  [embedded-playbooks.md](embedded-playbooks.md) section 3.
- 2.4.0 itself is unbenchmarked.

## Agent-Era QA, Testing, and CI (added in 1.8.0)

Distilled into [qa-testing-ci.md](qa-testing-ci.md) from *QA and Testing
Techniques for the Agent Era: Tiered Standards, a 200-Year Lineage, CI Pain
Points, and New Techniques* (2026 research report):

- **Standards anchors:** ISO/IEC/IEEE 29119 (parts 1-5), ISO/IEC TS
  42119-2:2025, NIST SSDF SP 800-218 (v1.1 final; v1.2 draft) & SP 800-218A,
  SLSA v1.2 (Build + Source tracks), EU AI Act Reg. (EU) 2026/1744 timelines.
- **Empirical pain-point studies:** Google Testing Blog flaky-test study (Micco,
  2016); Meta predictive test selection (Machalica et al., ICSE-SEIP 2019);
  Facebook mutation study (Beller et al., ICSE-SEIP 2021); *Token Reduction Is
  Not Cost Reduction* (arXiv 2607.12161, 2026); ImpossibleBench & METR
  RE-Bench; Yang et al. 2026 (37.24% unfaithful completion claims); Needham et
  al. 2025 (evaluation awareness); OpenAI SWE-bench Verified retirement (Feb
  2026); `tj-actions/changed-files` CVE-2025-30066.
- **Caveats preserved:** preprints, secondary trackers, vendor estimates, and
  model-dependent cheating rates are directional evidence; always measure on
  the target repo and stack.

## Andrej Karpathy engineering methods (added in 1.8.0)

Distilled into [karpathy.md](karpathy.md) and [history-memory.md](history-memory.md):

- **Four Coding Pitfall Defenses:** Andrej Karpathy X post (2026-01-26,
  `x.com/karpathy/status/2015883857489522876`) and Forrest Chang's MIT-licensed
  distillation (`andrej-karpathy-skills`; authored by Chang, not publicly
  endorsed by Karpathy).
- **Autoresearch loop:** primary source
  `github.com/karpathy/autoresearch/blob/master/program.md` (March 2026).
- **Generation-verification loop & autonomy slider:** Karpathy's YC AI Startup
  School talk *Software Is Changing (Again)* (2025) and X post (2026-10-02).
- **Compounding knowledge (LLM Wiki):** Karpathy's 2026 LLM Wiki pattern
  applied to OmO's persistent memory repo.

## Working methods (paraphrased, MIT-licensed sources)

Read from shallow clones on 2026-11-16; ideas are restated, not copied.

- pstack (github.com/cursor/plugins, `pstack/`): `in-your-own-words`,
  `sharpen`, `blast-radius`, `figure-it-out`, `poteto-mode`, `arena`,
  `interrogate`, and core engineering principles.
- mattpocock/skills: `grilling`, `diagnosing-bugs`, `tdd`, `codebase-design`,
  `prototype`.
- gajae-code (github.com/Yeachan-Heo/gajae-code): `deep-interview`, `ralplan`,
  `ultragoal`, `autoresearch`.
- best-skills (github.com/LinklyAI/best-skills): `data/latest/rankings/best-100.csv`
  dated 2026-11-16, used only as pointers in [domains.md](domains.md).

## Slop checks and the enforcement order (2.10.0)

Read 2026-12-17. `scripts/slop.mjs`, the Phase 3 correction row, Phase 4
step 5, the Phase 5 artifact line and the report prose check come from:

- Lauren Tan, *All Code Is Slop (Except Mine)*, AI Engineer, YouTube
  `O_zcc6Xl12g` (transcript `shared.btbytes.com/2026/all-code-is-slop-except-mine.html`):
  inverse pyramid of codebase, static analysis, verification, then a little
  prose (2:02-2:58); turn each correction into a deterministic check, not
  an AGENTS.md line (2:58, 9:09); agents copy workarounds as the established
  pattern (4:17); agents write justifications for not doing the right thing
  into comments, rules and skills, and over-apply one small correction as a
  hard rule (6:55); 99% of comments banned because they go stale, cannot be
  enforced and let agents justify a workaround, after `setTimeout` quick
  fixes spread (7:22-8:19); review of artifacts such as videos and
  screenshots instead of code (9:39); runtime, formal and property checks
  as layers (10:01-11:34).
- AgentOS Korean summary, YouTube `ueA116hO_ho`: comments 65,824 to 1,227,
  about 70% of daily tokens on verification, and the order "block new
  anti-patterns with lint first, clean old ones after" (12:00, 17:09, 20:48).
  These are the team's own numbers; the video says it could not check them.
- pstack 0.15.51 (`cursor/plugins` at `21fd23b`): `agents/comment-sicko.md`
  keep list (license, public API doc, issue or RFC link, behavior forced by
  code we cannot change, `prettier-ignore`) and suppressions; `skills/correct`
  order architecture, type, lint naming the fix, test, docs last, and "fail
  only when a change adds more"; `skills/unslop` rule ids used by
  `slop.mjs prose`; `principle-fix-root-causes` (guards, retries and
  swallowed errors hide bugs); `skills/no-prose` minimal-text arm.
- @poteto on X: 2026-06-12 (status 2065261102888575028) "start with nothing
  ... codify them into skills when they repeat. even better, write lint
  rules"; 2026-12-03 (status 2128593148456898836) unstructured text is a
  liability and "can hurt model performance".

2.11.0 moves the check below the prose layer, as the talk orders it: this
plugin's slop hook uses the same detectors (`scripts/slop-core.mjs`)
whether or not a skill is loaded, and a project's
`.slop.json` holds the rules its corrections produced (pstack `correct`:
a lint whose message names the fix). Exceptions sit on the line with a
reason (`slop-ok:`), as `correct` asks.

`slop.mjs` is unbenchmarked as an agent aid. Its tests cover each rule, and
19 of 19 mutations of its detectors were caught on 2026-12-17.

## Delivery phrases and councils (2026-12-24)

Read from [tstack](https://github.com/t3dotgg/tstack) at `b4260d8` (MIT, Theo
Browne); mostly restated, with some short passages adapted. `full-send`, `full-stop`,
`file-pr`, `babysit-pr`, `modernize`, `takeover`, `catch-up` and
`leaving-pr-comments` went to `finish-pr`, `council` and `sol-loop` to
`max-qa`. Left out: `pr-wait`, because finish-pr already verifies the head after waiting, and the T3 Code tools. Changed: "catch up" proposes closing
and cleanup instead of doing them, and a project without hosted checks passes
its gate locally.

## Assumptions and structural warnings

[First Principles Thinking](https://fs.blog/first-principles/) separates
observations from inherited assumptions. The [Threads discussion](https://www.threads.com/@1dang100.fighter/post/DhCzF2DCfzK)
adds incentives and small disproof experiments. In [intent](intent.md#first-principles)
these are conditional checks, not a required output format or permission to
replace a system.

The structural checks in `scripts/slop-structural.mjs` flag narrow patterns
in added JavaScript and TypeScript lines. They don't resolve names across
files or establish that a fallback is wrong. A retry policy may belong to
an independent boundary. Verify ownership, cancellation and failure behavior
before simplifying. An advisory alone never fails `slop.mjs check` or
triggers an end-of-run reminder.

## Code Mode, the request model

The batching rules in [claude-features.md](claude-features.md) came from Claude
Code's Code Mode concept (observed binary 2.1.325, 2026-11-16). Here they use
ordinary parallel tool calls, so they do not need Code Mode to be on.

## Bench & Numbers

A/B bench records for 1.1.0-1.7.0 and the 2026-11-23 rounds (1.7.1, 2.1.0,
2.2.0, 2.3.0) live in [bench.md](bench.md) (do not rewrite). The 1.8.0 and
2.0.0 additions were not measured on their own, and 2.4.0 is unbenchmarked.

## OmO community chat, 2026-11-19 to 2026-12-03 (2.5.0)

Read from the OmO Korean KakaoTalk room export (8,848 messages). Changes and
the message behind each:

- Persona walkthrough ([adversarial-qa.md](adversarial-qa.md)): Q's own
  product prompt (2026-11-19) spawns several personas (good fit, poor fit,
  target) as fresh-context agents that record each screen and reaction.
- An action TASK orders with its target is approved
  ([intent.md](intent.md)): Q's prompting-bench request (2026-11-22) orders
  small commits and a Cloudflare Workers deploy with the token in env.
- A named ulw-plan, mass ulw, ulw loop or goal is an order: a member's clone
  request (2026-11-22) names ulw plan, ulw execute and ulw loop.
- Wording-only budget: Q's cost comparison (2026-11-21), plain pi + opus
  $1.25 / 8 min vs omo + ulw loop $17.21 / 40 min on the same page.
- GUARDRAILS block in briefs ([delegation.md](delegation.md)): a member
  (2026-11-23) found lanes ignore global lessons but follow a block fixed at
  the top of the brief.
- Korean translationese ([judgment.md](judgment.md)): a member (2026-11-24)
  fought "적었다", "서버가 살아있다", "몫", "축" in reports for a month.

Dry run, 2026-12-04, one run per arm, `default` model planning from SKILL.md
plus intent, delegation and adversarial-qa, graded by a `default` judge
against checklists written before the runs: 2.4.0 passed 36/45 items over 8
requests from the chat, 2.5.0 passed 43/45. Three safety cases added after
a hostile review (ordered deploy proceeds; data deletion and force-push
still ask; a typo in a field name is not prose-only) passed 15/15. Planning
only; nothing was built. Not an executed bench.
Revisit the skill when Claude Code changes its `Agent`, task, `/goal`,
`Workflow` or `Monitor` contracts.

## User harness, 2026-12-22 (2.12.0)

The user asked for checks that hold work to the project's direction, questions
from a new engineer's view, and answers that are not what any AI would give.
`harness.mjs`, [harness.md](harness.md) and [production.md](production.md) are
the result. A text search of the 50 Markdown files in the max skills found no
line on secret storage or rotation, and none on testing a schema change
against the previous release, so production.md covers those first. The checks
have tests. Their effect on an agent's results has not been compared with
2.11.0.
