---
name: init
description: "Write project docs: Rules.md, README refresh or overhaul, and Agent Skills. Use when asked for one of those. Not for CLAUDE.md (built-in /init)."
metadata:
  version: "1.3.0"
  status: "unbenchmarked"
---

# Init

Choose the artifact the user wants changed. “Write a skill that reviews
READMEs” asks for a skill, not a README review.

| Requested artifact | Procedure |
| --- | --- |
| Root Rules.md with DO/MUST rules grounded in project docs | [rules](rules/MODE.md). Check model identity and delegation support. Don't change model settings. |
| New or corrected README | [readme](readme/MODE.md). Check the code, manifests and commands against the claims. |
| Explicit root README overhaul | [readme-overhaul](readme-overhaul/MODE.md). Requires file-cited `Explore` evidence, a drafting agent and an independent reviewing agent. |
| A `verify` skill that checks this project's changes by running the product | [verify](verify/MODE.md). Runs the product on throwaway data; doesn't change it. |
| New or revised Agent Skill | [skill](skill/MODE.md). Follow Claude Code's discovery and permission rules. Authoring does not authorize installation. |

Use `/mods:init <mode> <task>` to select a row directly. Otherwise choose the
single matching result. If none fits, say which artifact is outside scope.
CLAUDE.md and AGENTS.md belong to Claude Code's built-in `/init`.

Follow only the chosen MODE.md and resolve its links from its own folder
(`${CLAUDE_SKILL_DIR}/<mode>/`). Use the session's existing tools.
