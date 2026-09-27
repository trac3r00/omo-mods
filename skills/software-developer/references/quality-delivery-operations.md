# Quality, delivery, reliability, and security

Read this for test strategy, CI/CD and rollout design, SLOs and incidents, and
secure development or supply-chain questions.

## Quality

Test behavior, not implementation details, so refactors don't break tests that
still describe correct behavior.

- Unit tests protect local rules and edge cases.
- Integration tests exercise real boundaries: database, queue, HTTP. Invest in
  the infrastructure (ephemeral databases, fakes that keep real semantics) that
  makes them cheap.
- End-to-end tests cover a selected few high-value journeys.
- Contract tests protect interfaces released on independent schedules.
- Exploratory, accessibility, security, and performance or load checks scale
  with risk. A payment path deserves more than a settings label.

There's no universal ratio of test types. Choose layers by where a defect is
cheapest to catch for this system.

Flaky tests erode trust in every result. Each one gets an owner, a tracked
repair, and quarantine only with an expiry. Blind reruns hide real races.
Never weaken, skip, or delete a test to go green. An AI-generated fix, including
one that makes a failing test pass, still gets independent human review.

## Delivery

- Work in small, meaningful batches and integrate to the main line often.
- Builds and deployments are versioned and repeatable: the same input gives the
  same artifact, and every deployed artifact traces to a commit.
- Configuration and infrastructure changes go through review like code.
- Keep four steps separate: CI passing, deployable artifact, deployment, and
  feature enablement. A flag lets you deploy dark and enable gradually.
- Expose progressively: internal users, a small percentage, then wider, each
  stage gated on named signals, with automatic or rehearsed rollback.

## Reliability (SRE)

- Define SLOs on what users feel (successful requests, latency at a percentile,
  freshness), not on host metrics. Pair them with an error-budget policy that
  says what changes when the budget runs out, such as pausing risky launches.
- Watch the four golden signals per service: latency, traffic, errors, and
  saturation. Alert on symptoms tied to SLOs, not every cause.
- Assign incident roles up front: incident commander, operations lead,
  communications lead, and a scribe. On small teams one person may hold two.
- Mitigate first (roll back, disable the flag, shed load), then recover fully,
  and record evidence of both: which metric returned to normal and when.
- Run a blameless postmortem. Every action item has an owner and a date, and
  someone tracks completion.
- Exercise recovery: restore backups, fail over, roll back. A recovery path
  that's never been run is a hope. Controlled failure injection is useful only
  with a bounded blast radius, an explicit hypothesis, and recovery evidence.
- Measure toil (manual, repetitive, automatable work) and reduce it on purpose.

SRE isn't necessarily a separate department. Small teams can adopt the
practices without the org chart.

## Security

Use the NIST SSDF groups as a risk-based framework, adapted to the organization
and lifecycle rather than a mechanical checklist:

- **Prepare the organization:** roles, training, secure defaults, toolchains.
- **Protect the software:** access control to code and build systems, secrets
  kept out of source and rotated, signed and protected release artifacts.
- **Produce well-secured software:** threat modeling for risky designs, secure
  review, dependency choice and pinning, automated scanning.
- **Respond to vulnerabilities:** intake, triage, an owner per finding, fixes,
  and root-cause learning.

Track dependencies and their vulnerabilities with a named owner. Build
provenance (for example SLSA levels) shows where and how an artifact was built;
it doesn't show the code is correct or safe. Bring in specialist assurance,
such as penetration tests or security review, in proportion to risk.
