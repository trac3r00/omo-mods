---
name: init
description: "Write project docs: Rules.md, README refresh or overhaul, and Agent Skills. Use when asked for one of those. Not for AGENTS.md (init-deep)."
metadata:
  version: "1.3.0"
  status: "unbenchmarked"
---

# Init

Choose the artifact the user wants changed. “Write a skill that reviews
READMEs” asks for a skill, not a README review.

| Requested artifact | Procedure |
| --- | --- |
| Root Rules.md with DO/MUST rules grounded in project docs | [rules](rules/MODE.md). Check model identity and delegation support. Don't change routing. |
| New or corrected README | [readme](readme/MODE.md). Check the code, manifests and commands against the claims. |
| Explicit root README overhaul | [readme-overhaul](readme-overhaul/MODE.md). Requires file-cited `explore` evidence, `unspecified-low` drafting and independent `deep` review. |
| A `verify` skill that checks this project's changes by running the product | [verify](verify/MODE.md). Runs the product on throwaway data; doesn't change it. |
| Any other new or revised Agent Skill | [skill](skill/MODE.md). Use the host's discovery and permission rules. Authoring does not authorize installation. |

Use `$init <mode> <task>` or `/skill:init <mode> <task>` to select a row
directly. Otherwise choose the single matching result. If none fits, say
which artifact is outside scope. AGENTS.md belongs to `init-deep`.

Follow only the chosen MODE.md. Resolve its paths and `<skill-dir>` from
its own folder. Use the host's existing tools, not a runtime patch.
