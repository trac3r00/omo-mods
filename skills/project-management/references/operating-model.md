# Operating model detail

Read the section that matches the artifact you're producing. Each stage lists
the fields to fill, the decision it forces, and what counts as evidence. These
are recommendations synthesized from the source report, not measured
guarantees. Dated external rules are marked with their date.

## 1. Decision brief

Fields: customer or operational problem, current baseline (measured or marked
missing), expected benefit in the baseline's units, constraints, falsifiable
assumptions, single accountable owner, stop criterion, and the next learning
step being funded.

- Write assumptions so a result could prove them wrong: "At least 20% of
  weekly orders pick a delivery window within 30 days", not "users want this."
- A stop criterion is an observation that ends or reshapes the work, such as
  "if the provider can't confirm sandbox access by date X, drop the payment
  change from this release."
- Fund the next step that reduces the biggest uncertainty. Extend funding when
  that step returns evidence.

## 2. Decision rights

Name the role holding each right. Use roles, not invented people.

| Right | Typical holder | Not theirs by default |
| --- | --- | --- |
| Outcome: problem, strategy, success measure | Product manager or business owner | Architecture, staffing |
| Investment and tradeoffs: scope, budget, date | Sponsor or portfolio owner with product | Technical design |
| Build and verify: design, code, tests, review | Tech lead and engineers | Product vision |
| Operate: readiness, SLOs, rollout safety, incidents | Service owner, SRE or on-call team | What to build |
| Coordination: dates, dependencies, risks, escalation | TPM or program manager | Any specialist's decision |

The coordinator integrates information and forces decisions to happen on time.
Coordinators don't override specialists. On small teams one person often holds
several rights. That's fine if the brief says which hat decides what.

The existing Google-specific role map (PM, TPM, EM, SWE/tech lead, UX, SRE and
launch coordination) is complementary, not a company-wide RACI. See
company-models.md.

## 3. Plans: outcome, dependency, near-term

Keep three views and don't merge them:

- **Outcome view**: the few measurable outcomes and their current value.
- **Dependency view**: each external dependency, its owner, confirmation state
  (confirmed, requested, unknown), and the date by which you need it.
- **Near-term view**: the next two to six weeks of concrete work.

Rules:

- A forecast is a range with its assumptions stated. A commitment is a promise
  someone with authority accepted. Label which one each date is.
- An aspirational OKR is a stretch goal. Don't let another team plan on it as
  if it were committed.
- A scope change revises benefit, cost, date, and risk in one update. A
  change that only moves the date hides the real tradeoff.

## 4. Forecast and lifecycle cost

- Forecast total cost as incurred to date plus estimated remaining. Re-estimate
  remaining from current evidence, not the original plan minus spend.
- Count lifecycle cost: build, migration, training, vendor and license fees,
  support load, operations, and eventual retirement.
- Plan capacity from observed availability after on-call, support rotations,
  interrupts, and leave. Two engineers shared with support aren't two full
  engineers.
- Google SRE's published target caps toil at 50% of an SRE's time. It's one
  organization's objective, not a universal ratio.

## 5. Uncertainty and decision records

- Order work so the most consequential unknown gets tested first: an external
  dependency, a data migration, a correctness invariant such as "never charge
  twice."
- Decision record fields: question, options considered, evidence, decision,
  owner, date, revisit trigger.
- Match rigor to reversibility. A reversible choice (a flag, a config value)
  gets a light record. An irreversible one (data deletion, public API contract,
  a vendor lock-in) gets a written review.
- Start secure development at the design stage, following a framework such as
  the NIST Secure Software Development Framework (SSDF). Don't bolt a security review onto the end.

## 6. Cadence: Scrum, flow, or hybrid

Choose on purpose and write down why.

**Scrum.** Sprints are one month or shorter. Two weeks is common, not
required. Each sprint has a Sprint Goal. Scope can be clarified and
renegotiated with the product owner as the team learns, while the goal holds.
The sprint review inspects the result and adapts the plan. It isn't a release
gate: releasing can happen any time the release criteria are met.

**Flow (Kanban).** Set explicit WIP limits. Track throughput, work-item age,
and cycle time. Give a service level expectation as a probability, such as
"85% of items finish within 8 days", derived from your own history.

**Hybrid.** Plan in fixed intervals but pull work through a WIP-limited board.
Common for teams mixing feature work with operations.

In every mode, make two paths explicit:

- **Operational triage**: who reviews incoming bugs and requests, how often,
  and how they're prioritized against planned work.
