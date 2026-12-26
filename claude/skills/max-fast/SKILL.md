---
name: max-fast
description: "Speed up code or shrink it without breaking behavior. Use for latency, throughput or deleting half the code. Not for slow tests or CI (max-test)."
metadata:
  version: "1.3.0"
  status: "1.0 speed benchmark only; new selection behavior not yet compared"
---

# max-fast

Find the operation the user waits for. Measure from their action to the
usable result. For “search is slow”, trace the query through retrieval,
ranking and rendering. Time to first response can improve while time to
the correct results gets worse. Use the profiler to locate the cost, then
check the same query, result IDs and ordering at the original endpoint.

- **Diagnosis only:** report the workload, baseline and measured bottleneck.
  Stop before editing. If attribution is uncertain, say what remains unknown.
- **Speed or size change:** follow [stretch](stretch/MODE.md) for plain
  requests and `/mods:max-fast [stretch] <task>`. For size,
  identify the paths and unit to count before choosing what to remove.
  Keep the user's target separate from the stretch experiment.
- **Different goal:** slow tests or CI belong to `/mods:max-test`, safety
  checks to `/mods:max-qa` or `/mods:max-test`. Unmeasured cleanup is an
  ordinary refactor without this skill.

Before edits, record a baseline and lock the visible behavior, including
effects and recovery. Use the project's domain tools and tests. If a change
skips required work, reject it even when the median improves. A timer,
retry or cache that hides a symptom is not a fix: in Lauren Tan's talk a
one-line `setTimeout` flicker fix, defended by agent comments, spread until
the app slowed. Remove the cause and leave no comment defending a workaround.

Run [measure.mjs](scripts/measure.mjs) from the same project and machine
before and after. In the mode file `<skill-dir>` means `${CLAUDE_SKILL_DIR}`,
this skill's folder. For timing and line counts use the mode's capture
commands, then:

```sh
node "${CLAUDE_SKILL_DIR}/scripts/measure.mjs" compare before.json after.json --min-gain <target> --invariant "<locked tests>"
```

Add `--higher` for throughput. Report the verdict, before and after values,
noise and invariant result. A failed comparison is not a win. Distinguish
an invalid measurement from a missed target or a demonstrated limit.
