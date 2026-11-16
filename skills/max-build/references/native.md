# OmO native skills: what max-build carries and when to use each

These ship with OmO itself and are part of max-build's toolkit on every run.
A skill earns its cost only when its trigger below holds. Read its `SKILL.md`
the first time you use it in a run, not up front. A child you spawn gets the
skill through `load_skills`; do not paste the skill text into its prompt.

## Size first

Pick the size in Phase 0 from facts, say it in one line, and move up a size the
moment a fact demands it. Never move down mid-run.

| Size | Facts that put the task here | Orchestration |
| --- | --- | --- |
| S | One behavior, at most a few files, contract clear after one read wave | Work directly in `eval` cells. No goal unless the work outlives the turn, no children, no workflow. Every proof and audit step still runs. |
| M | Several files or modules, or unknowns that one local wave cannot settle | `create_goal`; `explore`/`librarian` children for the unknowns; parallel `quick` tasks for disjoint write scopes; plain parallel `task`, no workflow. |
| L | Phases that depend on each other, multi-session or overnight work, the user stepping away | `ulw-loop` goals, one `mass-ulw` workflow run per dependency phase, plan critic, `review-work` gate. |

Q's prompt asks for goal, mass ulw and workflows. At S and M they are scaled
down to the mechanisms above, and the report says so in one line. The proof,
QA and audit duties never scale down.

## Orchestration and planning

| Skill | Use when | Skip when |
| --- | --- | --- |
| `ulw-loop` | Size L: durable goals, checkpointed phases, work that outlives a session | S and M; one turn can finish it |
| `mass-ulw` | Real dependencies between child tasks (C needs A and B first) | Workers are independent: plain parallel `task` is cheaper |
| `ulw-plan` | The user wants a written plan to review before code, or L with open design decisions | Clear tasks; it is for explicit plan requests |
| `ulw-execute` | Executing an existing `.omo/plans/*.md` plan | No plan file exists |
| `hyperplan` | A one-way-door plan needs a hostile cross-critique, and this session is the top-level lead | Inside a child session (team tools are lead-only); reversible work |
| `ulw-research` | The deliverable is a researched verdict across many sources | One doc lookup: use `librarian` |
| `dag-library` | The same multi-agent graph should be saved and re-run | One-off runs |

## Building

| Skill | Use when | Skip when |
| --- | --- | --- |
| `programming` | Any .ts/.js/.py/.rs/.go change or test file: typed errors, reuse before writing, tests that can fail | No code changes |
| `refactor` | The task restructures code: extract, simplify, modernize | Adding behavior without moving structure |
| `debugging` | A crash, wrong output, hang or leak whose cause is not yet observed | The cause is already proven |
| `ast-grep` | Changing every site of a syntax shape (codemod), or searching by shape | A single literal string |
| `lsp-setup` | Diagnostics are unavailable for the language being changed | Diagnostics already work |
| `frontend` | Building or styling anything drawn with HTML, CSS or SVG | Logic-only changes |
| `data-scientist` | Analyzing CSV, parquet or JSON data | A single value lookup |
| `visualize` | The answer reads better as a chart, table or diagram page | Plain prose is clearer |

## Proving and reviewing

| Skill | Use when | Skip when |
| --- | --- | --- |
| `visual-qa` | Any rendered surface changed (page, component, terminal UI, PDF) | No visual output |
| `browser` | A real page must be driven: clicks, forms, signed-in sites, web QA | A static fetch is enough |
| `ultimate-browsing` | A page is blocked, bot-scored or platform-locked | Ordinary pages |
| `review-work` | Code deliverables at size M or L, before handoff | Size S: the self-audit covers it |
| `remove-ai-slops` | The diff or its tests carry AI tells: obvious comments, junk tests, duplication | A small, already-clean diff |
| `eval-integrity` | A benchmark, A/B or metric claim must be trusted | No measured claim |
| `git-master` | Any commit, rebase or history search | No git work requested |

## Context

| Skill | Use when | Skip when |
| --- | --- | --- |
| `coding-agent-sessions` | Earlier sessions hold decisions this task depends on | The repo explains itself |
| `init-deep` | The repo lacks agent docs and the task is large enough to need them | Small tasks |

## Inside a child session

When max-build itself runs as a spawned child, nested subagents may hit the
host's nesting limit and team tools are unavailable. Then `review-work`,
`hyperplan`, team `ulw-research` and fan-out are not available: do the
self-audit and the independent checks yourself, and report the skipped gate as
UNKNOWN with its reason, not as a pass.

## Children

Give each child the skills its job needs through `load_skills`: an
implementation child gets `programming`; a UI child gets `frontend` and
`visual-qa`; a reviewer gets nothing extra. A child cannot lead a team, so
`hyperplan` and team-based `ulw-research` stay with the top-level session.
