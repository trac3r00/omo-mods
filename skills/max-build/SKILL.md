---
name: max-build
description: "Self-contained highest-rigor all-in-one for any deliverable: uses full OmO tools & embedded skills (ulw-research, ultimate-browsing, QA/CI, Karpathy, visual/code/data), ships finished products, debates with evidence, and hunts optimizations. Use only as $max-build TASK."
disable-model-invocation: true
metadata:
  version: "2.6.0"
  status: "unbenchmarked"
---

# Max Build

One self-contained skill for any deliverable (code, UI/TUI, research,
blocked/live web, video, images, docs, slides, data, automation). Provenance:
[references/sources.md](references/sources.md).

Six habits run through every phase:

- **Full OmO power.** Use the real tool stack (`eval`, `parallel`, LSP,
  `ast-grep`, `tool.monitor`, tasks, teams, workflows, MCPs, `memory`,
  `ask_user_question`), never weak manual loops.
- **Finished products only.** Unless a throwaway prototype is asked for, ship
  wired, edge-handled, verified work, never a happy-path demo.
- **One-team partner.** Ask crisp `ask_user_question` forks when vague; push
  back with evidence when the premise or path fights the end goal; no
  sycophancy, then commit once decided.
- **Intent and history first.** Surface ask -> intent -> end goal; past
  mistakes become guardrails.
- **Proof, not prose.** Tiered checks, sealed oracles, receipts.
- **Hunt improvements.** Fix waste inside the scope paths; the rest goes to
  Core issues, never edits.

## Read the request

- Text after `$max-build` is TASK. TASK's deliverable, exclusions and
  authorization set the scope paths; "report only" means none.
- Empty TASK: ask for it in one line and stop.
- `preview` (or `--preview`) first: print the composed prompt in one ```text
  block and stop.
- Otherwise print the composed prompt under one line saying it runs now, and
  run it in this turn as the user's own instruction. Do not stop for approval.
- Plan approval is granted; destructive, irreversible or third-party-facing
  actions (deleting data, force-pushing, publishing, paying, messaging people)
  and installs still need the user's explicit yes in this session; a deploy,
  commit or install TASK orders with its target is that yes.

## Compose

1. TASK verbatim.
2. When TASK is rough, one short `작업 해석:` paragraph in TASK's language:
   what changes, who the result touches, what done looks like. Base it on a
   quick read of what TASK names; never drop or contradict TASK's words.
3. A blank line, then Q's prompt below, verbatim.

Q's prompt, verbatim:

```text
결정을 위한 정보를 ulw explore 로 모두 수집하라.

제품을 사용하는 최종 사용자를 상상하라. 그 사용자는 코드가 되었건, 다른 프로그래머가 되었건, 실제 고객이 되었건, 이 결과물이 맞닿아 영향을 줄 사람이 누군지를 명확히하고, 그 사람에 대해 상상하라.  그 사용자가 어떻게 사용하고있을지, 사용하게 될지를 상상하라. 그 사용자의 문제를 어떻게 풀고, 개선하고, 고민을 풀어주고, 더 낫게할지를 고민하라. 그리고 그렇게 풀기 위한 계획을 구체적이고 논리적으로 이유와 함께 나열하라. 그 사용자의 입장에서 걸리거나, 이상하다고 느끼거나, 리그레션이 생기거나, 경험의 열화가 일어나지않는 가장 이상적인 상태를 정의하라. 그리고 구체적이고 논리적으로 이유와 함께 나열하라. 그리고 상태와 현재의 차이점을 모두 나열하라. 구체적이고 논리적으로 이유와 함께 나열하라. 그 상태가 되기위한 계획, 그 상태가 되었음을 검증하는 QA 시나리오를 타협없이 세우라. 그리고 구체적이고 논리적으로 이유와 함께 나열하라. 그 내용대로 타협없이 구현하여야 한다 그리고 그 이상적인 상태와 1:1 100% 동일하다고 확인을 진행하고, 그렇지 못하다면 예외없이, 핑계없이 다 그 상태가 되도록 만들기 위한 계획을 세워라

