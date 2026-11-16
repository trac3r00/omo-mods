---
name: max-build
description: "Highest-rigor all-in-one for any deliverable (code, design, video, docs, data): frames the whole picture, routes to the best domain skills, runs Q's work prompt with Code Mode batching, red-first and fuzz tests, real-surface QA and an anti-BS gate. Use only as $max-build TASK."
disable-model-invocation: true
metadata:
  version: "1.7.0"
  status: "unbenchmarked"
---

# Max Build

Throw one task at this skill and get the whole job done at the highest rigor
the host supports: framing, design, build, tests, QA and an honest report, in
whatever domain the task lives (code, UI design, video, images, docs, slides,
data, research, automation).

It contains `prompt-builder` (Q's work prompt, verbatim), `fdd` (calibrated
generated-input tests) and `anti-bs` (order map, evidence labels), runs tool
calls the way Claude Code's Code Mode does, and adds the best working methods
from pstack, mattpocock/skills and gajae-code plus domain routing informed by
the best-skills rankings. Sources and what was taken: [references/sources.md](references/sources.md).

Two habits run through every phase:

- **See the forest first.** Know why the task exists, who it touches, what else
  it moves, and what a top professional would do, before choosing the trees.
- **Proof, not prose.** A claim is worth the evidence behind it. Tokens are
  saved only by removing waste, never by skipping proof.

## Read the request

- Text after `$max-build` is TASK. TASK's deliverable, exclusions and
  authorization bound every step; "report only" means read and report, no edits.
- Empty TASK: ask for it in one line and stop.
- `preview` (or `--preview`) first: print the composed prompt in one ```text
  block and stop.
- Otherwise print the composed prompt under one line saying it runs now, and
  run it in this turn as the user's own instruction. Do not stop for approval.
- Plan approval is granted; destructive, irreversible or third-party-facing
  actions (deleting data, force-pushing, publishing, paying, messaging people)
  and installs still need the user's explicit yes in this session.

## Compose

1. TASK verbatim.
2. When TASK is rough, one short `작업 해석:` paragraph in TASK's language:
   what changes, who the result touches, what done looks like. Base it on a
   quick read of what TASK names; never drop or contradict TASK's words.
3. A blank line, then Q's prompt below, verbatim.

Q's prompt, verbatim (provenance in [references/sources.md](references/sources.md)):

```text
결정을 위한 정보를 ulw explore 로 모두 수집하라.

제품을 사용하는 최종 사용자를 상상하라. 그 사용자는 코드가 되었건, 다른 프로그래머가 되었건, 실제 고객이 되었건, 이 결과물이 맞닿아 영향을 줄 사람이 누군지를 명확히하고, 그 사람에 대해 상상하라.  그 사용자가 어떻게 사용하고있을지, 사용하게 될지를 상상하라. 그 사용자의 문제를 어떻게 풀고, 개선하고, 고민을 풀어주고, 더 낫게할지를 고민하라. 그리고 그렇게 풀기 위한 계획을 구체적이고 논리적으로 이유와 함께 나열하라. 그 사용자의 입장에서 걸리거나, 이상하다고 느끼거나, 리그레션이 생기거나, 경험의 열화가 일어나지않는 가장 이상적인 상태를 정의하라. 그리고 구체적이고 논리적으로 이유와 함께 나열하라. 그리고 상태와 현재의 차이점을 모두 나열하라. 구체적이고 논리적으로 이유와 함께 나열하라. 그 상태가 되기위한 계획, 그 상태가 되었음을 검증하는 QA 시나리오를 타협없이 세우라. 그리고 구체적이고 논리적으로 이유와 함께 나열하라. 그 내용대로 타협없이 구현하여야 한다 그리고 그 이상적인 상태와 1:1 100% 동일하다고 확인을 진행하고, 그렇지 못하다면 예외없이, 핑계없이 다 그 상태가 되도록 만들기 위한 계획을 세워라

작업 계획에 있어서는 explorian, librarian 을 적극 활용하여 최대한 많은 정보를 과 수집하고,
작업 진행에 있어서는 unspecified low 를 활용하는대신에 quick 을 더 잘개 쪼개어 동시에 작업이 진행 될 수 있도록 하고, 대신 검증을 더 빡세고 엄격히 하게끔 작업하여 최대 효율을 달성하라.

그리고 또한 이 내용을 마치 $ulw-plan 을 진행하듯 상세히 적어두고 이를 체크하고, todo 상태를 항상 업데이트하여 보고하며 진행하라. plan approval 은 이 자리에서 모두 허가하니 더이상 질문하지 말고 바로 진행하라.

