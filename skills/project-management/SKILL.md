---
name: project-management
description: "Plan, review, or run product, program, and delivery management for software initiatives using evidence-labeled practices from Google, Amazon, Meta, Apple, and Netflix. Use for initiative briefs, decision rights, forecasts, release and launch readiness, SLO policy, incident roles, delivery metrics, and benefit reviews; not for writing or reviewing code itself, or for a decision-complete implementation plan (ulw-plan)."
compatibility: "Instruction-only; use public sources and the host project's own tools and policies."
metadata:
  version: "2.0.1"
  tags:
    - project-management
    - product-management
    - program-management
    - delivery
    - reliability
---

# Project Management

Use this skill to plan, review, or run a software initiative from decision to
retirement. It turns large-company practice into choices a team of any size can
defend. The output is a set of specific artifacts and decisions, not a
ceremony calendar.

Neighbor boundary: code design, tests, and implementation belong to the
`software-developer` skill. This skill decides what to fund, who decides, when
to ship, how to recover, and whether the work paid off.

## 1. Classify before planning

**Name the object.** Each one ends differently:

| Object | What it is | Ends when |
| --- | --- | --- |
| Portfolio | Investment across competing bets | Rebalanced, never "done" |
| Program | Related initiatives with shared dependencies | Its outcome is reached or it is stopped |
| Project | Bounded change with a defined result | Accepted, with residual obligations handed to an owner |
| Product | Continuing user value | Retired |
| Operations | Running service responsibility | Service retirement |

Finishing a project doesn't end service responsibility. Name who owns the
running system after acceptance.

**Pick the delivery approach by uncertainty.** Use predictive planning when
scope and technology are well understood, adaptive delivery when the outcome or
solution is uncertain, and hybrid when a fixed constraint (contract, regulation,
migration window) sits inside an uncertain solution.

**Label the company claim.** "Google does X" needs a source, and so does any
other company. Google has four separate tracks that must not merge: internal
engineering practice, the Project Management Certificate, Cloud customer
delivery, and Workspace products. Company models and their limits are in
[references/company-models.md](references/company-models.md). Read it when a
request names a company, asks "how FAANG does it," or wants to copy a practice.

## 2. Evidence rules

Match authority to the question: standards define their requirements; current
platform documentation defines supported behavior; company accounts describe
reported practice; research can support measured effects within its design and
population. Peer review alone does not make a study causal or override a
product contract. A historical account is not a current universal mandate.

Correlation studies, descriptive reviews, and self-reported surveys don't prove
that a practice causes a result for your team. No practice here guarantees a
productivity gain. When a claim drives a decision, cite the exact page, or say
it hasn't been checked. Source limits and study notes are in
[references/provenance.md](references/provenance.md). Read it before quoting a
number, study, or date.

## 3. Operating model

Work through these stages in order. Scale each one to the risk, and skip none
silently. Say "not needed because..." instead. Details, fields, and thresholds
are in [references/operating-model.md](references/operating-model.md). Read the
matching section when producing that stage's artifact.

1. **Decision brief.** Customer or operational problem, baseline, expected
   benefit, constraints, falsifiable assumptions, one owner, and a stop
   criterion. Fund the next justified learning step, not the whole dream.
2. **Decision rights.** Separate who owns outcomes, investment and tradeoffs,
   build and verification, and operation. Coordinators integrate dates,
   dependencies, and risks. They don't take over specialist authority.
3. **Plans.** Keep outcome, dependency, and near-term views. A forecast isn't a
   commitment. An aspirational OKR isn't a binding dependency. Any scope change
   revises benefit, cost, date, and risk together.
4. **Forecast and cost.** Total = incurred + remaining. Count lifecycle cost:
   migration, training, vendors, support, and retirement. Plan against real
   capacity after interruptions.
5. **Uncertainty first.** Attack the most consequential unknown early. Record
   decisions with options, evidence, owner, and a revisit trigger. Match rigor
   to reversibility. Start secure-development work early.
6. **Cadence.** Choose Scrum, flow, or hybrid on purpose. Make operational
   triage and emergency interruption explicit.
7. **Done means evidence.** Show evidence of completion, not a percentage.
   Verify repeatably, integrate realistically and early, and scale scrutiny to
   risk.
8. **Release separation.** Keep build, deployment, feature release, and business
   launch as separate events. Keep source, config, evidence, and recovery
   traceable. Config and flag flips are production changes.
9. **Readiness.** Check capacity, dependencies, security, backup, recovery,
   monitoring, support, and communications. Set promotion, pause, and recovery
   criteria before rollout.
10. **Reliability policy.** Keep SLI, SLO, and SLA distinct. Error budget =
    1 - target. Name who can reprioritize and who can resume.
11. **Incident mode.** Declare impact, severity, and uncertainty. Assign
    command, technical, communications, and planning roles. Keep a live record,
    mitigate, update customers, verify recovery, and hand off cleanly.
12. **Learning.** Run blameless reviews. Every follow-up gets an owner,
    priority, risk reduction, and completion evidence. Prefer automated
    prevention over "be careful." Share the lesson across services.
13. **Benefit review and exit.** Compare benefit, adoption, cost, support, and
    side effects to the baseline. Decide continue, adjust, stop, or expand.
    Close acceptance, residual obligations, the ongoing owner, and retirement
    of old systems, contracts, access, and temporary flags.

## 4. Measurement and AI

Use a dashboard across outcomes, flow, delivery, reliability and security,
economics, and people and coordination. Report DORA metrics per service with
context, never as individual scores. Judge AI assistance by accepted outcomes
and total workflow cost. A demo or self-report doesn't prove a gain. Read
[references/metrics-and-ai.md](references/metrics-and-ai.md) when building a
dashboard, choosing metrics, or assessing AI tooling.

## 5. Small teams and rollout

Copy controls, not infrastructure. A small team needs the decision, evidence,
and recovery behavior, not the tool names or org chart. Read
[references/small-team.md](references/small-team.md) when adapting this to a
team without dedicated PM, SRE, or release staff, or when asked for a first
90-day plan or a starter artifact set.

## 6. Inputs, stops, and reporting

Before producing artifacts, collect or mark unknown: the object type, baseline,
deadline source, owner of each decision right, dependencies with their
confirmation state, available capacity, and release evidence.

Stop and report instead of planning around:

- a date that depends on an unconfirmed external dependency. Present it as a
  conditional forecast, never a promise;
- a missing baseline. Plan the measurement first and don't claim a benefit;
- an action this session isn't authorized to take (deploying, spending, or
  contacting customers or vendors).

Every output labels each item **known**, **assumed**, **unknown**, or
**blocked**, names roles rather than invented people, and states which checks
were actually done. Don't invent passing tests, dates, approvals, or metrics.
The work is complete when every requested artifact exists, is specific to the
situation, and has an owner, an evidence state, and a stop or revisit condition.
