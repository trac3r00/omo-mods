# Delegation: spawn or not, cheapest capable lane, escalation

Read this in Phase 3 before spawning anything, and whenever a unit fails.

## Spawn or stay local

A child is a full session: it re-reads context, re-plans and reports. In the
2026-11-16 bench ([bench.md](bench.md)) one child cost 0.7M to 4.5M tokens.
Spawn only when one of these holds:

- Independent units whose parallel run finishes sooner than doing them in
  sequence, after paying each child's startup.
- Heavy evidence (wide search, big logs, external docs) that would flood the
  coordinator's context.
- A separate perspective is the point: a critic, an adversary, an independent
  oracle.

Otherwise stay local and batch the work into `eval` cells. Never spawn a child
to verify your own work's routine checks, and never to wait on something.

## Historical cost tiers (not routing instructions)

On the default routing seen on 2026-11-16 the order, cheapest first, was:

| Tier | Lane | Model class seen |
| --- | --- | --- |
| 0 | Local `eval` cells; `completion` (`smol` for cheap classification, strongest name first for the Phase 6 panel calls) | no child session |
| 1 | `explore`, `librarian` (read-only agents); `quick` | small fast model |
| 2 | `unspecified-low` | mid model, medium reasoning |
| 3 | `writing`, `visual-engineering` | strong model tuned for prose or visuals |
| 4 | `deep-low`, `unspecified-high`, `artistry` | top general model, high reasoning |
| 5 | `deep-high`, `ultrabrain`, `architect` | the most expensive model at maximum reasoning |

## Pick the cheapest capable lane

Check the live `task` catalog before spawning. Use the canonical v5.1.174
destinations below even if the host still lists aliases. Check current
`categories.<name>.models` when comparing costs, not the historical table.
Pass exactly one of `subagent_type` (named agent) or `category` per child.
If a route is missing, use an available equivalent or work locally; never
replace a required independent review with self-review.

| Unit | Start at |
| --- | --- |
| Code, history or config facts | Local `eval` for one wave, else `explore` agent |
| External docs, library or API facts | Local `context7` or `librarian` agent |
| Mechanical edit, codemod or exact pattern | Local or `quick` with numbered steps and pattern file |
| Contained implementation requiring judgment; docs, reports or prose | Local or `unspecified-low` |
| UI, styling, layout or creative design | Local with `frontend` and `visual-qa`, else `visual-engineering` |
| One change requiring a mechanism trace, difficult trade-off, proof or hard algorithm | `deep` with the decision or goal, not a prescribed solution |
| Substantial multi-module work without a specialist | `unspecified-high` |
| System design or broad debugging across sources | `architect`; mark advisory-only for analysis |

Rules:

- Pick the lowest capable tier. An expensive lane needs a one-line
  reason in the brief and the ledger naming the judgment the cheaper lanes
  lack.
- Q's prompt prefers many small `quick` units over `unspecified-low`. That
  holds for mechanical units with exact steps; a unit that needs judgment goes
  to the lowest lane that has that judgment, or `quick` will guess.
- Read-only work (questions, reviews, report-only requests) spawns only
  `explore`, `librarian`, a dedicated reviewer, or `architect` marked advisory-only.
  Never an implementation lane.
- Never pass `model` together with `category`. Routing may fall back to another
  model when quota runs out; record the model each child actually ran on.
- Two children never share a write target. Use `isolated: true` for risky parallel
  edits, teams when available for interdependent lanes, and `tool.workflow` only for
  real dependencies.
- A worker's "done" is a claim: read its diff, verify guardrails, run
  diagnostics and its C#, and confirm it stayed in scope.

## Escalate inside the run, one step at a time

Escalation is automatic: never ask the user to approve a stronger lane. Move up
one step only on evidence, carry the findings forward, and drop back down for
the next unit once the hard one is done.

| Evidence | Escalate to |
| --- | --- |
| A `quick` child fails after one fix round or cannot settle a judgment | `unspecified-low` with findings and failing output |
| `unspecified-low` exposes a mechanism it cannot explain or fails after one fix round | `deep` for one traceable change; `unspecified-high` for broad general work |
| `deep` identifies a system-wide decision | `architect` with that decision and evidence; never retry the same route under an alias |
| Two fixes on one premise fail the same check | first test the premise locally ([judgment.md](judgment.md)); escalate only if the premise itself needs deeper reasoning |
| Local work hits hard logic or contested system design | `deep` or advisory `architect` respectively, for that unit only |
| `completion` with `smol` gives inconsistent or malformed answers | `default`, then `slow` |
| An `explore` or `librarian` lookup returns nothing useful twice | another source first (`context7`, `web_search`, local package source), then `ulw-research` |
| Size S work turns out to touch many files or modules | size M (goal, evidence children, parallel `quick`) |
| A self-audit at size S finds a risk it cannot settle | `review-work` |

De-escalate: a unit that succeeded at a lower tier sets the starting tier for
similar units. Never escalate the whole run because one unit was hard. Record
each escalation and its outcome in the ledger, and in memory when it reveals a
pattern (for example "units touching X need `deep`").

## Brief shape

Give each child a `task_summary` of at most 80 characters. Every child prompt
is in English, starts with `TASK:` and states DELIVERABLE, SCOPE (exact
files it may write), VERIFY (the C# it must pass) and STOP WHEN. Add the
restated goal, forbidden scope, and `load_skills` for the native skills the job
triggers ([native.md](native.md)). A `quick` brief also lists numbered steps.
Right after `TASK:`, a GUARDRAILS block copies, word for word, every past
failure, agreement and repo rule that applies to that child (for example "run
git only as `git --git-dir=.git --work-tree=.`", "never delete the jest
config"). Fill it from recalled memory, agreements and the framing block's
history guardrails, and name the TASK-approved actions (deploy, commit,
install) the child may take; it asks for nothing else. Children see neither
memory nor your plan, and community runs found that lanes ignore global
lessons but follow a block fixed at the top of the brief.
Ask each child to return `ESCALATE: <lane> because <decision>` instead of
guessing when its lane cannot settle something. Run independent children in one
`task` batch with `run_in_background: true` and check each artifact yourself
when it lands.
