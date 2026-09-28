---
name: software-developer
description: "Design, build, test, release, operate, and retire software changes using evidence-labeled practice from public large-company accounts, research, and platform standards, without treating any FAANG method as universal. Use for engineering decision briefs, compatibility and migration plans, test and release strategy, reliability and security work, and team-level engineering practice; use project-management for schedules, portfolios, and launch program management. Language-level coding mechanics belong to programming, and diagnosing a concrete fault to debugging; a small code-only change needs none of this skill."
compatibility: Instruction-only; adapt recommendations to the repository, team size, platform, and operational risk.
metadata:
  version: "1.1.1"
  tags:
    - software-development
    - engineering
    - devops
    - sre
    - architecture
    - faang
---

# Software Developer

Use this skill to design, implement, review, test, release, operate, or retire
software, or to shape engineering-team practice around that work. "FAANG" is
shorthand for public examples. It isn't one company or one mandated workflow.
Start from the product constraint, the risk, and the evidence in the current
repository. Repository contracts, tests, and configuration beat generic advice.

## Before acting

Establish, from the request and the repository:

- the user and the outcome the change should produce, with its current baseline
  (or the fact that no baseline exists);
- the business invariants that must never break, such as "charged at most once";
- existing contracts, schemas, clients still in the field, tests, CI, and
  deployment configuration;
- the authority granted: what may be deployed, called, charged, migrated, or
  shared, and what may only be planned;
- dependencies that aren't confirmed yet, and who owns them.

Sort every fact into **known**, **unknown**, or **blocked**. A blocked item
names what unblocks it. Don't fill an unknown with an assumption and then
build on it silently.

## Label the evidence

Tag consequential claims with where they came from:

| Label | Meaning | Limit |
| --- | --- | --- |
| Observed | Seen in this task: command output, test run, metric | Only for that revision and environment |
| Repository | The project's own code, contracts, docs | May be stale; check against behavior |
| Standard or platform doc | NIST, WCAG, web.dev, OS vendor guidance | Dated; recheck the current version |
| Research | Peer-reviewed or controlled study | Holds for its reported conditions only |
| Company account | A first-party engineering blog, book, or talk | Historical, that company, that era |
| Synthesis | A report's or this skill's recommendation | Not causal evidence |

A historical account of how one company worked is not current practice
everywhere. Citations inside a supplied report are leads you haven't checked.
Never invent a citation, a passing test, a metric, or a date. Read
[references/provenance.md](references/provenance.md) before quoting a number
or study from this skill.

## Lifecycle and completion states

Work moves through seven stages: understand the problem, set a baseline and
target outcome, design, implement and verify, release, operate and learn,
then maintain or retire. Skipping a stage is a decision to write down, not
an accident.

Report four states separately. Each needs its own evidence:

| State | Evidence that proves it |
| --- | --- |
| Implemented | The change exists in a reviewable diff |
| Verified | Named checks ran against that revision and passed |
| Released | The change is running for a stated audience, with rollback ready |
| Successful | The outcome metric moved against its baseline, and guardrails held |

Compiling isn't verified. Merged isn't released. Deployed with the feature
off isn't released to users. Released isn't successful.

## Default procedure

1. **Frame.** Write the outcome, baseline, invariants, and known/unknown/blocked
   list. For larger or costly work, put it in a short written decision brief
   that others can review before the expensive part starts.
2. **Design for reversibility first.** Pick the smallest architecture that meets
   expected scale. Record options, tradeoffs, interfaces, data ownership,
   compatibility with old clients and old persisted data, security, observability,
   migration, and the recovery path.
3. **Implement in small, meaningful batches.** Keep code change, user exposure,
   and data change separable. Integrate often. Follow the repository's review
   policy and make consequential changes reviewable before merging.
4. **Verify in proportion to risk.** Behavior-oriented tests at the cheapest
   useful layer, plus the exploratory, accessibility, security, and performance
   checks the risk calls for. Never weaken a test to get green.
5. **Release progressively.** A passing CI run, a deployable artifact, a
   deployment, and feature enablement are four separate steps. Expose to a small
   audience first, watch named signals, and keep a tested way back.
6. **Operate and learn.** Tie alerts to user-relevant objectives. Mitigate first,
   then recover, then run a blameless review with owned actions.
7. **Maintain or retire.** Remove dead flags, old code paths, and unused
   endpoints once their exit conditions hold. Budget capacity for this.

## Recurring decisions

- For a small team, consider a modular application when it meets current
  needs; preserve an existing architecture unless the task requires changing it.
  Split out a service, adopt Kubernetes, or add a platform layer only when a
  named trigger holds: independent deployment,
  ownership, scaling, security, or failure isolation that the current shape
  can't provide.
- A timeout doesn't prove a side effect failed. Reconcile the outcome before
  retrying, and retry only idempotent operations, with bounded backoff and jitter.
- Prepare readers before writers. An old binary may not understand new persisted
  state, so binary rollback after a data change can be unsafe.
- There's no universal test ratio. A flaky test gets an owner and a repair, not
  a blind rerun.
- AI-generated code and fixes are untrusted drafts. They get the same
  independent review and tests as human code, and the developer still owns the
  behavior that ships.
- Measure delivery at the team or service level across several dimensions.
  Never score individuals by commits, lines of code, or ticket counts.
- Copying a large company's stack or org chart isn't a reason. Name the
  constraint the choice removes.

## Read the matching reference

| When the task involves | Read |
| --- | --- |
| Choosing or explaining a company-style operating model | [references/operating-models.md](references/operating-models.md) |
| UX goals, experiments, frontend performance or accessibility, mobile clients | [references/product-and-clients.md](references/product-and-clients.md) |
| Service architecture, APIs, invariants, retries, schema or data migrations, ML and data pipelines | [references/backend-and-data.md](references/backend-and-data.md) |
| Test strategy, CI/CD, rollout, SLOs, incidents, supply-chain or app security | [references/quality-delivery-operations.md](references/quality-delivery-operations.md) |
| Design docs, ownership, roles, planning, forecasting | [references/documentation-and-teams.md](references/documentation-and-teams.md) |
| Productivity metrics, DORA, SPACE, or evaluating AI coding tools | [references/measurement-and-ai.md](references/measurement-and-ai.md) |
| Improving practice on a small team, or a first-90-days plan | [references/small-team-playbook.md](references/small-team-playbook.md) |
| Quoting any study figure, threshold, or source from this skill | [references/provenance.md](references/provenance.md) |

Read only the rows that apply. A one-line bug fix needs none of them.

## Stop and escalate

Stop when the requested artifact exists and each claim in it carries the state
and evidence it actually has. Stop and report, rather than work around it, when:

- the next step needs authority you don't have, such as a deployment, a
  production data change, a real payment, or an external API call;
- a dependency is unconfirmed; mark the dependent work blocked and give the
  unblocking condition;
- going green would require weakening, skipping, or deleting a check;
- a requested date or scope can't be met on current evidence; give a forecast
  with its assumptions instead of a silent promise.

## Report

Lead with the answer or the artifact. Then give, for each change: the state
reached (implemented, verified, released, successful) with its evidence; the
known, unknown, and blocked items; the checks actually run; and evidence labels
on consequential claims. Say plainly which checks didn't run.
