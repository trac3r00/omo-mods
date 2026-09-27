# Company models

Read this when a request names a company, asks how large tech companies manage
delivery, or proposes copying a practice. Everything here comes from a
user-supplied narrative synthesis reviewed through 27 September 2026. Its
citations weren't resolvable and nothing has been independently rechecked. See
provenance.md. Treat each item as a lead to verify before it drives a decision.

For each model, copy the control and the reason for it, not the tool or org
chart.

## Google

### Four tracks, never merged

| Track | Use it as |
| --- | --- |
| Internal product and engineering practice | How Google ships products |
| Google Project Management Certificate | Portable, entry-level PM training |
| Google Cloud customer delivery | Adoption, migration, consulting, and implementation playbooks |
| Workspace and Marketplace | Collaboration and PM tools Google sells |

Grow with Google doesn't present the certificate as Google's internal operating
system. Workspace tools aren't proof of Google's internal stack. Cloud customer
delivery isn't consumer-product shipping.

### Practices

- **Outcomes through OKRs.** Use 3 to 5 objectives with about three measurable
  key results each. Grade them 0.0 to 1.0 and check in during the quarter.
  Label each objective committed or aspirational. A missed committed KR needs
  a schedule or resource change, or an explanation. Cross-team work needs a KR
  owned by each materially contributing team. Reject activity-only KRs
  ("launch X") that have no impact measure. OKRs aren't a performance review
  or a checklist.
- **Repeatable release path.** Practical control stack:
  `design doc -> review -> issue tracker -> code review/presubmit -> experiment or dogfood -> staged rollout -> production readiness -> postmortem`.
  Treat externally visible changes as launches. Keep rollback independent of
  the new release.
- **Error-budget policies.** The SRE books publish sample policies. They're
  starting points, not rules every Google team follows identically.
- **Roles.** Complementary, not a company-wide RACI:

| Role | Owns | Doesn't typically own |
| --- | --- | --- |
| Product manager | Problem, strategy, roadmap, PRD, product launch decisions | Code, architecture, people management |
| TPM or program manager | Cross-team plan, dependencies, risks, cadence, escalations | Product vision |
| Engineering manager | Team health, staffing, delivery conditions | Product roadmap by default |
| SWE or tech lead | Design, implementation, review, code ownership | User strategy |
| UX or design | Research, interaction, usability | Engineering implementation |
| SRE or launch coordination | Readiness, SLOs, rollout safety, incident learning | What the product should be |

Don't claim Google has no project managers. TPMs, program managers, and some
PMO roles exist, even though a PMI-style PM isn't assigned to every team.

Keep these distinct as well:

- Oxygen and Aristotle are people and team-effectiveness research, not a PM
  method.
- 20% time and 70-20-10 are different ideas. The founders' letters don't
  establish current participation in either.
- Scrum, SAFe, Jira, two-week sprints, and master waterfall plans aren't
  universal at Google. Teams choose their cadence.

Primary sources worth checking for exact pages: re:Work guides on OKRs and team
effectiveness, Google engineering practices (code review), the SRE books,
Google Research papers on design review and experimentation, Issue Tracker
documentation, Google Cloud change-management and product-management guidance,
and the founders' letters.

## Amazon

- **Working backwards.** Start from the customer with a press release and FAQ
  (PR/FAQ), and revise it iteratively before building. Its value is forcing the
  customer benefit and hard questions into writing early.
- **Focused ownership.** Small teams own a service end to end, including
  running it.
- **Safe deployment.** Automated, staged deployment with monitoring and
  automatic rollback at each stage.
- **Reusable learning.** Correction of Error (COE) reviews after incidents
  feed operational readiness review (ORR) checklists, so a lesson from one
  service becomes a question asked of every service.

## Meta

- **2017 release practice (historical).** Public engineering accounts from
  2017 describe moving to smaller, more frequent release batches with feature
  flags to limit the impact of each change. That's a dated account, not a
  current description.
- **2021 outage.** Meta's public account of its 2021 outage shows how
  a single configuration change can cut off both service and the tools needed
  to recover, including internal access. Lesson: keep an out-of-band recovery
  path that doesn't depend on the failing system.

## Apple

- **Functional organization.** Experts lead by discipline rather than by
  product, and products come together through cross-functional integration and
  escalation to senior leaders.
- **2020 case.** A 2020 published case account describes the
  portrait-mode feature involving at least 40 specialist teams. It shows the
  integration load of a functional model.
- **No cadence evidence.** The source found no evidence of a universal Apple
  planning cadence. Don't invent one.
- **App Store phased release** is a dated external rule for developers, not
  Apple's internal process. See operating-model.md, section 8.

## Netflix

- **Informed captain.** One person owns each decision after seeking input.
  That's accountability, not process-free autonomy. Context, review, and
  guardrails still apply.
- **Canary analysis.** Compare the canary against a baseline cluster running
  the old version at the same time and scale. Kayenta (open-sourced in 2018)
  automates that statistical comparison.
- **Dispatch (2020).** An open-source tool for coordinating security incident
  response: roles, communications, and tracking. Incidents need coordination
  tooling even in a high-autonomy culture.

## Cross-company lessons

- Every model pairs autonomy with explicit ownership and recovery controls.
- Each practice solved a problem at a specific scale and date. Name your
  problem before adopting its answer.
- None of these accounts supports "no process." They show chosen, light
  controls that are enforced.
