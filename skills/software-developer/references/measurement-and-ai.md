# Measurement and AI-assisted development

Read this when choosing engineering metrics or evaluating AI coding tools.
Study figures live in [provenance.md](provenance.md) with their limits; cite
them from there, not from memory.

## Measuring delivery

Productivity has several dimensions. The SPACE framework names five:
satisfaction and well-being, performance (outcomes), activity, communication
and collaboration, and efficiency and flow. Choose a balanced set suited to
the decision, combining perception and system evidence where useful.

Never measure or rank individuals by commits, lines of code, pull requests, or
ticket counts. People will optimize the number and the system gets worse.

DORA-style delivery metrics, as listed in the supplied 2026 review:

| Metric | Question |
| --- | --- |
| Change lead time | How long from commit to running in production? |
| Deployment frequency | How often do we deploy? |
| Failed deployment recovery time | How long to recover when a deployment fails? |
| Change fail rate | What share of deployments need immediate intervention? |
| Deployment rework rate | What share of deployments are unplanned responses to production incidents? |

Read them per service or application, in context (a regulated batch system
and a web frontend shouldn't share targets), and as trends. They describe the
delivery system, never a person.

## Evaluating AI coding tools

Published results vary widely by task, developer experience, codebase, and
tool version. Some field studies report more completed tasks; one controlled
study reported experienced developers taking longer. None of them tells you
the effect on your team. See [provenance.md](provenance.md) for the specific
figures and their limitations.

To evaluate for your own team:

1. Fix the tool, model, and version, and record them. Results expire when they
   change.
2. Measure accepted outcomes, not generated output: changes that pass review,
   ship, and don't come back as defects or rework.
3. Count total cost: prompting, review time, rework, incidents, licenses, and
   the review burden moved onto other people.
4. Compare against a baseline period or a comparable group, and state why the
   comparison could be biased (task selection, who opted in, novelty).
5. Treat more tasks completed as different from less time spent or fewer staff
   needed. They're separate claims needing separate evidence.

Review AI-generated code with the same independence as any other code. The
developer remains responsible for requirements, provenance, security, tests,
and shipped behavior.
