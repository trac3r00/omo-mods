# Small-team adaptation

Read this when a team lacks dedicated PM, SRE, or release staff, or when asked
for a first 90-day plan or a starter artifact set. These are experiments to run
and observe, not guaranteed improvements.

## Principle

Copy controls, not infrastructure. The decision, evidence, and recovery
behavior matter. The tool names, meeting names, and org chart don't. Add a
ceremony only when it reduces a named risk.

## Experiments worth running

- **Use Little's Law to argue for less WIP.** Average cycle time = average WIP /
  average throughput (L = lambda W). It holds as a long-run average only when
  the system is stable and you measure it with consistent start and finish
  boundaries. It doesn't promise that any particular WIP cutoff will deliver a
  particular cycle time. Lower WIP and watch whether age and cycle time fall.
- **Watch aging unfinished work.** Review the oldest in-progress items on a
  useful cadence; completed-work statistics can hide work that remains stuck.
- **Own a decision queue.** Keep pending decisions with owners and deadlines.
  Inspect the actual blocker rather than assuming it is a missing decision.
- **Prepare out-of-band recovery.** If auth, documentation hosting, chat, or
  the network fails, how do responders reach systems, runbooks, and each
  other? Write it down and test it once.
- **Turn lessons into defaults.** After an incident or a slipped release,
  change a template, a check, or a default instead of adding a reminder.
- **Book the benefit review at approval.** Put a date and owner on it when the
  work is funded.

## Illustrative 90-day adoption

Adjust to the team. The phases matter more than the day counts.

- **Days 1 to 30: owners and baseline.** Name decision-right holders and the
  service owner. Measure current flow (cycle time, work-item age), reliability
  (an initial SLI), and the outcome baseline.
- **Days 31 to 60: one delivery path.** Make one repeatable build, deploy, and
  release path with readiness criteria. Run one recovery exercise (a rollback
  or restore) and record what broke.
- **Days 61 to 90: feedback loops.** Review aging work, failures, outcomes
  against baseline, and economics. Decide what to keep, change, or drop.

## Starter artifact set

Keep each one short and useful. Any tool that holds text will do.

| Artifact | Holds |
| --- | --- |
| Initiative brief | Problem, baseline, benefit, assumptions, owner, stop criterion |
| Work board | Items, WIP limits, age, blocked reasons |
| Decision and risk log | Decisions with revisit triggers, risks with owners |
| Operating guide | Service owner, SLOs, deploy and rollback steps, out-of-band contacts |
| Incident record | Timeline, roles, impact, follow-ups with evidence |
| Outcome dashboard | The six areas from metrics-and-ai.md, sized to the team |

No specific tool is required. Hold no meeting without a stated purpose and a
decision or artifact it produces.
