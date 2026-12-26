# Self-Contained Execution & Size Scaling

`max-build` keeps its working playbooks in its own references, so it runs as
**one self-contained skill** without switching to or spawning separate skills:

- **Deep research, blocked web, real browser:** [research-browsing.md](research-browsing.md)
- **Code, debugging, refactoring, frontend, visual QA, anti-slop, gate review,
  evals, durable loops, DAGs, adversarial planning, git, sessions, data,
  visualization:** [embedded-playbooks.md](embedded-playbooks.md)
- **QA/testing/CI tiers & agent integrity:** [qa-testing-ci.md](qa-testing-ci.md)
- **Finished-product bar & optimization hunt:** [finished-product.md](finished-product.md)
- **UI loop, layout test and browser facts:** [ui-probe.md](ui-probe.md)
- **Karpathy coding & autoresearch loops:** [karpathy.md](karpathy.md)
- **Pre-flight memory, git & session anti-repeat:** [history-memory.md](history-memory.md)
- **Claude Code features by need, and batching:** [claude-features.md](claude-features.md)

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
| Test coverage or a faster test loop | `/mods:max-test`: focused regression, history, generated inputs or CI according to the failure. Don't rebuild CI to run a suite. |
| Faster or smaller product | `/mods:max-fast`: capture a comparable baseline and lock correctness **before** editing; remeasure after. |
| A working user journey | `/mods:max-qa`: use the real entry point, check persisted results and a failure path. Report only unless repairs are in scope. |
| Domain-specific work | Match the live skill descriptions and exclusions: e.g. frontend + visual QA for layout, a document adapter for Office, versioned docs for unfamiliar APIs. |

Read the selected skill and only its applicable procedure, relative to its
own location. Use the session's available tools, MCPs and agents where they
improve a check. Never assume a tool list, start a nested Max run, or invoke
an explicit-only workflow on the user's behalf. Keep the embedded procedure
when it suffices or the adapter is missing; never claim an unavailable gate
passed. Parallelize independent observations, not competing edits or timing
measurements. Reuse evidence only while its inputs are unchanged.

- **Specialized adapters:** for a narrow domain (this plugin's `moffice`,
  `mac-apps`, `vaultwarden` and `max-test ci-test-rebuild`, or installed
  `pptx`, `xlsx`, `pdf` and `docx` skills), check the session's skill list and
  load one only when the task genuinely needs it.
- **Children:** name the one skill or reference file a delegated child needs
  and give its absolute path. Never paste large skill bodies into a prompt.

## Size first (orchestration scales; rigor never scales down)

Pick size in Phase 0 from facts, state it in one line, and ratchet UP the
moment facts demand it. Never downgrade mid-run.

| Size | Facts that put the task here | Orchestration |
| --- | --- | --- |
| **S** | One behavior, at most a few files, contract clear after one read wave | Work directly, with independent calls batched in one message, within SKILL.md's turn budget. No ledger file, no goal unless multi-turn, no children except the two panel reads, no workflow. Full finished-product bar, proof, the panel minimum, anti-slop, and optimization feedback still run. |
| **M** | Several files/modules, unknowns needing parallel recon, or cross-surface QA | Plan file, with a suggested `/goal` line; background `Explore` agents when recon is wide; parallel small `Agent` jobs only when disjoint parallelism beats local batching; `mods:gate-reviewer` for code. |
| **L** | Dependent phases, deep saturation research, multi-session or overnight work | Suggested `/goal` line + append-only ledger; an agent team for interdependent or research lanes when enabled; `Workflow` for dependency graphs, else waves of `Agent` calls; adversarial critic on one-way doors; `mods:gate-reviewer` before delivery. |

The composed prompt asks for a goal, parallel waves and workflows. At S and M scale down only
the orchestration overhead above, and state why in the route line (and in the
ledger at M/L; in the report only when the user asks how the run was done).
Never scale down proof, finished-product quality, taste, or anti-BS auditing.

## Ledger template (M/L or multi-turn)

Write `.claude/mods/max-build/<slug>/plan.md` in the target project (session
scratch for report-only tasks) and mirror atomic steps in the task list. Size S
keeps the same contract in the opening summary and tasks, with no file.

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
Phases: <dependency phases, tasks, disjoint write scopes, agents and models used>
Turn budget: <turns planned per phase and child wave>
Out of scope / Risks: ...
```

Freeze C# and S# before editing; a mid-run change is an explicit amendment in
Decisions, and a wider edit scope is a `scope.mjs amend` with its reason. Evidence the reader must trust is a test or a file kept in the repo
(no `git commit` unless asked); the ledger alone is not evidence for the reader.

## Inside a child session

When `max-build` itself runs inside a spawned child, the `Agent` tool may be
withheld at the nesting limit. Execute the embedded playbooks and self-audit
locally, and mark any unavailable gate as `UNKNOWN` with its reason rather
than claiming it ran.
