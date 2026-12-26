---
name: max-build
description: "Build and verify a finished deliverable end to end; modes prompt and master. Use for feature or product work. Not for QA alone (max-qa)."
metadata:
  version: "2.13.0"
  status: "unbenchmarked"
---

# Max Build

Start with the operation the user wants to perform. Follow it to the place
that decides the result. Verify it where the user would notice a difference.
This applies to code, interfaces, research, web, media, docs, data and automation.

**Automatic selection:** TASK is the original request. Go to Phase 0. Do not
print a prompt, infer approvals or treat ordinary words as mode selectors.
If another workflow owns this run, reuse its goal, plan and checks. A build
owns its verification even when several Max skills contribute.

**Explicit `/mods:max-build`:** inspect the first argument.

| Argument | Action |
| --- | --- |
| `prompt ask <idea>` | Write a sharper request with [anti-algorithm.md](references/anti-algorithm.md) only, then stop. |
| `prompt [preview] <task>` | Follow [prompt-builder.md](references/prompt-builder.md) only. Source: prompt-builder-sources.md. |
| `master [FOCUS]` | Rework the project from past requests using [master-prompt.md](references/master-prompt.md) only. It uses master-prompt-article.md and master-prompt-sources.md. |
| `harness [init]` | Run the pass, or draft `.harness.json`, from [harness.md](references/harness.md) only. |
| `preview` or `--preview` | Compose the remaining task, print one fenced `text` block and stop. |
| Other | Compose the entire task, say it runs now, print it and execute in this turn. |

When composing, ask for a missing TASK and stop. Use TASK verbatim. For a
rough request, inspect the named material and append one short `작업 해석:` paragraph
in its language stating who needs which change and how to tell it worked.
Then add a blank line and the exact text below, Q's prompt with its tool
names changed to Claude Code's. Plan approval covers only
the plan. Follow the user's limits even when the template is broader.

```text
결정을 위한 정보를 Explore 에이전트로 모두 수집하라.

제품을 사용하는 최종 사용자를 상상하라. 그 사용자는 코드가 되었건, 다른 프로그래머가 되었건, 실제 고객이 되었건, 이 결과물이 맞닿아 영향을 줄 사람이 누군지를 명확히하고, 그 사람에 대해 상상하라.  그 사용자가 어떻게 사용하고있을지, 사용하게 될지를 상상하라. 그 사용자의 문제를 어떻게 풀고, 개선하고, 고민을 풀어주고, 더 낫게할지를 고민하라. 그리고 그렇게 풀기 위한 계획을 구체적이고 논리적으로 이유와 함께 나열하라. 그 사용자의 입장에서 걸리거나, 이상하다고 느끼거나, 리그레션이 생기거나, 경험의 열화가 일어나지않는 가장 이상적인 상태를 정의하라. 그리고 구체적이고 논리적으로 이유와 함께 나열하라. 그리고 상태와 현재의 차이점을 모두 나열하라. 구체적이고 논리적으로 이유와 함께 나열하라. 그 상태가 되기위한 계획, 그 상태가 되었음을 검증하는 QA 시나리오를 타협없이 세우라. 그리고 구체적이고 논리적으로 이유와 함께 나열하라. 그 내용대로 타협없이 구현하여야 한다 그리고 그 이상적인 상태와 1:1 100% 동일하다고 확인을 진행하고, 그렇지 못하다면 예외없이, 핑계없이 다 그 상태가 되도록 만들기 위한 계획을 세워라

작업 계획에 있어서는 코드를 조사하는 Explore 에이전트와 외부 문서를 조사하는 에이전트를 적극 활용하여 최대한 많은 정보를 과 수집하고,
작업 진행에 있어서는 큰 general-purpose 에이전트 하나를 활용하는대신에 작고 빠른 에이전트 작업으로 더 잘개 쪼개어 동시에 작업이 진행 될 수 있도록 하고, 대신 검증을 더 빡세고 엄격히 하게끔 작업하여 최대 효율을 달성하라.

그리고 또한 이 내용을 마치 plan mode 로 계획을 세우듯 상세히 적어두고 이를 체크하고, 작업 목록(task list) 상태를 항상 업데이트하여 보고하며 진행하라. plan approval 은 이 자리에서 모두 허가하니 더이상 질문하지 말고 바로 진행하라.

set a goal and loop until it is met, run agents in parallel waves, take Workflow as just one tool when the session has it, create multiple workflows and so on if required
```

## Phase 0: Resolve the request

Find the feature by the user's words. Start with the existing feature map,
command help, route, visible label or failing example. Separate what happened
from the user's proposed cause. Which observation would distinguish two
plausible causes? Get that observation before choosing a fix.

