# Operating models

Read this when a task asks how a large company builds software, when someone
proposes copying one, or when you're choosing which practices fit a team.
Each model below is a synthesis of public first-party accounts as summarized
in the supplied review (see [provenance.md](provenance.md)). They describe
emphases at particular times, not current internal policy.

There's no single FAANG method. The five companies optimize for different
constraints, and each emphasis has a cost.

| Model | Emphasis | Borrow when | Watch for |
| --- | --- | --- | --- |
| Google | Sustainable change over a long code life: shared standards, lightweight tool-supported code review, automation, readability and ownership | Many people touch shared code that must stay maintainable for years | Review turning into a slow gate; process that only makes sense with Google-scale tooling |
| Amazon | Teams own a bounded customer problem or service end to end, behind stable interfaces, with deployment controls such as staged rollout and automatic rollback | Clear service boundaries and a team that can own operations | Duplicated effort and silos between teams; interfaces that harden too early |
| Apple | Functional expertise: specialists hold explicit authority in their domain and integrate collaboratively around a product | Tight hardware, software, and design integration where depth matters most | Slow cross-functional decisions; unclear escalation when experts disagree |
| Netflix | Full-cycle developers build, deploy, and operate what they own, backed by shared tooling, training, and platform capacity | Teams have, or can get, the paved-road tools and support to operate safely | Reading it as "remove ops and support"; the model depends on that shared investment |
| Meta | Fast iteration inside tooling and performance constraints, with controlled release: gradual exposure, gating, and heavy measurement | Large user base, strong experimentation and release infrastructure | Speed without the gating and monitoring that make it safe |

## Choosing

Name the constraint first (maintainability, ownership, integration quality,
operational load, release risk), then take the practice that addresses it.
Mixing practices is normal. Copy the mechanism, not the org chart, and budget
for the support the mechanism relies on.

## Misreadings to reject

- A Netflix blog post isn't a universal FAANG architecture.
- A public tool list isn't proof that every team uses that stack.
- Agile and Scrum are common, not mandatory.
- "FAANG has no project managers" is false and oversimplified; program and
  technical program roles exist.
- A labor-statistics job definition describes an occupation, not a company
  workflow.
- A historical practice isn't automatically current policy.
- Full-cycle ownership doesn't mean every developer replaces every specialist.
