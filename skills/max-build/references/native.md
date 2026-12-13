# Self-Contained Execution & Size Scaling

`max-build` embeds the operational playbooks of OmO's crucial native
skills directly in its own references so it operates as **one self-contained
major skill** without needing to switch to or spawn separate skills:

- **Deep research, WAF/blocked web, real browser:** [research-browsing.md](research-browsing.md)
  (embeds `ulw-research`, `ultimate-browsing`, `browser`)
- **Code, debugging, refactoring, frontend, visual QA, anti-slop, gate review,
  evals, durable loops, DAGs, adversarial planning, git, sessions, data,
  visualization, multi-device:** [embedded-playbooks.md](embedded-playbooks.md)
- **QA/testing/CI tiers & agent integrity:** [qa-testing-ci.md](qa-testing-ci.md)
- **Finished-product bar & optimization hunt:** [finished-product.md](finished-product.md)
- **UI loop, layout test and browser facts:** [ui-probe.md](ui-probe.md)
- **Karpathy coding & autoresearch loops:** [karpathy.md](karpathy.md)
- **Pre-flight memory, git & session anti-repeat:** [history-memory.md](history-memory.md)
- **OmO full-power feature utilization:** [omo-features.md](omo-features.md)

Read only the specific reference file your current task needs — progressive
disclosure keeps context lean while keeping every capability inside one skill.

## Select by outcome, not by command

Build a short internal brief from the actual request and the named artifacts:
who needs what, observations versus suspected causes, proof, what must stay
unchanged and where to stop. For "do it" recover the agreed scope, not new
permissions. If two readings imply different work, check what distinguishes
them; ask one question only if the remaining choice belongs to the user.
When asked only for a brief, return that text without executing it.

Choose the owner by the requested result, not by which Max names appear in
examples. A build owns its verification. Tests alone, performance alone and QA
alone belong to the corresponding specialist. Don't reroute a question, review
or verification-only request into implementation. With multiple outcomes,
apply just the relevant procedures below, in dependency order:

| Evidence needed | How to get it when available |
| --- | --- |
| Test coverage or a faster test loop | `max-test`: focused regression, history, generated inputs or CI according to the failure. Don't rebuild CI to run a suite. |
| Faster or smaller product | `max-fast`: capture a comparable baseline and lock correctness **before** editing; remeasure after. |
| A working user journey | `max-qa`: use the real entry point, check persisted results and a failure path. Report only unless repairs are in scope. |
| Domain-specific work | Match the live skill descriptions and exclusions: e.g. frontend + visual QA for layout, a document adapter for Office, versioned docs for unfamiliar APIs. |

Read the selected skill and only its applicable procedure, relative to its
own location. Use the session's available tools, MCPs and agents where they
improve a check. Never assume a tool list, start a nested Max run, or invoke
an explicit-only workflow on the user's behalf. Keep the embedded procedure
when it suffices or the adapter is missing; never claim an unavailable gate
passed. Parallelize independent observations, not competing edits or timing
measurements. Reuse evidence only while its inputs are unchanged.

- **Host helper scripts:** when an embedded playbook needs a host-bundled
  executable (for example `omowright.mjs`, `ultimate-browsing`'s `engine/`,
  `ast_grep_helper.py`, or `report-tools.mjs`), invoke that script directly
  while keeping `max-build` in charge of the run.
- **Specialized non-core custom skills:** for narrow domain adapters the host
  installs separately (such as `opencua`, `vaultwarden`, `moffice`,
  `mac-apps`, `pptx`, `xlsx`, `pdf`, `docx`, `gpt-image-gen`,
  `$max-test ci-test-rebuild`), check the session's skill list and load
  them only when the task genuinely needs that specialized adapter.
- **Children:** when spawning a delegated child under M/L orchestration, pass
  only the exact `load_skills` that child needs (e.g. `["programming"]`,
  `["frontend", "visual-qa"]`, or `["browser"]`) — never paste large skill
  bodies into a child prompt.

## Size first (orchestration scales; rigor never scales down)

Pick size in Phase 0 from facts, state it in one line, and ratchet UP the
moment facts demand it. Never downgrade mid-run.

| Size | Facts that put the task here | Orchestration |
| --- | --- | --- |
| **S** | One behavior, at most a few files, contract clear after one read wave | Work directly in batched `eval` cells within SKILL.md's turn budget. No ledger file, no goal unless multi-turn, no children, no workflow. Full finished-product bar, proof, the panel minimum, anti-slop, and optimization feedback still run. |
| **M** | Several files/modules, unknowns needing parallel recon, or cross-surface QA | `create_goal`; background `explore`/`librarian` when recon is wide; parallel `quick`/`task` only when disjoint parallelism beats local batching; `omo-native-gate-reviewer` for high-risk or requested code review. |
| **L** | Dependent phases, deep saturation research, multi-session or overnight work | Durable goal + append-only ledger; `team_create` for interdependent/research lanes; `tool.workflow` for dependency DAGs; adversarial critic on one-way doors; `omo-native-gate-reviewer` before delivery. |

Q's prompt asks for goal, mass ulw, and workflows. At S and M scale down only
the orchestration overhead above, and state why in the route line (and in the
ledger at M/L; in the report only when the user asks how the run was done).
Never scale down proof, finished-product quality, taste, or anti-BS auditing.

## Ledger template (M/L or multi-turn)

Write `.omo/max-build/<slug>/plan.md` in the target project (session scratch
for report-only tasks) and mirror atomic steps in `todo`. Size S keeps the
same contract in the framing block and todo items, with no file.

```text
Goal: <Phase 0 immediate intent> | End goal: <North Star>
Orders: O1 <user's words> ... (as passed to scripts/scope.mjs init)
Past mistakes / guardrails: <memory/commit/session hazards -> rules>
User & Finished-Product Bar: <who uses it + concrete non-toy production bar>
Ideal: <state where nothing catches, feels sample-grade, regresses or degrades>
Gaps: <every difference from now>, with evidence
Bottlenecks & Optimizations: <in-scope wins + out-of-scope feedback>
Checks: C1 (O1) <literal command/action> -> <binary PASS/FAIL>  [surface]
QA: S1 <user scenario: setup, literal action, expected, regression watched>
Doors, Debates & Autonomy: <one-way gates, user kickbacks/debates, slider>
Decisions: <decision, options, evidence, reversible?>
Phases: <dependency phases, tasks, disjoint write scopes, OmO tools used>
Turn budget: <cells planned per phase and child wave>
Out of scope / Risks: ...
```

Freeze C# and S# before editing; a mid-run change is an explicit amendment in
Decisions, and a wider edit scope is a `scope.mjs amend` with its reason. Evidence the reader must trust is a test or a file kept in the repo
(no `git commit` unless asked); the ledger alone is not evidence for the reader.

## Inside a child session

When `max-build` itself runs inside a spawned child, nested subagents may hit
the nesting limit and team tools are lead-only. Execute the embedded playbooks
and self-audit locally, and mark any unavailable lead-only gate as `UNKNOWN`
with its reason rather than claiming it ran.