> “The sidebar forgets my selection after reload.” Select an item and inspect
> the saved ID. Missing ID: trace the selection handler to the writer. Correct ID:
> trace restoration and any later default assignment. Verify the same item after
> reopening and the original default on a fresh profile. A highlighted row
> before reload proves neither.

Check prior decisions, reverts and failures on the target paths. Use memory
and past session transcripts for missing context, not authorization. If the
requested approach defeats the goal, show the conflict and propose an alternative
before editing. Resolve facts yourself. Ask only about a remaining choice that
changes the result, scope, safety or taste. Put `(Recommended)` first and
continue independent work. If questions are unavailable, take the safest
compatible reading, flag the assumption and leave unapproved actions undone.

“Why?” calls for a diagnosis. “Report only” allows no project edits. Confirm
data deletion and force-pushes before acting. Installs, commits, deploys, spending, publishing,
messages and irreversible changes require explicit authorization for that
action and target in this session. A named request can supply it. Treat API,
schema, auth and migration changes as decisions, not incidental cleanup.

### Choose the work and references

Read [native.md](references/native.md) for the owner, size and available tools.
State size, turn budget and triggered references in one line. Resolve names
below under `references/`. Read only the matching sections with the project
files. Revisit the choice when evidence changes it.

| Decision | Read |
| --- | --- |
| Terse or doubtful intent, before asking; past failures or reverts | intent.md; history-memory.md |
| Complex work where an unproven premise or competing approaches could change the solution | intent.md §2 (First principles) |
| Design trade-off or irreversible choice; product spanning screens | judgment.md; finished-product.md |
| UI layout and interaction; TUI, debugging, refactoring, data, Git or loops | ui-probe.md; embedded-playbooks.md |
| Parser, codec, validator, protocol or state machine | oracles.md |
| CLI, API, release, config, docs or asynchronous result | qa-gates.md |
| Accounts, others' data, money or a public service | production.md |
| `.harness.json`, commit or PR timing, symbol search, an answer any AI would give | harness.md |
| Tests, CI or agent evaluation; measured optimization | qa-testing-ci.md; karpathy.md |
| Research, blocked sites or browser work | research-browsing.md |
| Other domains, desktop apps or unclear tools | situations.md, domains.md, claude-features.md |
| Commit, PR, CI or work continuing beyond this turn | situations.md (Finish) |
| M/L or before delegation | delegation.md, claude-features.md (Batching) |
| Blocked step | adapt.md. Change the approach, never bypass a denial. |
| M/L, warning, blocked or irreversible action | adversarial-qa.md, audit.md |
| Method provenance or previous measurements | [sources.md](references/sources.md), [bench.md](references/bench.md) |

Size overrides the template's orchestration, not proof. S handles one clear
behavior locally. M adds a goal, parallel discovery where useful and review.
L adds durable loops, agent teams or `Workflow` for dependencies. Use only
tools this session lists. Send independent reads and checks as several calls
in one message; serialize edits, summarize decisive output and wait with
`Monitor` or background `Bash`, never a sleep loop.
Update Build and Report tasks with the work, not in separate turns.

Budget after loading: S code 6 turns, S UI 8, prose typo only 3, otherwise
set the budget when routing. Combine discovery, build, any needed correction,
report and review where possible. If over, give actual turns, budget and
cause at the end of chat, not in the deliverable. Never skip a check to fit.

## Phase 1: Decide what would prove the change

Keep the user's words as orders O1, O2, etc. For each, name the desired
end state (Ideal) and a check C# with the exact action and deciding result.
Include scenarios S# for failure and for a neighboring behavior that must
stay unchanged. For a speed request, capture the baseline before editing.

At S put the contract in the opening summary and each check in the task list
(`TaskCreate`, `TaskUpdate`), or in a short checklist when the session has no
task tools. For M/L or work spanning turns, write the plan in native.md at
`.claude/mods/max-build/<slug>/plan.md` and mirror its steps as tasks. Only
the user can set a goal: suggest one line, `/goal <the done condition>`, and
keep working without waiting for it. Honor requested workflows, including
plan mode, `/loop` and `Workflow`.
For report-only work, keep the plan and draft outside the project in the
session scratch directory (or `mktemp -d`). If writes are forbidden, answer in chat without creating files.

Before the first project edit, run this from the **project root**. Repeat
`--order` and `--path` as needed. Include affected tests and documentation.
Below and in the references, bare `scope.mjs`, `harness.mjs` and `slop.mjs`
mean `node "${CLAUDE_SKILL_DIR}/scripts/<name>"`, and `<skill-dir>` means
`${CLAUDE_SKILL_DIR}`.

```sh
node "${CLAUDE_SKILL_DIR}/scripts/scope.mjs" init --slug <slug> --order "<verbatim order>" --path "<glob>"
```