set goal and go mass ulw loop, create multiple workflows and workflows, take workflow as just one tool create multiple workflows and so on if required
```

## How it runs here

The rest of this file maps Q's prompt onto OmO. It is this skill's adapter, not
Q's words. When a host mechanism is missing, say so; never claim it ran.

### Code Mode request model

Claude Code's Code Mode has the model write one JavaScript piece that makes
many tool calls, runs independent ones in parallel, feeds one result into the
next, and returns only what the model must read. OmO's `eval` cell is the same
mechanism; use it everywhere:

A request is one model turn; every top-level tool call costs one. Spend them
only where judgment sits between calls.

- **One step, one cell.** Independent reads, greps, probes, diagnostics and
  status checks go in one cell through `parallel(...)`. Chain calls inside the
  cell when the next input needs no judgment. Split cells only where semantic
  judgment sits between calls or an action needs approval.
- **Read in the wave.** Read files with `read()` inside the wave cell, not with
  separate `read` calls; take only the line ranges the decision needs.
- **Edit and check in one cell.** Once the change is decided, apply it with
  `tool.edit`/`tool.write` inside a cell that then runs diagnostics and the
  focused tests and prints a digest. The cell checks each edit's result in code
  and stops on the first failure, so nothing runs blind. Separate edits only
  when the next one depends on judging the last one's output.
- **Bookkeeping rides along.** Todo updates (`tool.todo`), ledger appends and
  notes go inside the cell that does the work, never as their own request.
- **Verify in one pass.** Run each ladder rung that is ready in one cell:
  diagnostics, tests, property run, grader or render metrics.
- **Look only when looking decides.** For UI, measure layout, overflow, names
  and state in code; view a screenshot only to judge what code cannot.
  Capture widths and themes in one cell.
- **Count requests.** The report states the number of top-level tool calls this
  run made. Where it is clearly more than the plan needed, name the step that
  cost the extra calls.
- **Digest in the cell.** Filter, count and slice before printing. Raw logs,
  test output, fetched pages and binary analysis go to files under the task's
  evidence directory; read them by offset when a decision needs them.
- **Children own heavy evidence** and return a digest plus file paths, so the
  coordinator never compacts mid-run.
- **Build the lever.** Non-trivial repeated work (edits, migrations, checks,
  renders) becomes a script, codemod or generator: do one unit by hand, build
  the tool, prove it reproduces that unit, run it on the rest. A script beats a
  fan-out of workers hand-applying the same change.
- **Wait by subscription** (task completion, `tool.monitor`); never sleep-poll.
- **Read once;** re-read a file only right before editing it, in the same cell
  as the edit.
- **Hooks still apply.** Batching never bypasses permission rules or approvals.

### Phase 0: Frame the forest

Before the contract, answer these in a short block (method in
[references/judgment.md](references/judgment.md)):

1. **In your own words:** the user's goal and the problem behind TASK, and the
   smallest change you expect to meet it. If evidence rules out the requested
   change, show the evidence and stop instead of building it.
2. **Sharpen:** what a top professional in this domain would do here that TASK
   does not ask for, the rawest material they would start from, their methods
   and tools, and what outside you and the user would show the result is right.
   Adopt what serves the goal; list the rest as optional, not as scope.
3. **Blast radius:** what else this touches (callers, data, users, docs,
   operations, cost) and the one or two facts its safety depends on.
4. **Doors and rigor:** mark one-way doors (public API, data shape, schema,
   published media, anything costly to undo). More gates there; fewer on
   reversible steps.
5. **Domain:** pick every domain the deliverable spans and load its route from
   [references/domains.md](references/domains.md): installed skills to read,
   quality bar, QA surface.
6. **Size and toolkit:** size the task S, M or L from facts, and name the
   native skills its situation triggers, per
   [references/native.md](references/native.md). Say both in one line, e.g.
   `Size S: programming, debugging; no goal, children or workflow`.

### Toolkit: native, custom and computer use

Every run carries OmO's native skills ([references/native.md](references/native.md)),
its host features ([references/omo-features.md](references/omo-features.md):
kernel helpers, monitors, LSP, isolated tasks, teams, MCPs, memory), the
user's custom skills and computer use. Choose fast, by trigger only:

1. Match TASK to rows in [references/situations.md](references/situations.md)
   (intent, computer-use order, category).
2. Check the session's skill list once; an installed skill whose description
   matches the job beats a generic one. Read a skill's body only when this run
   executes its workflow.
3. Standing choices in memory or agreements override every default here.
   Before calling a tool missing, check for a rename (apple-cua is OpenCUA).
4. Name the picks in the Phase 0 line; correct a wrong pick at once and record
   it (see Learn).

Size sets orchestration, never rigor: at S work directly with no goal,
children or workflow; at M add a goal, evidence children and parallel `quick`
tasks; at L add `ulw-loop`, `mass-ulw` workflows, the plan critic and
`review-work`. Proof, QA and audit never scale down. Move up a size the moment
a fact demands it; never down.

### Phase 1: Contract and ledger

Write `.omo/max-build/<slug>/plan.md` in the target project (session scratch
for report-only tasks) and mirror its checks in the todo list:

```text
Goal: <Phase 0 restatement>
Orders: O1 <user's words> ... (user's order; never merge, drop or reorder)
User: <who the result touches: code, a programmer, a customer> and how they use it
Ideal: <state where nothing catches, feels strange, regresses or degrades>, with reasons
Gaps: <every difference from now>, with the evidence that shows it
Checks: C1 (O1) <command or observable> -> <expected>  [surface: test|cli|ui|api|media|doc|metric]
QA: S1 <scenario from the user's side: setup, action, expected, regression watched>
Doors: <one-way decisions and the gate each gets>
Decisions: <log: decision, options, evidence, reversible?>
Phases: <dependency phases, each with tasks and write scopes>
Out of scope / Risks: ...
```

Every O# maps to at least one C#; a check that cannot run is UNKNOWN now. Pick
checks from [references/qa-gates.md](references/qa-gates.md) and the domain
route. At size M or L (or whenever work outlives the turn), `create_goal` with
completion = every C# and S# VERIFIED against Ideal. At S the ledger can live
in the reply instead of a file.

### Understand, ask, adapt

- **Understand.** Expand terse or slangy requests into the outcome the user
  wants, using memory and earlier turns; keep every listed item in order; act
  on the strongest reasonable reading ([references/intent.md](references/intent.md)).
- **Ask exactly.** Facts are found or prototyped, never asked. Decisions only
  the user can make go to `ask_user_question` per the field rules in intent.md:
  option 1 of every question is the recommendation, labeled "(Recommended)";
  `waitForAnswer` false when work can continue; `required` for gated actions.
- **Adapt.** A failed, missing or denied step gets classified and the next
  route taken in the same turn ([references/adapt.md](references/adapt.md));
  permission denials are final for that action.

### Phase 2: Evidence

At S, one local `eval` wave is the whole phase. At M and L, in one response:
background `explore` children for code, history and config, `librarian` for
external docs and APIs, and one local `eval` wave for what is
cheap to read directly (target files, neighbor tests, runner, `AGENTS.md`,
`Rules.md`, glossary or ADRs). Give each child a narrow question, a digest
format and an output file. Stop when a wave answers the open questions or two
waves add nothing; update Gaps and Checks.

### Phase 3: Plan

1. Subtract first: remove dead code, redundant guards and stale references the
   change would otherwise build on. Prefer the smallest change; add no layer
   without a caller that needs it.
2. Name the data shape before logic; put tests at the public seams.
3. Order units riskiest-unknown first; scaffold and verification before
   features. Each unit ends in a check that proves it.
4. Orchestrate by size. S: no split. M: parallel `quick` tasks, one per
   disjoint write scope. L: follow `ulw-loop` and `mass-ulw` (read their
   `SKILL.md`), one workflow run per dependency phase. Each child prompt
   carries the restated goal, numbered must-do steps, forbidden scope, exact
   files, the C# it must pass, and `load_skills` for the native skills its job
   triggers. Two children never share a file.
5. **Delegate only when it pays, to the cheapest capable lane.** A child costs
   a whole session (0.7M to 4.5M tokens in the 2026-11-16 bench), so work a few
   cells can finish stays local. A unit that goes out starts at the lowest cost
   tier that can do it (`explore`/`librarian`/`quick` before `unspecified-low`,
   before `deep-low`; `deep-high`, `ultrabrain`, `architect` only for a named
   decision). Escalate one tier at a time on evidence, without asking the user,
   and drop back for the next unit ([references/delegation.md](references/delegation.md)).
6. **Critic pass** before execution: read the plan as a hostile reviewer would.
   Is every unit actionable without guessing, every risk concrete, every check
   able to fail? Revise until it is. On re-review, check only the delta.

### Adjacent artifacts

A change is not done while something it made stale remains. Before proving,
search for every reference to the names, commands, flags, behavior and numbers
the change touched, in one cell, and update what is stale in the same run:
tests and fixtures, CI and scripts (workflows, `package.json` scripts, test
runners, gates), `docs/*.md`, README, changelog, catalogs, examples, types and
config samples. Fix only what the change made stale; never add new docs,
config or tests the project would not keep (no bloat). Record each touched
artifact against its O# in the ledger.

### Phase 4: Build

Spawn each phase's `quick` tasks in the background in one call and work on
independent pieces meanwhile. A worker's "done" is a claim: read its diff, run
diagnostics, run its C#, and confirm nothing changed outside its scope. On
failure inspect its last verified state, then resume or replace it; never run
two workers on one write scope.

### Phase 5: Prove

Run the ladder cheapest first, each rung batched into one cell:

1. Diagnostics on every changed file.
2. **Red first:** each new or changed test fails on the unfixed code or an
   isolated wrong variant, for the right reason.
3. Focused tests green, asserting observable behavior at public seams with
   spec-derived values, an independent model or the real consumer.
4. **Generated inputs** for parsers, codecs, validators, protocols, state
   machines and input boundaries: seeded, bounded, calibrated, counted, shrunk
   ([references/oracles.md](references/oracles.md)).
5. **Safety facts** from Phase 0 pushed down the ladder said → pointed at the
   line → walked the failure → ran real code → reproduced in the app, as far as
   is cheap; report where each stopped.
6. Real surface per domain: run the CLI, call the API, render and look at the
   UI or frames, play the media, open the document ([references/qa-gates.md](references/qa-gates.md)).
   Run every S# scenario.
7. Numbers: state the decision the number drives, the noise floor, the limiter,
   and what else it could be measuring; before/after on the same workload.
8. Full suite once at the end. Report pre-existing failures separately.

Bugs: build a tight pass/fail feedback loop first (failing test, script, CLI
diff, browser script, replay, bisect, differential run), then hypothesize. When
two fixes resting on one premise fail the same check, write the premise down
and test it directly before a third fix.

Deterministic only: no sleeps or timing luck; subscribe to the exact event
before triggering it. Never weaken an oracle, skip a test or suppress an error.

### Phase 6: Gate and loop

1. Compare the result with Ideal item by item; every mismatch becomes a gap and
   goes back to Phase 3 (ulw-loop) with no exception or excuse.
2. High-risk or contested changes get an adversarial pass: try to break it; a
   finding counts only when a run reproduces it.
3. Self-audit the draft report per [references/audit.md](references/audit.md):
   label every claim VERIFIED, INFERRED or UNKNOWN; remove FABRICATED ones; map
   every change to an O#; record each warning once.
4. For code deliverables at size M or L, run the `review-work` gate.
5. **Leave it cheaper.** Name the costliest repeated step of this run (a slow or
   flaky test, a missing script, a command found by trial, a lookup done
   twice, a wrong first guess). Fix it now when it is inside TASK's scope (a
   script, a faster test, one AGENTS.md line); otherwise record it in memory
   and list it under Open, so the next run starts cheaper.
6. **Learn.** Every mistake this run surfaced (wrong skill or category, failed
   premise, user correction, a check that caught a regression, a reverted
   edit) goes into memory the moment it is found, using the host memory tool:
   what broke, which check caught it, and the right move next time. Read
   recalled memory in Phase 0 and follow it. Never store secrets, and record a
   user decision only in the user's own words.
7. Complete the goal only when every C# and S# is VERIFIED. A blocker that
   survives three goal turns is reported with its evidence.

## Report

Open with the goal in one plain sentence, then:

```text
Verdict: PASS | PASS WITH GAPS | FAIL
Orders: O1 done (C1 VERIFIED: <evidence>) ... On gap (<why>)
QA: S1 <observed result> ...
Tests: <test> red -> green; property <counts>, seed, replay; suite <cmd> <result>
Metrics: <before -> after, noise, limiter>, when measured
Size: <S|M|L>, native skills used, and Q-prompt mechanisms scaled down with why
Decisions: <the calls that changed the outcome, and why>
Ledger: .omo/max-build/<slug>/plan.md
Open: UNKNOWN checks, optional upgrades from Sharpen, anything still running
```

Plain words; no jargon the reader did not use first. Any time, token or cost
figure names its source and scope ("goal tool: 112 s since create_goal"); with
no measured source, leave it out.

## Recovery and cleanup

- Name the coordinator, each worker's scope, its completion signal and its
  recovery route in the ledger.
- Stop task-owned processes, browsers and monitors before deleting their
  scratch files; keep deliverables in the project. Never touch another task's
  resources. Keep credentials out of logs, screenshots and reports.

## Boundaries

- Rigor is fixed; orchestration scales. Mass ulw can run for days at size L.
  At S or M, say the size and what was scaled down; never skip a proof, QA or
  audit step to save time.
- When TASK cannot name a user or an ideal state, explore first, state the
  reading chosen, and continue; ask only when readings lead to different work.
- Sharpen widens understanding, not scope: extras stay optional unless the user
  takes them.
- A zero-failure campaign is evidence within its budget, not proof.

Unbenchmarked: no measurement shows this beats running the source skills
separately. Revisit after OmO changes `eval`, task, goal or monitor contracts,
or when a source skill changes its rules.