- **Emergency interruption**: what qualifies, who can declare it, and how
  planned work is re-forecast afterward.

## 7. Evidence of done

- Replace "80% complete" with evidence: the acceptance checks that pass, the
  environment they passed in, and what's left.
- Use repeatable verification (automated tests, scripted checks) over
  one-time manual sign-off.
- Integrate early against realistic dependencies: real schemas, the provider
  sandbox, production-like data volumes.
- Scale scrutiny to risk. Payment, data migration, auth, and privacy changes
  get more review and testing than copy edits.

## 8. Release separation and traceability

Four events, often on different days:

| Event | Meaning |
| --- | --- |
| Version or build | An immutable artifact exists |
| Deployment | The artifact runs in an environment |
| Feature release | Users can reach the behavior (often via a flag) |
| Business launch | Marketing, sales, and support announce it |

- Trace every production change to its source revision, configuration, test
  evidence, and recovery path.
- Config changes and feature-flag flips are production changes. Review,
  record, and make them reversible like code.
- Recovery is channel-specific. A server rollback or flag flip is useful only
  if the old behavior remains compatible with current persisted state and
  dependencies. Rehearse recovery; do not assume it is fast or reversible. A
  shipped mobile binary cannot be recalled, so preserve old/new client
  compatibility and a tested fallback where needed.
- Apple App Store phased release (external rule as described in the source,
  not rechecked): automatic updates roll out over seven days, but users can
  manually download the update at any time. Pausing distribution (up to 30 days
  as reported) does not undo completed installations. It is not a strict cap on
  exposure or evidence of Apple's internal process. Check current official
  documentation before relying on the rule.

## 9. Launch readiness

Checklist areas: capacity, dependencies, security, backup, recovery (tested,
not assumed), monitoring and alerting, support readiness, and communications.

- Google's published launch checklist is a historical 2005 example. Use it as
  a prompt list, not a current mandate.
- Before rollout, write down promotion criteria (what metrics must hold to
  widen), pause criteria, and recovery criteria (what triggers rollback and who
  decides).
- Canary analysis needs metrics specific to the change, a control group
  running the old version at the same time and scale (not a comparison with
  last week), and enough traffic to detect a difference. With low traffic, a
  canary shows little. Extend its duration or accept weaker evidence and say so.

## 10. SLI, SLO, SLA, and error budgets

- **SLI**: the measured indicator (fraction of successful requests).
- **SLO**: the internal target (99.9% over 28 days).
- **SLA**: an agreement with consequences attached to the promised service
  level. Its relationship to the internal SLO must be checked, not assumed.
- Error budget fraction = 1 - SLO target (0.1% for 99.9%).
- The policy must name who can shift the team toward reliability work when
  the budget is spent, and who can resume feature releases. Allow explicit
  exceptions for urgent fixes and security patches.
- Google's published error-budget policies are samples. Adapt thresholds to
  your service and users.

## 11. Incident mode

1. Declare: state impact, severity, and what's still unknown.
2. Assign roles: incident command (coordinates, decides), technical lead
   (diagnoses and fixes), communications (customer and stakeholder updates),
   planning (tracks follow-ups, handoffs, and long-running logistics). On a
   small team one person may hold two roles. Command stays with a single person.
3. Keep a live record with a timeline, decisions, and actions. Hand off
   explicitly when people rotate.
4. Mitigate first, then fix the root cause. Update customers on a stated
   cadence. Verify recovery with the SLI, not a hunch. Close by moving back to
   normal operations.
5. Security incidents need more than availability handling: evidence
   preservation, containment, legal and notification duties. Follow NIST SP
   800-61 Rev. 3 (2025) or your organization's plan.
6. Cut responder administration: templates, pre-created channels, and
   automated timeline capture.

## 12. Blameless learning

- Review the system and the decisions it made easy or hard, not the person.
- Every follow-up has an owner, priority, the risk it reduces, and a
  completion check.
- Prefer automated prevention (a test, a guard, a default) over instructions
  like "be careful."
- Publish the lesson where other services will see it.

## 13. Benefit review and exit

- Book the benefit review when the work is approved, with a date and owner.
- Compare benefit, adoption, cost, support load, and unintended effects to the
  baseline from stage 1.
- Decide continue, adjust, stop, or expand, and record why.
- Close out: formal acceptance, residual obligations with owners, the ongoing
  operations owner, and retirement of old systems, vendor contracts, access
  grants, and temporary flags.