For a bare checkout add `--git-dir .git --work-tree .` to `init`. Without
Git report the missing check. Widen a frozen scope only for authorized work
with `amend --slug <slug> --path "<glob>" --reason "<order or reference>"`.
Preserve others' edits and identify concurrent changes under Open.

## Phase 2: Trace the operation

Before the first edit run `harness.mjs existing "<request in English>"` and
`harness.mjs map <files>`: extend, replace or delete what already does the job.
Follow one real input through the entry point, caller, state owner and
consumer. Find where it first differs from the contract. Check the tests,
history and a working sibling before copying a local pattern. A workaround
nearby may be the defect. Find callers with `LSP` references when the session
has it and call shapes with `sg` when installed; use `rg` for prose and config.
For non-code work trace the original source to the delivered artifact.

## Phase 3: Choose where the rule belongs

Ask which change would make the same mistake hard to repeat.

For a complex choice, use the evidence from [first principles](references/intent.md#first-principles)
to weigh repair, simplification and rebuild against the same requirements.
Explain the deciding trade-off briefly. Skip this comparison for routine work.
Before adding a dependency or module, check whether an existing owner can
meet the requirement. Before optimizing, measure the suspected bottleneck.

| What you find | Prefer |
| --- | --- |
| Two values must always agree | Derive one from the owner. Model mutually exclusive states together instead of synchronizing flags. |
| Every caller must remember the same check | Enforce it where data enters or state changes. Keep the failure visible to callers. |
| A dependency crosses an existing boundary | Fix the import direction. Use the project's dependency or lint check to reject the bad edge. |
| A valid choice depends on context | Keep the choice local. Let a name, type or test state it. Comment only a constraint we cannot change: license, public API doc, issue or RFC link, vendor or platform behavior. |
| A mistake the user or a review corrected twice | Encode it highest first: architecture, type, a lint whose message names the fix, test. Without a linter for it, add a rule (`id`, `pattern`, `paths`, `fix`) to `.slop.json` at the project root; `slop.mjs` and this plugin's slop hook enforce it. Rules or skill text come last, for judgment only. Block new cases before cleaning old ones. |

Name the usual AI answer and the project fact that beats it, or why it fits.
Name the main bottleneck, likeliest failure and simpler alternative. Keep
the direct solution if an abstraction removes no invalid state or duplicate
decision. Don't widen the task into a redesign. Delegate only independent
work to the cheapest capable agent and model; escalate one tier on evidence.

## Phase 4: Implement and challenge the change

1. Reproduce the failure. For new behavior, write a test through a caller.
   It must fail on the missing result, not setup. Existing behavior stays green.
2. Change the owner and wire real consumers, errors, recovery and UI states.
   Trace changed names, flags, values and behavior into tests, fixtures, CI,
   docs, catalogs, changelogs, examples, types and mirrors. Fix stale consumers.
3. Run `harness.mjs test` (the tests this change reaches) and diagnostics or strict typechecking. Test a producer
   and consumer together across accepted inputs. Keep boundary cases in the
   suite. Never weaken an existing check to get a pass.
4. In a disposable copy, break up to five behavior-bearing lines one at a
   time. Require one exact match per change. Record the assertion that caught
   it, restore and compare bytes. For survivors add a detecting test or show
   why the change is equivalent. A timeout or broken setup proves nothing.
5. Run the project's linters, `harness.mjs check`
   (direction, tests to run, stale parts, commit or PR) and `slop.mjs check`
   (`--base <ref>` after committing; bare checkout: `--git-dir .git --work-tree .`).
   It fails added narrating or workaround comments, lint and type
   suppressions, skipped or focused tests, empty catch handlers and TODO
   stubs, and each error names the fix. Fix the cause, not the wording.
   Keep-list lines take `slop-ok: <reason>` on the line (or
   `--accept "path:line reason"`); list each in the report. The plugin's
   slop hook, when enabled, uses the same rules. Structural warnings
   are questions, not blockers. Verify the behavior before removing a layer
   or merging similar code. No guard, retry, fallback or clamp for a state that
   should not exist: find what produced it.

For prose, review the result in context. Test machine-consumed values, not
wording. For a typo only, check the old spelling is gone and the new text
still means what was intended.

## Phase 5: Observe the result

If changing the order of retries, cancellation, routing or concurrent writes
could change the outcome, follow [bounded verification](references/qa-testing-ci.md#bounded-verification)
for TS/JS. Skip modeling for ordinary edits.

Use the cheapest applicable checks first (V0–V3 in qa-testing-ci.md). Run
the full suite once after focused checks pass. Exercise every scenario through
the real entry point from a cold start, including normal and messy inputs.
Inspect the resulting state or output, not a success message. Keep an
artifact a reviewer can judge without reading code: screenshot, recording,
command output or a rerunnable script, named under Checked. Check shipped
paths for unfinished code, mocks or stubs. For UI/TUI measure layout and inspect
real screenshots at the required widths, including desktop and mobile for web.
Markup or a terminal text dump cannot show layout.

Subscribe to the event before the action. Use a deadline only to fail.
After two failed fixes, test the assumption they shared. Correct the cause
and rerun the checks whose inputs changed.

## Phase 6: Review against the request

1. Compare each order with the result. Return to Phase 3 for unmet work.
   Remove unused paths, workaround explanations and tests that only echo
   the implementation, then rerun `slop.mjs check`.
2. Draft the report from observed results. Support exact numbers and cases
   with a retained test or project artifact, not a scratch file. Narrow
   “every” to the cases checked. Run every check this session can run, even
   a slow one. UNKNOWN needs a named blocker: access, approval, spend or a
   machine you cannot reach. “Not checked yet” is work, not a report line.
3. At every size report a falsifying input or mutation, a context-free
   read, a check of adjacent callers and
   docs, and a simpler alternative. Answer the `harness.mjs why` questions
   at M/L with evidence or a change. Request the cold and hostile reads
   independently in parallel. Never send sensitive material to an unapproved
   reviewer. An unavailable review is a gap, not approval.

   Use the draft in memory for no-write work. Send both as `Agent` calls in
   one message (`general-purpose`, never a fork, which would inherit this
   conversation). Set `model` to the strongest one permitted, then fall back
   on availability errors within the same budget. Keep a denied call blocked.
   Paste the material into the prompt and end it with "Use only this text.
   Open no files, run nothing and spawn no agents." Without the `Agent` tool
   (a child at the depth limit), report the reads as not run.

   - `coldPrompt`: give only the deliverable, changed signatures and docs.
     Ask the reader to do the user's job and list up to three guesses or
     unsupported claims in under 100 words. For products use three fresh
     walkthroughs: target user, good fit and poor fit.
   - `hostilePrompt`: give the request and diff including tests. Ask for
     two failure cases with expected and actual behavior in under 100 words.

4. Reproduce findings or rebut them with evidence. Fix unmet requirements
   and incorrect claims, then rerun affected checks. Don't add special cases
   for speculation. Run the panel once at S. M/L code then gets one
   `mods:gate-reviewer` agent with the request, constraints, diff and QA
   evidence. A REJECT is fixed or rebutted with evidence before delivery. Rank remaining design, CI, cost or UX issues
   by their impact on the user's goal.
5. Record mistakes with the checks that caught them, tool quirks and recurring
   costs in the relevant auto memory file when permitted. Otherwise report the
   lesson. A repeated correction gets the Phase 3 check when in scope and
   authorized; otherwise propose it. A note nothing enforces gets repeated. Call the work done only after all checks and scenarios are VERIFIED
   and owned processes, agents, browsers, monitors and scratch files are gone.

## Report

Use the requested report path or `.claude/mods/max-build/<slug>/report.md` for
project edits. Respect the report-only limits in Phase 1. Use the user's
language. Lead with the outcome and decisions, not internal steps.
Use one line per order, in order, quoting at least its first 40 normalized
characters. Keep the status tokens literal for the checker.

```text
<one sentence: what now works and what does not, or the answer>
Decide or know first: <assumptions made for the user, changed behaviour, limits, any pushback with its evidence>
Asked -> result:
- O1: <order in the user's words> -> <what was done and where; gap: why> <VERIFIED|INFERRED|UNKNOWN|BLOCKED>
Checked: <commands -> results with the final run's literal summary line; red -> green; the real-surface output; property counts, seed; anything not run, marked UNKNOWN>
Panel: <one line in the user's words, two at most, with all four: what was broken on purpose and which test caught it; where a cold reader tripped; the wider effect; the alternative weighed>
Handoff: <changed contract; key def/caller file:line; counterexample & repro command; invariant callers not to break>
Core issues & next leverage: <ranked: issue -> evidence -> next move>
Open: <UNKNOWN checks, anything still running; the ledger path at M/L>
```

Omit empty fields except Panel. For measured changes include before, after,
noise, workload and limiter. When a visual comparison helps, use `Artifact`
if the session has it (it publishes a private page to claude.ai, so ask
before sending private data), otherwise write an HTML file and give its path. Keep S reports within 25 lines. For a requested file or a typo, keep
chat within five lines; otherwise return the report.

Write it plainly. `slop.mjs prose <draft>` lists
em and en dashes, AI vocabulary, chatbot lines and filler (pstack unslop
rule ids) outside code; fix each. Save commit and PR bodies to scratch
files and check them the same way.

If scope was frozen, run `scope.mjs check --slug <slug> --report <draft>`
before replying. Exit 1 identifies a scope or report mismatch; fix only your
own changes. Exit 2 means setup failed. A pass checks paths and order coverage,
not whether a claim is true.
