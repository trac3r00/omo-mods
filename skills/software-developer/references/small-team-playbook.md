# Small-team playbook

Read this when improving engineering practice on a small team or when asked
for a starting plan. These actions are synthesis from the supplied review, not
causally tested results. Adapt them to the team's actual bottleneck.

## Actions

- **Measure waiting, not only working.** Find where changes sit idle (review,
  CI, environments, approvals) before buying tools or adding people.
- **Separate code, exposure, and data changes** so their risks and gates are
  explicit: deploy dark, enable by flag, migrate in resumable steps. A flag or
  binary rollback cannot be assumed to reverse persistent-state changes.
- **Design reversibility first.** Before building, write how you'd undo it.
- **Keep tests trustworthy.** Fix or quarantine flaky tests with an owner and
  an expiry; a suite nobody believes is worse than a smaller one.
- **Own an SLO and your toil.** Pick one user-facing objective per critical
  service and track the manual work that keeps it running.
- **State invariants before selective formal modeling.** Write the rules that
  must never break; model only the few concurrent ones where a bug is costly.
- **Build the smallest useful platform:** a versioned repository, automated
  checks, a review step, repeatable deploys, observable releases, tested
  backups, and a blameless learning loop.
- **Add complexity only on an explicit trigger.** Services, Kubernetes,
  specialist roles, and new data stores each need a named, measured constraint
  they remove. Don't copy scale you don't have.

## An illustrative 90-day plan

One way to sequence the actions. It isn't a required cadence; shrink or
reorder it to fit.

| Days | Focus | Done when |
| --- | --- | --- |
| 1-15 | Baseline and ownership | Every service and critical flow has an owner; current lead time, failure rate, and on-call load are written down |
| 16-30 | The main bottleneck | The largest waiting step is identified and one change to it is in trial |
| 31-60 | Production safety | Flags, progressive rollout, a rehearsed rollback, one SLO with alerts, and a tested restore exist for the most critical path |
| 61-90 | Outcome review and cleanup | Shipped changes are checked against their outcome metrics, stale flags and paths are retired, and any AI tool is evaluated against a baseline |
