# Delegation: spawn or not, cheapest capable lane, escalation

Read this in Phase 3 before spawning anything, and whenever a unit fails.

## Spawn or stay local

A child is a full session: it re-reads context, re-plans and reports. In the
2026-11-16 bench ([bench.md](bench.md), run on another host) one child cost
0.7M to 4.5M tokens. Spawn only when one of these holds:

- Independent units whose parallel run finishes sooner than doing them in
  sequence, after paying each child's startup.
- Heavy evidence (wide search, big logs, external docs) that would flood the
  coordinator's context.
- A separate perspective is the point: a critic, an adversary, an independent
  oracle.

Otherwise stay local and batch independent calls in one message. Never spawn a
child to verify your own work's routine checks, and never to wait on something.

## Lanes

A lane is an agent type plus an optional `model` on the `Agent` call. Check the
agent types and model names the session lists; use the closest one it has.

| Lane | `subagent_type` | `model` | Good for |
| --- | --- | --- | --- |
| local | none | none | anything one or two batched messages can finish |
| explore | `Explore` | omit | read-only code, history and config facts |
| small | `general-purpose` | `haiku` | mechanical edits with exact numbered steps |
| standard | `general-purpose` | `sonnet` | contained work that needs judgment |
| strong | `general-purpose` | `opus` | a mechanism trace, a hard algorithm, broad work |
| design | `Plan` | the strongest permitted | read-only design and trade-offs |
| gate | `mods:gate-reviewer` | omit | one independent review of finished work |

## Pick the cheapest capable lane

If a lane is missing, use an available equivalent or work locally. Never
replace a required independent review with self-review.

| Unit | Start at |
| --- | --- |
| Code, history or config facts | local for one wave, else explore |
| External docs, library or API facts | local docs lookup, else standard, told to read only |
| Mechanical edit, codemod or exact pattern | local, or small with numbered steps and a pattern file |
| Contained implementation requiring judgment; docs, reports or prose | local or standard |
| UI, styling, layout or creative design | local with [ui-probe.md](ui-probe.md), else strong with that file's path |
| One change requiring a mechanism trace, difficult trade-off, proof or hard algorithm | strong, given the decision or goal, not a prescribed solution |
| Substantial multi-module work | strong |
| System design or broad debugging across sources | design |

Rules:

- Pick the lowest capable lane. An expensive one needs a one-line reason in
  the brief and the ledger naming the judgment the cheaper lanes lack.
- The composed prompt prefers many small units over one large one. That holds
  for mechanical units with exact steps; a unit that needs judgment goes to
  the lowest lane that has that judgment, or a small model will guess.
- Read-only work (questions, reviews, report-only requests) spawns only
  read-only lanes, or a `general-purpose` agent told not to edit. Never an
  implementation lane.
- Record the model each child actually ran on when it matters. A fallback can
  change it.
- Two children never share a write target. `isolation: "worktree"` separates
  risky parallel edits, but starts from the default branch by default, without
  uncommitted work. Use an agent team or `Workflow` only for real dependencies.
- A worker's "done" is a claim: read its diff, verify guardrails, run
  diagnostics and its C#, and confirm it stayed in scope.

## Escalate inside the run, one step at a time

Escalation is automatic: never ask the user to approve a stronger lane. Move up
one step only on evidence, carry the findings forward, and drop back down for
the next unit once the hard one is done.

| Evidence | Escalate to |
| --- | --- |
| A small child fails after one fix round or cannot settle a judgment | standard, with findings and failing output |
| A standard child exposes a mechanism it cannot explain or fails after one fix round | strong |
| A strong child identifies a system-wide decision | design, with that decision and evidence; never retry the same lane under another name |
| Two fixes on one premise fail the same check | first test the premise locally ([judgment.md](judgment.md)); escalate only if the premise itself needs deeper reasoning |
| Local work hits hard logic or contested system design | strong or design respectively, for that unit only |
| A small model gives inconsistent or malformed answers | the next model up |
| An explore lookup returns nothing useful twice | another source first (docs MCP, `WebSearch`, local package source), then [research-browsing.md](research-browsing.md) section 1 |
| Size S work turns out to touch many files or modules | size M (plan file, evidence children, parallel small units) |
| A self-audit at size S finds a risk it cannot settle | gate |

De-escalate: a unit that succeeded at a lower lane sets the starting lane for
similar units. Never escalate the whole run because one unit was hard. Record
each escalation and its outcome in the ledger, and in memory when it reveals a
pattern (for example "units touching X need the strong lane").

## Brief shape

Give each `Agent` call a 3 to 5 word `description`. Write the prompt in English
so it reads the same to every model. It starts with `TASK:` and states
DELIVERABLE, SCOPE (exact files it may write), VERIFY (the C# it must pass) and
STOP WHEN. Add the restated goal, forbidden scope, and the absolute path of any
reference the job needs. A small-lane brief also lists numbered steps.

Right after `TASK:`, a GUARDRAILS block copies, word for word, every past
failure, agreement and repo rule that applies to that child (for example "run
git only as `git --git-dir=.git --work-tree=.`", "never delete the jest
config"). Fill it from memory, CLAUDE.md and the opening contract, and name the
TASK-approved actions (deploy, commit, install) the child may take; it asks for
nothing else. Children do not see your plan, and `Explore` and `Plan` agents do
not load CLAUDE.md. Community runs found that lanes ignore global lessons but
follow a block fixed at the top of the brief.

Ask each child to return `ESCALATE: <lane> because <decision>` instead of
guessing when its lane cannot settle something. Send independent children in one
message, in the background, and check each artifact yourself when it lands.
