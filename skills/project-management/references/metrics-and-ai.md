# Metrics and AI assistance

Read this when building a dashboard, choosing delivery metrics, or assessing
whether AI tooling helps. Metric definitions follow the source report's
description of DORA and haven't been rechecked against current DORA
publications. See provenance.md.

## Dashboard: six areas

| Area | Example measures |
| --- | --- |
| Outcomes | The brief's success measure against baseline, adoption |
| Flow | Throughput, work-item age, cycle time, WIP |
| Delivery | The five DORA measures below |
| Reliability and security | SLO attainment, error budget left, open security findings by severity |
| Economics | Incurred plus remaining cost, run cost, cost per accepted outcome |
| People and coordination | Interrupt load, on-call burden, blocked-dependency count, decision queue age |

Show a trend and a baseline for each measure. A number with no baseline can't
show improvement.

## DORA measures

1. **Change lead time**: commit to running in production.
2. **Deployment frequency**: how often production deploys happen.
3. **Failed deployment recovery time**: time to recover from a deployment that
   caused a failure. It doesn't cover every incident, only those caused by
   deployments.
4. **Change fail rate**: share of deployments that need immediate
   intervention.
5. **Deployment rework rate**: share of deployments that are unplanned
   responses to production incidents, not only fixes for earlier deployments.

Report them per service with context (architecture, risk, team size). Never
turn them into individual scores or cross-team rankings. That invites gaming
and destroys the signal.

SPACE covers satisfaction and well-being, performance, activity, communication
and collaboration, and efficiency and flow. These are lenses for balanced
measurement, not an equation or a single productivity score.

## AI assistance

Judge AI tooling by **accepted outcomes** and **total workflow cost**:

- Count the whole workflow: generation plus human review, rework, integration,
  defects found later, and the tool's cost.
- Measure against a baseline on comparable tasks. A demo, a vendor case study,
  or a developer's sense of speed isn't causal proof.
- Require traceable summaries: what the AI produced, what a human changed, and
  what evidence supports the result.
- A named human stays accountable for every decision the AI output informs.
  "The model suggested it" isn't a decision owner.

Published results disagree and each has narrow conditions. See the METR and
2026 survey notes in provenance.md before quoting a percentage.