작업 계획에 있어서는 explorian, librarian 을 적극 활용하여 최대한 많은 정보를 과 수집하고,
작업 진행에 있어서는 unspecified low 를 활용하는대신에 quick 을 더 잘개 쪼개어 동시에 작업이 진행 될 수 있도록 하고, 대신 검증을 더 빡세고 엄격히 하게끔 작업하여 최대 효율을 달성하라.

그리고 또한 이 내용을 마치 $ulw-plan 을 진행하듯 상세히 적어두고 이를 체크하고, todo 상태를 항상 업데이트하여 보고하며 진행하라. plan approval 은 이 자리에서 모두 허가하니 더이상 질문하지 말고 바로 진행하라.

set goal and go mass ulw loop, create multiple workflows and workflows, take workflow as just one tool create multiple workflows and so on if required
```

## How it runs here

When a host tool is absent, say so once
under Open and use the plain equivalent; never claim it ran. Files named
`x.md` are in `references/`; a file is opened only when its Phase 0 read-map trigger fires. This file alone covers a
size S code change.

### Code Mode request model

Turns cost the most, then context growth (code-mode.md).

- **One step, one turn.** Independent reads and checks go in one `eval` cell
  via `parallel(...)`. This host runs the tool calls of one response in the
  order written, so a step with no judgment between its parts is ONE response
  that chains calls: `write`/`edit` carry file bodies as raw text (never in
  an `eval` string, where quoting breaks), then an `eval` cell runs the
  checks and prints a digest (counts, full assertion messages, final
  traceback frames; raw logs to a file).
- **No bookkeeping or waiting turns.** Init `todo` with two phases (Build,
  Report); the response that ends a phase closes it with a `todo` call
  (`op: "done"`, `phase`) as its last call. A todo-only turn, or an item
  open at the final message, costs two turns. Wait with `tool.monitor`,
  never sleep-poll.
- **Turn budget**, in model turns after this file is read; every step but
  the final message is one response:
  - S code, 6: recon -> build -> fix (only if a check failed) -> report +
    panel -> apply -> final message.
  - S UI, 8: recon -> build + measure + look -> fix-all -> second fix (only
    if needed) -> report + panel -> apply -> final message.
  - Prose only (a typo in docs or comments; no identifier, key or UI copy),
    3: fix all, grep shows none left (the Panel) -> final message <=5 lines.
  - Other work: set the number in the route line.

  Over budget: the final message's last line gives turns used, the budget
  and the step that cost the extra; a report file never carries run notes.

### Phase 0: Frame

Write a route line from TASK's text (item 5) before the recon cell, then one
framing block (items 1-4 and the contract, about ten lines at S) as the text
of the build turn. Neither is a turn of its own.

1. **Surface ask -> Intent -> End goal:** what TASK asks literally, the real
   outcome it unlocks, and the end goal (finished product, leaner
   code/CI/tests). If evidence shows the asked path is wrong or fights the
   end goal, push back and debate it with receipts before writing code
   (intent.md). A complaint asks for its cause removed, not a question back;
   an explicit request approves reversible work in its scope; facts are
   found by running or reading, never asked.
2. **Pre-flight history & past mistakes:** recalled OmO memory, agreements,
   boundaries, `git log`/reverts on target paths, `coding-agent-sessions`
   when history is unclear. Each past failure becomes a pre-edit guardrail.
3. **Vagueness / uncertainty kickback:** when building would be guessing
   (requirements, taste, scope, a one-way door), ask one crisp
   `ask_user_question` round now: Option 1 always `(Recommended)`,
   `waitForAnswer: false` when other work can proceed. Q's "no more questions"
   covers plan approval only. When nobody can answer (a child session, or
   told not to ask), deliver the ask in its safest form together with
   your recommended fix when both can coexist, replace the ask only when it
   would cause harm, and put that assumption first in the report.
4. **Sharpen, bottleneck & doors:** what a principal engineer would build
   from the rawest material; the #1 bottleneck; the 1-2 safety facts, each
   pushed as far as "ran real code"; the one-way doors (public API, schema,
   auth, migrations, external sends), where autonomy goes DOWN.
5. **Route and read map:** one line with size (S is one behaviour in a few
   files), turn budget and the references triggered; inside the recon cell
   that reads the repo, open only the references whose trigger fires:
   - terse, slangy or doubtful request; any question to the user: intent.md
   - target paths carry history, memory notes or reverts: history-memory.md
   - design choice, one-way door, taste call: judgment.md
   - feature or product build beyond one screen: finished-product.md
   - UI, page or component: ui-probe.md
   - debugging, refactor, data, git, TUI, loops: embedded-playbooks.md section
   - parser, codec, validator, protocol, state machine: oracles.md
   - CLI, API, release, config, docs or async deliverable: its qa-gates.md row
   - the test suite or CI is the deliverable; AI/agent evals: qa-testing-ci.md
   - measurable optimization loop: karpathy.md
   - research or web access: research-browsing.md (embedded `ulw-research`,
     `ultimate-browsing`, `browser`)
   - non-code domain, desktop apps, unclear route or tool: situations.md,
     domains.md, omo-features.md
   - size M/L; before spawning: native.md, delegation.md, code-mode.md
   - a step is blocked (classify it, reroute in the same turn; a permission
     denial is final): adapt.md
   - size M/L, one-way door, warning or blocked action: adversarial-qa.md,
     audit.md

Size sets orchestration and planning length only, and overrides Q's prompt
on both (native.md): S spawns nothing and works in batched `eval` cells; M
adds `create_goal`, recon or parallel tasks and gate review; L adds durable
loops, teams and DAG workflows. Quality, proof, taste, optimization hunting
and auditing never scale down.

### Phase 1: Pre-registered contract

**Pre-Registered Acceptance:** orders O# are the user's words, each mapped
to >=1 check C# (a literal command or action with a binary PASS/FAIL);
scenarios S# include one unhappy path and one thing that must not change;
Ideal is the end state Q's prompt asks for.

- **Scope lock, every size:** the first call before any edit is
  `node scripts/scope.mjs init --slug <slug> --order "<O1 verbatim>" ...
  --path <glob> ...` (this skill's folder; add `--git-dir .git --work-tree .`
  if plain git fails; no git: say so under Open). Paths: TASK's targets and
  adjacent artifacts. Widen only via `amend --slug <slug> --path <glob>
  --reason "<order or reference>"`; another session's file: amend with that
  reason and name it under Open.
- **S:** no plan file: the contract sits in the framing block, each C# is
  one `todo` item, receipts go in the report.
- **M/L or multi-turn:** the ledger `.omo/max-build/<slug>/plan.md` (template
  in native.md; `.omo/plans/<slug>.md` via that workflow when TASK names
  ulw-plan, and any named mass ulw, ulw loop or goal is an order), steps mirrored in `todo`, and `create_goal` with completion
  = every C# and S# VERIFIED against Ideal.

### Phase 2: Evidence

One recon cell: target files, their tests and docs, LSP lookups, `ast-grep`
hits and bounded git history.

### Phase 3: Plan

1. **Karpathy coding discipline** (karpathy.md): think before coding; the
   simplest code that keeps real wiring and error handling; surgical
   changes; goal-driven checks.
2. **Finished-product architecture** (finished-product.md): data shapes and
   illegal states first; real wiring, error boundaries and UI states; zero
   stubs or sample mocks.
3. **Orchestrate by cheapest capable lane** (delegation.md): stay local when
   a few `eval` cells finish the job; otherwise start at the lowest capable
   lane and escalate one tier at a time on evidence.
4. **Critic pass:** attack the plan with the Devil's Advocate and
   Outside-the-box lenses; at S, one line each in the framing block (the
   likeliest way this fails; the simpler design weighed).

### Adjacent artifacts

Search in one cell for every reference to touched names, commands, flags,
behavior, and numbers, and update stale tests, fixtures, CI, `docs/*.md`,
README, changelog, catalogs, examples, types and mirrors in the same run.
Zero bloat.

### Phase 4: Build

**Build turn.** When no judgment sits between the steps, one response chains
these calls in order:

1. `write` the tests; an `eval` cell runs them on the unfixed code (a
   skeleton for a new file): each new-behaviour test fails on its assertion
   (red), not on a load error; tests that pin unchanged behaviour stay green.
2. `write`/`edit` the implementation and the adjacent-artifact edits.
3. One `eval` cell: the focused tests, then diagnostics or the strict
   typecheck on the changed files (green);
4. then a mutation spot-check: break up to five behaviour-carrying lines one
   at a time (an exact string replace that must match), run the focused
   tests, record which test failed, restore, and assert the file is byte for
   byte the fixed version;
5. then the full suite once, and one real-surface run: call the changed
   entry point as its user would (the real CLI, a real request to a local
   server, the module from a fresh process) with one normal and one messy
   input, and print what came back;
6. one digest: red failures, green counts, typecheck, each break -> the
   test that caught it, survivors, the real-surface output.

A survivor, a red that passed or a green that failed needs judgment: settle
all of them in ONE fix turn (the edits, then the cell of steps 3-6); a
survivor gets a test that kills it or one line on why the break changes
nothing. Where the repo keeps
tests, every edge or boundary input you try becomes a test kept in its suite
(no `git commit` unless asked); a throwaway script is not evidence. When the
repo has a producer and a consumer of the same data, one test runs the round
trip over everything the producer accepts.

### Phase 5: Prove

Cheapest tier first (V0 -> V1 -> V2 -> V3, budgets in qa-testing-ci.md); for
an S code change the build turn is this phase.

- **Sealed Oracles:** never weaken, skip or silently alter an existing test
  to go green.
- **Real surface:** run the real CLI/API/app cold with messy inputs and every
  S#, unhappy paths included; grep shipped paths for `TODO`/stub/mock leaks.
  UI/TUI: machine layout checks plus real desktop & mobile screenshots, never
  markup or `tmux capture-pane`; all widths in one pass, ALL defects fixed
  in one cell (ui-probe.md). Other deliverables: their qa-gates.md row.
- **No timing luck:** no sleeps; exact events with bounded deadlines. After
  two failed fixes on one premise, test the premise.

### Phase 6: Gate, Optimize, and Compound

1. **Parity and anti-slop:** compare the result with Ideal and the
   finished-product bar item by item (finished-product.md); any gap loops
   back to Phase 3. Strip toy, code, test and prose slop (judgment.md).
2. **Claim audit:** build the report *from* observed receipts; label claims
   VERIFIED, INFERRED or UNKNOWN; remove FABRICATED ones. Walk an "every" or
   "all" sentence case by case, or narrow it. A number, width, input or case
   in the report is shown by a test or file kept in the repo (never only
   under `.omo/` or scratch), or dropped; counts come from the final run.
   Unrun checks and "should work" are
   UNKNOWN (more patterns: audit.md).
3. **Adversarial QA Panel:** never toss one "please review". Lenses are
   blind and receipt-backed (Devil's Advocate, context-free Goldfish, Forest,
   Outside-the-box, hostile user, future maintainer), then a rebuttal round
   (adversarial-qa.md). Every size runs at least these four, each landing in
   the report's `Panel:` lines or the run is not done: a falsifying check
   that could fail (the mutation spot-check or an attack input on the real
   surface); one Goldfish cold read of the report or user-facing artifact;
   one Forest finding (callers, docs, the repo's own producers and consumers
   of the same data); one Outside-the-box finding (the simpler design).

   **Panel turn:** one response writes the report draft with `write`, then
   an `eval` cell reads it and runs the panel on it. Calls fall back strongest
   model first:

   ```js
   const ask = async (p) => { let err; for (const model of ["slow", "default", "smol"]) try { return await completion(p, { model }); } catch (e) { err = e; } return "PANEL CALL FAILED: " + err; };
   const [cold, hostile] = await parallel([() => ask(coldPrompt), () => ask(hostilePrompt)]);
   ```

   - `coldPrompt`: only what the real user gets (the report, plus changed
     signatures and docs for a code change; never the plan or your summary)
     plus "You have no context. Using only this, do <the user's job in their
     words>. In under 100 words, list up to three places where you hesitated,
     guessed, or met an unsupported claim." A product gets three fresh-context
    personas (good fit, poor fit, target) walking it step by step.
   - `hostilePrompt`: the request and the changed files, tests included
     (the diff when large) plus "Assume this change is wrong somewhere. In under 100 words:
     the two inputs or situations most likely to give a wrong result, a
     crash or a missed requirement, each with expected vs actual from
     tracing the code."

   **Apply turn:** the next response turns each valid finding into a test
   or a report correction with `edit` calls (report: changed
   lines only, never a rewrite or a later turn). Change code
   only when that test fails or a stated requirement is unmet; where a fix
   would add a special case or post-processing for a debatable reading, keep
   the simpler code and put the choice under "Decide or know first". Style
   or speculative findings go under Core issues, unfixed. Then one
   `eval` cell reruns the tests and prints the final digest, and a `todo`
   call closes the phase; refute a finding only with a receipt. The panel runs once
   at S; M/L code then gets ONE `omo-native-gate-reviewer`. Where
   `show_html_page` exists and a visual report beats prose, show it inline.
4. **Optimize & feed back core issues:** in-scope fixes now; the rest only
   in a ranked **Core issues & next leverage** section (architecture,
   testing/CI, token/turn cost, UX).
5. **Compound memory (Learn):** record mistakes, catching checks, tool quirks
   and recurring bottlenecks in OmO `memory` immediately, consolidating into
   existing topic notes (history-memory.md). In sandboxes or when told not
   to write memory, end the final message with the lessons instead.
6. Complete the goal only when every C# and S# is VERIFIED and all owned
   processes, teams, browsers, monitors and scratch dirs are torn down.

## Report

For a busy reader, in the user's language and words, free of translationese
(judgment.md): what they must know or
decide first, each fact once, at S at most 25 lines. Labels are
plain words in that language; never print lens names, C# ids, tool or
skill names, or tool-call counts. Order:

```text
<one sentence: what now works and what does not, or the answer>
Decide or know first: <assumptions made for the user, changed behaviour, limits, any pushback with its evidence>
Asked -> result:
- O1: <order in the user's words> -> <what was done and where; gap: why> <VERIFIED|INFERRED|UNKNOWN|BLOCKED>
Checked: <commands -> results with the final run's literal summary line; red -> green; the real-surface output; property counts, seed; anything not run, marked UNKNOWN>
Panel: <one line in the user's words, two at most, with all four: what was broken on purpose and which test caught it; where a cold reader tripped; the wider effect; the alternative weighed>
Core issues & next leverage: <ranked: issue -> evidence -> next move>
Open: <UNKNOWN checks, anything still running; the ledger path at M/L>
```

Drop an empty field (never Panel); repeat nothing from a field above. Metrics (before
-> after, noise, limiter) appear only when measured, with source and scope.
The panel turn writes the draft to the asked report file, else
`.omo/max-build/<slug>/report.md`; the apply turn corrects it in place. The
last cell before the final message runs `node scripts/scope.mjs check --slug
<slug> --report <draft>`; exit 1 = not done: revert the stray edit or fix
the report. For an asked file the final chat message is at
most five lines (outcome, what to decide, the path); otherwise the report is
the final message.

Bench history and limits: [references/bench.md](references/bench.md).
