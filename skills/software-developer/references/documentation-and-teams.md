# Documentation, roles, and engineering management

Read this for design docs, ownership, team roles, planning, and forecasting.
For schedules, portfolios, and launch program management, the project-management
skill is the better fit.

## Documentation

- Every important document has an owner and one canonical location. Link to it
  instead of copying it.
- A design doc states the goal, non-goals, the options considered, the chosen
  option, and the tradeoffs. Reviewers should be able to disagree with a stated
  reason.
- Record compatibility and recovery knowledge where operators will find it:
  supported client versions, migration order, rollback limits, runbooks.
- Documents decay. Review them when the system changes, and delete stale ones.
- Every feature flag and temporary path gets a retirement condition and an
  owner, tracked until it's removed.

## Roles

Full-stack isn't the same as full-cycle. Full-stack means working across layers
of the code. Full-cycle means owning a change through release, operations, and
retirement. Aim for depth in one area plus awareness of the whole lifecycle.
That doesn't make every developer a replacement for every specialist.

Make these accountabilities explicit, even when one person holds several:

| Accountability | Owns |
| --- | --- |
| Product | The user problem, target outcome, and priority |
| UX (design and research) | User understanding and interaction quality |
| Engineering lead | Technical design, technical risk, and review standards |
| Engineering manager | Team health, staffing, capacity, delivery conditions |
| Quality | Risk-based verification strategy and test trust |
| Platform, SRE, security | Shared tooling, production readiness, SLOs, security assurance |
| Program | Cross-team dependencies, milestones, and launch coordination |

Titles and boundaries vary by company. Don't infer authority from a tool name.
Name roles, not invented people, when a real assignment is unknown.

## Planning and management

- Put costly decisions in a short written narrative that others can review
  before the expensive work starts.
- Deliver in small increments that can be demonstrated, not only reported.
- Track dependencies with their owners and confirmation status. An unconfirmed
  dependency is a risk, not a plan.
- Forecast with ranges and assumptions, and update the forecast as evidence
  arrives. A forecast isn't a commitment; say which one you're giving.
- Reserve capacity for incidents, support, and maintenance instead of planning
  at full utilization.
- Scrum, Kanban, or another cadence is the team's choice, not a universal
  requirement. The Sprint Review is not a release gate. This does not remove
  code review, security review, or release gates required by the project.
- Drop ceremonies that only report activity.
